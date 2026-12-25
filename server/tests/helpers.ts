import { openDb, type Db } from "../src/db/index.js";
import { seedIfEmpty } from "../src/db/seed.js";
import { loadCatalog } from "../src/domain/catalog.js";
import { createEvalUser, getProfile, getUser, type ProfileInput } from "../src/domain/users.js";
import type { ChatMessage, Llm, LlmResult, ToolCall, ToolDef } from "../src/agent/llm.js";

export async function testDb(): Promise<Db> {
  const db = await openDb({ url: "", dir: "memory://" });
  await seedIfEmpty(db);
  await loadCatalog(db, true);
  return db;
}

export async function makeUser(db: Db, p: ProfileInput) {
  const { userId, token } = await createEvalUser(db, p);
  return { userId, token, user: await getUser(db, userId), profile: () => getProfile(db, userId) };
}

/** A fake LLM that follows a script: each step returns text and/or tool calls, chosen by a function. */
export function scriptedLlm(step: (ctx: { messages: ChatMessage[]; tools: ToolDef[]; lastTool?: { name: string; content: any } }) => Partial<LlmResult> & { calls?: Omit<ToolCall, "id">[] }): Llm & { system: string[] } {
  let n = 0;
  const system: string[] = [];
  return {
    model: "scripted",
    system,
    async complete(messages, tools, onText) {
      system.push(String(messages[0].content));
      const last = messages[messages.length - 1];
      const lastTool = last.role === "tool" ? { name: last.name, content: JSON.parse(last.content) } : undefined;
      const r = step({ messages, tools, lastTool });
      if (r.text) onText(r.text);
      return { text: r.text ?? "", toolCalls: (r.calls ?? []).map((c) => ({ ...c, id: `c${++n}` })), usage: { input: 10, output: 5 } };
    },
  };
}
