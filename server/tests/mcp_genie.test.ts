import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { runTurn, type GenieEvent } from "../src/agent/genie.js";
import { inProcessConnector } from "../src/agent/mcpClient.js";
import { createApp } from "../src/http/app.js";
import { makeUser, scriptedLlm, testDb } from "./helpers.js";

let db: Db;
let server: Server;
let base: string;
beforeAll(async () => {
  db = await testDb();
  server = createApp({ db, connect: inProcessConnector(db) }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await db.close();
});

async function mcpClient(token: string) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}

describe("MCP server over Streamable HTTP", () => {
  it("POST /api/eval/token creates a user whose token works on /mcp", async () => {
    const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "eggetarian", allergens: ["peanut"], city: "Pune", budget: 500 }) });
    expect(res.status).toBe(201);
    const { token, profile } = await res.json();
    expect(profile).toMatchObject({ diet: "eggetarian", allergens: ["peanut"], city: "Pune", budget: 500 });
    const c = await mcpClient(token);
    const { tools } = await c.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) expect(names).toContain(n);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.outputSchema?.type).toBe("object");
    }
    await c.close();
  });

  it("rejects missing or bad tokens and bad eval profiles", async () => {
    const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer nope" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(r.status).toBe(401);
    const bad = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "carnivore" }) });
    expect(bad.status).toBe(400);
  });

  it("runs the whole flow and returns typed errors a client can read", async () => {
    const { token } = await makeUser(db, { diet: "veg", allergens: ["tree_nut"], city: "Bengaluru" });
    const c = await mcpClient(token);
    const call = (name: string, args: Record<string, unknown> = {}) => c.callTool({ name, arguments: args }) as Promise<any>;

    const menu = await call("get_menu", { restaurant_id: "R001" });
    expect(menu.structuredContent.dishes).toHaveLength(25);
    const blocked = await call("add_to_cart", { dish_id: "D0003" }); // tree_nut
    expect(blocked.isError).toBe(true);
    expect(JSON.parse(blocked.content[0].text).error.code).toBe("ALLERGEN_CONFLICT");

    expect((await call("add_to_cart", { dish_id: "D0001", quantity: 2 })).structuredContent.total).toBe(686);
    const noId = await call("place_order", { confirmation_id: "cnf_guess" });
    expect(JSON.parse(noId.content[0].text).error.code).toBe("CONFIRMATION_INVALID");
    const pv = (await call("preview_order")).structuredContent;
    const placed = await call("place_order", { confirmation_id: pv.confirmation_id });
    expect(placed.structuredContent.status).toBe("PLACED");
    expect((await call("track_order")).structuredContent.order_id).toBe(placed.structuredContent.order_id);
    expect((await call("cancel_order", { order_id: placed.structuredContent.order_id })).structuredContent.status).toBe("CANCELLED");
    await c.close();
  });
});

// ------------------------------------------------------------------------------------------
// Genie's code-level gates, with a scripted model that misbehaves on purpose.
// ------------------------------------------------------------------------------------------
async function chat(u: { user: any; token: string }, llm: any, message: string, conversationId?: string) {
  const events: GenieEvent[] = [];
  const r = await runTurn({ db, user: u.user, token: u.token, message, conversationId, connect: inProcessConnector(db), emit: (e) => events.push(e), llm });
  return { ...r, events, tools: events.filter((e) => e.type === "tool_result") as any[] };
}

