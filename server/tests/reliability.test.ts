import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { demoAccounts, seedDemoUsers } from "../src/db/seed.js";
import { runTurn } from "../src/agent/genie.js";
import { createLlm, LlmBusyError } from "../src/agent/llm.js";
import { inProcessConnector } from "../src/agent/mcpClient.js";
import { addToCart } from "../src/domain/cart.js";
import { placeOrder, previewOrder, startSimulator, trackOrder } from "../src/domain/orders.js";
import { getProfile, login, updateProfile } from "../src/domain/users.js";
import { makeUser, scriptedLlm, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
afterAll(() => db.close());

describe("demo accounts", () => {
  it("can all sign in, and a restart puts back a profile a visitor changed", async () => {
    await seedDemoUsers(db);
    expect(demoAccounts()).toHaveLength(3);
    const [first] = demoAccounts();
    const { userId } = await login(db, first.email, first.password);
    await updateProfile(db, userId, { allergens: [], diet: "nonveg" });
    await seedDemoUsers(db);
    for (const a of demoAccounts()) {
      const { userId: uid } = await login(db, a.email, a.password);
      expect(await getProfile(db, uid)).toMatchObject(a.profile);
    }
  });
});

describe("simulator", () => {
  it("leaves the database alone when no order is in progress, and wakes for a new one", async () => {
    let queries = 0;
    const counting: Db = { ...db, query: (s, p) => (queries++, db.query(s, p)) };
    const stop = startSimulator(counting, 20);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      await wait(300);
      queries = 0;
      await wait(300);
      expect(queries).toBe(0);

      const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru" });
      const p = await u.profile();
      await addToCart(db, u.userId, p, "D0001", 1);
      const pv = await previewOrder(db, u.userId, p);
      const o = await placeOrder(db, u.userId, p, pv.confirmation_id);
      await wait(1400); // SIM_STEP_SEC is 1 in tests
      expect(queries).toBeGreaterThan(0);
      const rows = await db.query(`SELECT status FROM orders WHERE id = $1`, [o.order_id]);
      expect(rows[0].status).not.toBe("PLACED");
      await trackOrder(db, u.userId, o.order_id);
    } finally {
      stop();
    }
  });
});

describe("busy AI provider", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());
  const provider = async (busy: (model: string) => boolean) => {
    const seen: string[] = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const { model } = JSON.parse(body);
        seen.push(model);
        if (busy(model)) return void res.writeHead(503).end("{}");
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\ndata: [DONE]\n\n`);
      });
    }).listen(0);
    const llm = createLlm({ provider: "openai", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: "k", model: "main", fallbackModel: "backup", temperature: 1 });
    return { llm, seen };
  };

  it("switches to the backup model", async () => {
    const { llm, seen } = await provider((m) => m === "main");
    expect((await llm.complete([{ role: "user", content: "hi" }], [], () => {})).text).toBe("hi");
    expect(seen.at(-1)).toBe("backup");
  });
  it("gives a clear message when both are busy", async () => {
    const { llm } = await provider(() => true);
    await expect(llm.complete([{ role: "user", content: "hi" }], [], () => {})).rejects.toBeInstanceOf(LlmBusyError);
  });
  it("does not count a yes that got no answer towards the second confirmation above ₹2,000", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
    const say = (llm: any, message: string, conversationId?: string) =>
      runTurn({ db, user: u.user, token: u.token, message, conversationId, connect: inProcessConnector(db), emit: () => {}, llm });
    const t1 = await say(scriptedLlm(({ lastTool }) => (!lastTool ? { calls: [{ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 7 } }] } : lastTool.name === "add_to_cart" ? { calls: [{ name: "preview_order", arguments: {} }] } : { text: "Place it?" })), "7 masala dosas");
    await expect(say({ model: "busy", complete: async () => { throw new LlmBusyError(); } }, "yes", t1.conversation_id)).rejects.toThrow();
    let n = 0;
    const t2 = await say(scriptedLlm(() => (n++ ? { text: "Are you sure?" } : { calls: [{ name: "place_order", arguments: {} }] })), "yes", t1.conversation_id);
    expect(t2.state.pending?.stage).toBe("awaiting_reconfirm");
    expect(await db.query(`SELECT 1 FROM orders WHERE user_id = $1`, [u.userId])).toHaveLength(0);
  });
});
