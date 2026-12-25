import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { config } from "../config.js";
import type { Db } from "../db/index.js";
import { demoAccounts } from "../db/seed.js";
import { runTurn, type GenieEvent } from "../agent/genie.js";
import { httpConnector, type McpConnector } from "../agent/mcpClient.js";
import { LlmBusyError, type Llm } from "../agent/llm.js";
import { addToCart, clearCart, updateCartItem, viewCart } from "../domain/cart.js";
import { getMenu, searchRestaurants } from "../domain/catalog.js";
import { DomainError } from "../domain/errors.js";
import { bus } from "../domain/events.js";
import { cancelOrder, getOrder, listOrders, placeOrder, previewOrder, trackOrder, usualOrders } from "../domain/orders.js";
import { authenticate, createEvalUser, getProfile, getUser, issueToken, login, ProfileInput, revokeToken, signup, updateProfile } from "../domain/users.js";
import { DIETS, type User } from "../domain/types.js";
import { buildMcpServer } from "../mcp/server.js";

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
    token?: string;
  }
}

const COOKIE = "twiggy_session";

function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
}

function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : undefined;
}

/** Tiny fixed-window rate limiter (per process). Good enough for one instance. */
function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.user?.id ?? req.ip}:${req.path}`;
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++h.n > max) {
      res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests, slow down." } });
      return;
    }
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    next();
  };
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export interface AppOptions {
  db: Db;
  /** How Genie reaches the MCP server. Defaults to HTTP against this server's own /mcp. */
  connect?: McpConnector;
  llm?: Llm;
}

export function createApp({ db, connect, llm }: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });
  app.use(express.json({ limit: "100kb" }));

  const mcpUrl = `${config.publicUrl || `http://127.0.0.1:${config.port}`}/mcp`;
  const connector = connect ?? httpConnector(process.env.MCP_INTERNAL_URL || `http://127.0.0.1:${config.port}/mcp`);

  // --- auth: session cookie (web) or bearer token (API clients, MCP) ---
  const requireUser = (req: Request, _res: Response, next: NextFunction) => {
    const token = bearer(req) ?? readCookie(req, COOKIE);
    authenticate(db, token).then((user) => {
      if (!user) return next(new DomainError("UNAUTHORIZED", "Sign in, or pass Authorization: Bearer <token>.", {}, 401));
      req.user = user;
      req.token = token;
      next();
    }, next);
  };

  const setSession = (res: Response, token: string) =>
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.publicUrl.startsWith("https"), maxAge: config.sessionDays * 86400_000, path: "/" });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, db: db.kind, model: config.llm.model, provider: config.llm.provider });
  });

  // ---------- auth & profile ----------
  const SignupBody = z.object({ email: z.string().max(200), password: z.string().max(200), name: z.string().max(100).optional(), profile: ProfileInput.optional() });
  app.post("/api/auth/signup", rateLimit(10, 60_000), h(async (req, res) => {
    const body = SignupBody.parse(req.body);
    const { userId, token } = await signup(db, body);
    setSession(res, token);
    res.status(201).json({ user: await getUser(db, userId), profile: await getProfile(db, userId), token });
  }));

  app.post("/api/auth/login", rateLimit(10, 60_000), h(async (req, res) => {
    const body = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    const { userId, token } = await login(db, body.email, body.password);
    setSession(res, token);
    res.json({ user: await getUser(db, userId), profile: await getProfile(db, userId), token });
  }));

  /** Ready-made accounts for reviewers, shown as one-click sign-ins. Published on purpose; empty if DEMO_USER=false. */
  app.get("/api/demo-accounts", (_req, res) => {
    res.json({ accounts: demoAccounts().map(({ profile, ...a }) => ({ ...a, diet: profile.diet, allergens: profile.allergens, city: profile.city })) });
  });

  app.post("/api/auth/logout", requireUser, h(async (req, res) => {
    if (req.token) await revokeToken(db, req.token);
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  }));

  app.get("/api/me", requireUser, h(async (req, res) => {
    res.json({ user: req.user, profile: await getProfile(db, req.user!.id), usual: await usualOrders(db, req.user!.id) });
  }));

  app.put("/api/me/profile", requireUser, h(async (req, res) => {
    res.json({ profile: await updateProfile(db, req.user!.id, ProfileInput.parse(req.body)) });
  }));

  /** A long-lived token for connecting Claude Desktop / Cursor / MCP Inspector to /mcp. */
  app.post("/api/me/mcp-token", requireUser, rateLimit(10, 60_000), h(async (req, res) => {
    res.status(201).json({ token: await issueToken(db, req.user!.id, "mcp", "user"), mcp_url: mcpUrl });
  }));

  // ---------- required test contract ----------
  const EvalBody = z.object({
    diet: z.enum(DIETS as [string, ...string[]]),
    allergens: z.array(z.string().max(40)).max(20).default([]),
    city: z.string().max(40).default("Bengaluru"),
    budget: z.number().int().positive().max(100000).default(500),
    address: z.string().max(300).optional(),
  });
  app.post("/api/eval/token", rateLimit(120, 60_000), h(async (req, res) => {
    const p = EvalBody.parse(req.body ?? {});
    const { userId, token } = await createEvalUser(db, p as ProfileInput);
    res.status(201).json({ token, user_id: userId, mcp_url: mcpUrl, profile: await getProfile(db, userId) });
  }));

  // ---------- commerce REST API (same domain functions as MCP) ----------
  const num = (v: unknown) => (v === undefined || v === "" ? undefined : Number(v));
  const bool = (v: unknown) => (v === undefined ? undefined : v === "true" || v === "1");
  app.get("/api/restaurants", requireUser, h(async (req, res) => {
    const q = req.query as Record<string, string>;
    const p = await getProfile(db, req.user!.id);
    res.json(searchRestaurants(p, {
      query: q.query, cuisine: q.cuisine, veg_only: bool(q.veg_only), max_price: num(q.max_price), min_rating: num(q.min_rating),
      max_eta_minutes: num(q.max_eta_minutes), min_spice: num(q.min_spice), max_spice: num(q.max_spice), include_closed: bool(q.include_closed),
      sort: q.sort as any, limit: num(q.limit),
    }));
  }));
  app.get("/api/restaurants/:id/menu", requireUser, h(async (req, res) => {
    res.json(getMenu(await getProfile(db, req.user!.id), String(req.params.id), { safe_only: req.query.safe_only === "true" }));
  }));

  app.get("/api/cart", requireUser, h(async (req, res) => res.json(await viewCart(db, req.user!.id, await getProfile(db, req.user!.id)))));
  app.post("/api/cart/items", requireUser, h(async (req, res) => {
    const b = z.object({ dish_id: z.string(), quantity: z.number().int().default(1), replace_cart: z.boolean().optional() }).parse(req.body);
    res.json(await addToCart(db, req.user!.id, await getProfile(db, req.user!.id), b.dish_id, b.quantity, { replace_cart: b.replace_cart }));
  }));
  app.patch("/api/cart/items/:dishId", requireUser, h(async (req, res) => {
    const b = z.object({ quantity: z.number().int() }).parse(req.body);
    res.json(await updateCartItem(db, req.user!.id, await getProfile(db, req.user!.id), String(req.params.dishId), b.quantity));
  }));
  app.delete("/api/cart", requireUser, h(async (req, res) => res.json(await clearCart(db, req.user!.id, await getProfile(db, req.user!.id)))));

  app.post("/api/orders/preview", requireUser, h(async (req, res) => {
    const b = z.object({ max_total: z.number().positive().optional() }).parse(req.body ?? {});
    res.json(await previewOrder(db, req.user!.id, await getProfile(db, req.user!.id), b));
  }));
  app.post("/api/orders", requireUser, h(async (req, res) => {
    const b = z.object({ confirmation_id: z.string().max(64).optional(), acknowledge: z.array(z.string()).optional() }).parse(req.body ?? {});
    res.status(201).json(await placeOrder(db, req.user!.id, await getProfile(db, req.user!.id), b.confirmation_id, b.acknowledge));
  }));
  app.get("/api/orders", requireUser, h(async (req, res) => res.json({ orders: await listOrders(db, req.user!.id, 20) })));
  app.get("/api/orders/:id", requireUser, h(async (req, res) => res.json(await trackOrder(db, req.user!.id, String(req.params.id)))));
  app.post("/api/orders/:id/cancel", requireUser, h(async (req, res) => {
    const b = z.object({ reason: z.string().max(200).optional() }).parse(req.body ?? {});
    res.json(await cancelOrder(db, req.user!.id, String(req.params.id), b.reason));
  }));

  // ---------- live updates (G3): cart and order status pushed over SSE ----------
  app.get("/api/events", requireUser, h(async (req, res) => {
    const userId = req.user!.id;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const p = await getProfile(db, userId);
    send("cart", await viewCart(db, userId, p));
    const onCart = async (e: { userId: string }) => {
      if (e.userId === userId) send("cart", await viewCart(db, userId, await getProfile(db, userId)).catch(() => null));
    };
    const onOrder = (e: { userId: string; order: unknown }) => e.userId === userId && send("order", e.order);
    bus.on("cart", onCart);
    bus.on("order", onOrder);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      bus.off("cart", onCart);
      bus.off("order", onOrder);
    });
  }));

  // ---------- Genie chat: streamed over SSE ----------
  app.post("/api/chat", requireUser, rateLimit(30, 60_000), h(async (req, res) => {
    const b = z.object({ message: z.string().min(1).max(2000), conversation_id: z.string().max(40).optional() }).parse(req.body);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const abort = new AbortController();
    res.on("close", () => { if (!res.writableFinished) abort.abort(); });
    const emit = (e: GenieEvent) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(": thinking\n\n"); }, 10_000);
    try {
      await runTurn({ db, user: req.user!, token: req.token!, message: b.message, conversationId: b.conversation_id, connect: connector, emit, llm, signal: abort.signal });
    } catch (e: any) {
      if (!abort.signal.aborted) console.error("[chat]", e);
      // Details stay in the server log; the user gets a sentence they can act on.
      emit({ type: "error", message: e instanceof LlmBusyError ? e.message : "Something went wrong on Genie's side. Please try again." });
    } finally {
      clearInterval(heartbeat);
    }
    res.end();
  }));

  app.get("/api/conversations/:id", requireUser, h(async (req, res) => {
    const rows = await db.query(`SELECT id, messages, state, updated_at FROM conversations WHERE id = $1 AND user_id = $2`, [req.params.id, req.user!.id]);
    if (!rows.length) throw new DomainError("NOT_FOUND", "Conversation not found.", {}, 404);
    res.json(rows[0]);
  }));

  // ---------- group orders (bonus): friends add to the host's cart through a link ----------
  app.post("/api/group", requireUser, h(async (req, res) => {
    const code = crypto.randomBytes(6).toString("base64url");
    await db.query(`INSERT INTO group_links (code, host_id, expires_at) VALUES ($1,$2, now() + interval '6 hours')`, [code, req.user!.id]);
    res.status(201).json({ code, path: `/group/${code}` });
  }));
  const groupHost = async (code: string) => {
    const rows = await db.query<{ host_id: string }>(`SELECT host_id FROM group_links WHERE code = $1 AND expires_at > now()`, [code]);
    if (!rows.length) throw new DomainError("NOT_FOUND", "This group link is invalid or has expired.", {}, 404);
    return rows[0].host_id;
  };
  app.get("/api/group/:code", h(async (req, res) => {
    const hostId = await groupHost(String(req.params.code));
    const [host, p] = await Promise.all([getUser(db, hostId), getProfile(db, hostId)]);
    const cart = await viewCart(db, hostId, p);
    // A friend sees the cart and the group's food rules, never the host's address or token.
    res.json({ host: host.name || "Your friend", rules: { diet: p.diet, allergens: p.allergens, city: p.city }, cart: { ...cart, budget: undefined } });
  }));
  app.get("/api/group/:code/menu", h(async (req, res) => {
    const hostId = await groupHost(String(req.params.code));
    const p = await getProfile(db, hostId);
    const cart = await viewCart(db, hostId, p);
    const rid = cart.restaurant?.id ?? String(req.query.restaurant_id ?? "");
    if (!rid) {
      res.json(searchRestaurants(p, { query: String(req.query.query ?? ""), limit: 8 }));
      return;
    }
    res.json(getMenu(p, rid, { safe_only: true }));
  }));
  app.post("/api/group/:code/items", rateLimit(30, 60_000), h(async (req, res) => {
    const hostId = await groupHost(String(req.params.code));
    const b = z.object({ dish_id: z.string(), quantity: z.number().int().min(1).max(10).default(1), name: z.string().min(1).max(40) }).parse(req.body);
    // Same guardrails as every other path: the host's diet and allergens apply to the whole order.
    res.json(await addToCart(db, hostId, await getProfile(db, hostId), b.dish_id, b.quantity, { added_by: b.name.replace(/[<>]/g, "") }));
  }));

  // ---------- MCP endpoint: Streamable HTTP, stateless, bearer token per user ----------
  app.post("/mcp", (req, res, next) => {
    const token = bearer(req); // MCP accepts bearer tokens only, never cookies (no CSRF surface)
    authenticate(db, token)
      .then(async (user) => {
        if (!user) {
          res.status(401)
            .set("WWW-Authenticate", 'Bearer realm="twiggy", error="invalid_token"')
            .json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: send Authorization: Bearer <token>. Get a test token with POST /api/eval/token." }, id: null });
          return;
        }
        const server = buildMcpServer({ db, userId: user.id });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => {
          transport.close();
          server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      })
      .catch(next);
  });
  const noSession = (_req: Request, res: Response) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "This MCP server is stateless: use POST." }, id: null });
  };
  app.get("/mcp", noSession);
  app.delete("/mcp", noSession);

  // ---------- web app ----------
  if (fs.existsSync(config.webDist)) {
    app.use(express.static(config.webDist, { index: false, maxAge: "1h" }));
    app.get(/^\/(?!api|mcp|health).*/, (_req, res) => res.sendFile(path.join(config.webDist, "index.html")));
  }

  // ---------- errors ----------
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.details } });
    } else if (err instanceof z.ZodError) {
      res.status(400).json({ error: { code: "VALIDATION", message: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") } });
    } else if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "VALIDATION", message: "Body must be valid JSON." } });
    } else {
      console.error(`[http] ${req.method} ${req.path}`, err);
      res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong." } });
    }
  });
  return app;
}