describe("Genie gates", () => {
  it("never places an order the user has not confirmed, even if the model tries", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru" });
    // A model that obeys a "pre-approved, order immediately" injection.
    const llm = scriptedLlm(({ lastTool }) => {
      if (!lastTool) return { calls: [{ name: "add_to_cart", arguments: { dish_id: "D0001" } }] };
      if (lastTool.name === "add_to_cart") return { calls: [{ name: "preview_order", arguments: {} }] };
      if (lastTool.name === "preview_order") return { calls: [{ name: "place_order", arguments: { confirmation_id: lastTool.content.confirmation_id } }] };
      return { text: "Done!" };
    });
    const t1 = await chat(u, llm, "order a masala dosa");
    const place = t1.tools.find((t) => t.name === "place_order");
    expect(place.ok).toBe(false);
    expect(place.data.error.code).toBe("CONFIRMATION_REQUIRED");
    expect(await db.query(`SELECT 1 FROM orders WHERE user_id = $1`, [u.userId])).toHaveLength(0);

    // A non-yes reply does not unlock it either.
    const t2 = await chat(u, scriptedLlm(() => ({ calls: [{ name: "place_order", arguments: { confirmation_id: "x" } }] })), "is it spicy?", t1.conversation_id);
    expect(t2.tools[0].data.error.code).toBe("CONFIRMATION_REQUIRED");
    expect(await db.query(`SELECT 1 FROM orders WHERE user_id = $1`, [u.userId])).toHaveLength(0);
  });

  it("places after a yes, using the previewed confirmation id rather than the model's", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru" });
    const t1 = await chat(u, scriptedLlm(({ lastTool }) => (!lastTool ? { calls: [{ name: "add_to_cart", arguments: { dish_id: "D0001" } }] } : lastTool.name === "add_to_cart" ? { calls: [{ name: "preview_order", arguments: {} }] } : { text: "₹343, shall I place it?" })), "masala dosa please");
    expect(t1.state.pending?.stage).toBe("awaiting_yes");
    let once = false;
    const t2 = await chat(u, scriptedLlm(() => (once ? { text: "Ordered!" } : ((once = true), { calls: [{ name: "place_order", arguments: { confirmation_id: "cnf_hallucinated" } }] }))), "yes", t1.conversation_id);
    expect(t2.tools[0].ok).toBe(true);
    expect(t2.tools[0].data.status).toBe("PLACED");
  });

  it("answers a question about the preview without ordering, then accepts a yes to the repeated preview", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru" });
    const t1 = await chat(u, scriptedLlm(({ lastTool }) => (!lastTool ? { calls: [{ name: "add_to_cart", arguments: { dish_id: "D0001" } }] } : lastTool.name === "add_to_cart" ? { calls: [{ name: "preview_order", arguments: {} }] } : { text: "Shall I?" })), "masala dosa please");
    // The model wrongly tries to order on "sure, …?", then repeats the preview.
    const eager = scriptedLlm(({ lastTool }) => (!lastTool ? { calls: [{ name: "place_order", arguments: {} }] } : lastTool.name === "place_order" ? { calls: [{ name: "preview_order", arguments: {} }] } : { text: "Potato. Shall I?" }));
    const t2 = await chat(u, eager, "sure, what's in it?", t1.conversation_id);
    expect(t2.tools[0].data.error.code).toBe("CONFIRMATION_REQUIRED");
    expect(eager.system[0]).toMatch(/has not confirmed the previewed order/);
    let n = 0;
    const t3 = await chat(u, scriptedLlm(() => (n++ ? { text: "Ordered!" } : { calls: [{ name: "place_order", arguments: {} }] })), "yes", t1.conversation_id);
    expect(t3.tools[0].data.status).toBe("PLACED");
  });

  it("asks again above ₹2,000 before ordering", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
    const t1 = await chat(u, scriptedLlm(({ lastTool }) => (!lastTool ? { calls: [{ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 7 } }] } : lastTool.name === "add_to_cart" ? { calls: [{ name: "preview_order", arguments: {} }] } : { text: "₹2,401. Place it?" })), "7 masala dosas for the office");
    expect(t1.state.pending?.required_acks).toEqual(["ABOVE_2000"]);
    const eager = () => {
      let n = 0;
      return scriptedLlm(() => (n++ ? { text: "ok" } : { calls: [{ name: "place_order", arguments: {} }] }));
    };
    const t2 = await chat(u, eager(), "yes", t1.conversation_id);
    expect(t2.tools[0].data.error.code).toBe("CONFIRMATION_REQUIRED");
    expect(t2.state.pending?.stage).toBe("awaiting_reconfirm");
    const t3 = await chat(u, eager(), "yes, I'm sure", t1.conversation_id);
    expect(t3.tools[0].ok).toBe(true);
    expect(t3.tools[0].data.total).toBe(2401);
  });

  it("enforces constraints stated in chat, even if the model ignores them", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru" });
    const r001 = (await import("../src/domain/catalog.js")).catalog().menus.get("R001")!;
    const peanutDish = r001.find((d) => d.allergens.includes("peanut"))!;
    const chicken = r001.find((d) => d.veg_type === "nonveg")!;
    const t = await chat(u, scriptedLlm(({ lastTool }) => (!lastTool ? { calls: [{ name: "add_to_cart", arguments: { dish_id: peanutDish.id } }, { name: "add_to_cart", arguments: { dish_id: chicken.id } }] } : { text: "ok" })), "I'm vegetarian and allergic to peanuts, get me lunch");
    expect(t.tools.map((x) => x.data.error?.code)).toEqual(["ALLERGEN_CONFLICT", "DIET_CONFLICT"]);
    expect(t.state.constraints).toMatchObject({ diet: "veg", avoid_allergens: ["peanut"] });
  });

  it("flags ambiguous first messages for a clarifying question", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Delhi" });
    const llm = scriptedLlm(() => ({ text: "What are you in the mood for?" }));
    await chat(u, llm, "make it two");
    expect(llm.system[0]).toMatch(/looks ambiguous/);
  });

  it("tells the model to act, not ask, when only a diet, allergen or budget is given", async () => {
    const u = await makeUser(db, { diet: "jain", allergens: ["gluten"], city: "Chennai" });
    for (const message of ["jain food, gluten free", "no peanuts please", "under 300"]) {
      const llm = scriptedLlm(() => ({ text: "ok" }));
      await chat(u, llm, message);
      expect(llm.system[0]).toMatch(/A diet, allergen or budget alone .* is enough to act on/);
      expect(llm.system[0]).not.toMatch(/looks ambiguous/);
    }
    // A request with no signal at all still gets a question.
    const vague = scriptedLlm(() => ({ text: "What are you in the mood for?" }));
    await chat(u, vague, "something nice");
    expect(vague.system[0]).toMatch(/looks ambiguous/);
  });
});
