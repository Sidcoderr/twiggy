// Provider-neutral streaming chat with tool calling.
// Internally messages use the OpenAI shape; the Anthropic adapter converts at the edge.
import { setTimeout as sleep } from "node:timers/promises";
import { config } from "../config.js";

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Provider metadata echoed back unchanged (Gemini 3+ requires its thought_signature on later requests). */
  extra_content?: unknown;
}
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmResult {
  text: string;
  toolCalls: ToolCall[];
  usage: { input: number; output: number };
}

export interface LlmOptions {
  provider: "openai" | "anthropic";
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Used when `model` is overloaded or out of quota. */
  fallbackModel?: string;
  temperature: number;
}

export interface Llm {
  readonly model: string;
  complete(messages: ChatMessage[], tools: ToolDef[], onText: (delta: string) => void, signal?: AbortSignal): Promise<LlmResult>;
}

export function createLlm(o: LlmOptions = config.llm): Llm {
  return o.provider === "anthropic" ? anthropic(o) : openaiCompatible(o);
}

/** Parse a server-sent-events body into JSON payloads. */
async function* sse(res: Response): AsyncGenerator<any> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        yield JSON.parse(data);
      } catch {
        /* ignore keep-alives and partial junk */
      }
    }
  }
}

/** The provider is overloaded or out of quota. The message is safe to show to the user. */
export class LlmBusyError extends Error {
  constructor() {
    super("Genie's AI service is very busy right now. Please try again in a minute.");
  }
}

const TRIES = 3;
const MAX_WAIT_MS = 6000;

/** fetch with a few short retries on 429/5xx. Returns null when still busy, so the caller can switch model. */
async function post(url: string, init: RequestInit): Promise<Response | null> {
  for (let i = 1; ; i++) {
    const res = await fetch(url, init);
    if (res.status !== 429 && res.status < 500) return res;
    const retryAfter = Number(res.headers.get("retry-after")) * 1000 || 0;
    console.warn(`[llm] HTTP ${res.status} (try ${i}/${TRIES})`);
    await res.body?.cancel().catch(() => {});
    if (i === TRIES || retryAfter > MAX_WAIT_MS) return null; // a longer wait would look like a frozen chat
    await sleep(Math.max(retryAfter, 1000 * 2 ** (i - 1)), undefined, { signal: init.signal ?? undefined });
  }
}

async function check(res: Response) {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`LLM API ${res.status}: ${body.slice(0, 500)}`);
  }
}

const parseArgs = (s: string) => {
  try {
    const v = JSON.parse(s || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

/** Strip <think>…</think> blocks some open models emit inline. */
function thinkFilter(onText: (d: string) => void) {
  let inThink = false;
  let pending = "";
  return (delta: string) => {
    pending += delta;
    let out = "";
    for (;;) {
      if (inThink) {
        const end = pending.indexOf("</think>");
        if (end < 0) { pending = pending.slice(-8); break; }
        pending = pending.slice(end + 8);
        inThink = false;
      } else {
        const start = pending.indexOf("<think>");
        if (start < 0) {
          // keep a possible partial "<think" tag at the end
          const keep = pending.lastIndexOf("<");
          if (keep >= 0 && pending.length - keep < 7) { out += pending.slice(0, keep); pending = pending.slice(keep); }
          else { out += pending; pending = ""; }
          break;
        }
        out += pending.slice(0, start);
        pending = pending.slice(start + 7);
        inThink = true;
      }
    }
    if (out) onText(out);
    return out;
  };
}

function openaiCompatible(o: LlmOptions): Llm {
  const extraBody = process.env.LLM_EXTRA_BODY ? JSON.parse(process.env.LLM_EXTRA_BODY) : {};
  return {
    model: o.model,
    async complete(messages, tools, onText, signal) {
      const body = {
        model: o.model,
        temperature: o.temperature,
        stream: true,
        stream_options: { include_usage: true },
        messages: messages.map((m) =>
          m.role === "assistant" && m.tool_calls?.length
            ? { role: "assistant", content: m.content || null, tool_calls: m.tool_calls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.arguments) }, ...(t.extra_content ? { extra_content: t.extra_content } : {}) })) }
            : m,
        ),
        tools: tools.length ? tools.map((t) => ({ type: "function", function: t })) : undefined,
        ...extraBody,
      };
      const send = (model: string) =>
        post(`${o.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}) },
          body: JSON.stringify({ ...body, model }),
          signal,
        });
      const res = (await send(o.model)) ?? (o.fallbackModel ? await send(o.fallbackModel) : null);
      if (!res) throw new LlmBusyError();
      await check(res);
      let text = "";
      const calls: { id: string; name: string; args: string; extra?: unknown }[] = [];
      const usage = { input: 0, output: 0 };
      const emit = thinkFilter((d) => onText(d));
      for await (const chunk of sse(res)) {
        if (chunk.usage) {
          usage.input = chunk.usage.prompt_tokens ?? usage.input;
          usage.output = chunk.usage.completion_tokens ?? usage.output;
        }
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content) text += emit(delta.content);
        for (const tc of delta.tool_calls ?? []) {
          const idx = tc.index ?? calls.length;
          calls[idx] ??= { id: tc.id ?? `call_${idx}_${Date.now()}`, name: "", args: "" };
          if (tc.id) calls[idx].id = tc.id;
          if (tc.extra_content) calls[idx].extra = tc.extra_content;
          if (tc.function?.name) calls[idx].name += tc.function.name;
          if (tc.function?.arguments) calls[idx].args += typeof tc.function.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function.arguments);
        }
      }
      if (!usage.input) usage.input = Math.ceil(JSON.stringify(body.messages).length / 4);
      if (!usage.output) usage.output = Math.ceil((text.length + calls.reduce((s, c) => s + c.args.length, 0)) / 4);
      return { text, toolCalls: calls.filter(Boolean).filter((c) => c.name).map((c) => ({ id: c.id, name: c.name, arguments: parseArgs(c.args), ...(c.extra ? { extra_content: c.extra } : {}) })), usage };
    },
  };
}

function anthropic(o: LlmOptions): Llm {
  const base = o.baseUrl.includes("anthropic.com") ? o.baseUrl.replace(/\/$/, "") : "https://api.anthropic.com/v1";
  return {
    model: o.model,
    async complete(messages, tools, onText, signal) {
      const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const out: any[] = [];
      for (const m of messages) {
        if (m.role === "system") continue;
        if (m.role === "tool") {
          const block = { type: "tool_result", tool_use_id: m.tool_call_id, content: m.content };
          const last = out[out.length - 1];
          if (last?.role === "user" && Array.isArray(last.content) && last.content[0]?.type === "tool_result") last.content.push(block);
          else out.push({ role: "user", content: [block] });
        } else if (m.role === "assistant") {
          const content: any[] = [];
          if (m.content) content.push({ type: "text", text: m.content });
          for (const t of m.tool_calls ?? []) content.push({ type: "tool_use", id: t.id, name: t.name, input: t.arguments });
          out.push({ role: "assistant", content: content.length ? content : [{ type: "text", text: "…" }] });
        } else {
          out.push({ role: "user", content: m.content });
        }
      }
      const res = await post(`${base}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": o.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: o.model,
          max_tokens: 2048,
          temperature: o.temperature,
          stream: true,
          system,
          messages: out,
          tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        }),
        signal,
      });
      if (!res) throw new LlmBusyError();
      await check(res);
      let text = "";
      const blocks: Record<number, { id: string; name: string; json: string }> = {};
      const usage = { input: 0, output: 0 };
      for await (const ev of sse(res)) {
        if (ev.type === "message_start") usage.input = (ev.message?.usage?.input_tokens ?? 0) + (ev.message?.usage?.cache_read_input_tokens ?? 0);
        else if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") blocks[ev.index] = { id: ev.content_block.id, name: ev.content_block.name, json: "" };
        else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") { text += ev.delta.text; onText(ev.delta.text); }
        else if (ev.type === "content_block_delta" && ev.delta?.type === "input_json_delta") blocks[ev.index].json += ev.delta.partial_json;
        else if (ev.type === "message_delta" && ev.usage) usage.output = ev.usage.output_tokens ?? usage.output;
        else if (ev.type === "error") throw new Error(`LLM API error: ${JSON.stringify(ev.error)}`);
      }
      return { text, toolCalls: Object.values(blocks).map((b) => ({ id: b.id, name: b.name, arguments: parseArgs(b.json) })), usage };
    },
  };
}

export function costUsd(usage: { input: number; output: number }, o = config.llm) {
  return (usage.input * o.priceInPerM + usage.output * o.priceOutPerM) / 1_000_000;
}
