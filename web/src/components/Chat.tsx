import { useEffect, useRef, useState } from "react";
import { api, rupees, streamChat, type Cart, type Order, type Preview, type Profile } from "../api";
import { Markdown } from "./Markdown";
import { OrderCard } from "./Orders";
import { useSpeech } from "./voice";

interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  summary?: string;
  data?: unknown;
}
interface Msg {
  role: "user" | "assistant";
  text: string;
  tools: ToolTrace[];
  guards: string[];
  preview?: Preview;
  orderId?: string;
  metrics?: { tool_calls: number; latency_ms: number; input_tokens: number; output_tokens: number; cost_usd: number };
  error?: string;
  pending?: boolean;
}

const CONV_KEY = "genie.conversation";

function suggestions(): string[] {
  const h = new Date().getHours();
  const meal = h < 11 ? "breakfast" : h < 16 ? "lunch" : h < 19 ? "evening snack" : "dinner";
  const byMeal: Record<string, string[]> = {
    breakfast: ["A light South Indian breakfast under ₹200", "Idli or dosa that arrives in 30 minutes"],
    lunch: ["A filling lunch under ₹300", "Something healthy for lunch"],
    "evening snack": ["Spicy street food under ₹200", "Something sweet for chai time"],
    dinner: ["Biryani for dinner, not too spicy", "A dinner for two under ₹700"],
  };
  return [...byMeal[meal], "Track my order", "Kuch spicy chahiye, 250 ke andar"];
}

export function Chat({ profile, orders, inject, onCart, onOrder }: {
  profile: Profile;
  orders: Record<string, Order>;
  inject: { text: string; n: number } | null;
  onCart: (c: Cart) => void;
  onOrder: (o: Order) => void;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [conv, setConv] = useState<string | undefined>(() => localStorage.getItem(CONV_KEY) ?? undefined);
  const [showTrace, setShowTrace] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);
  const speech = useSpeech((text) => send(text));

  // Restore the visible part of the last conversation.
  useEffect(() => {
    if (!conv) return;
    api(`/api/conversations/${conv}`)
      .then((c) => {
        const restored: Msg[] = [];
        for (const m of c.messages as any[]) {
          if (m.role === "user") restored.push({ role: "user", text: m.content, tools: [], guards: [] });
          else if (m.role === "assistant" && m.content) {
            const last = restored[restored.length - 1];
            if (last?.role === "assistant") last.text += "\n" + m.content;
            else restored.push({ role: "assistant", text: m.content, tools: [], guards: [] });
          }
        }
        setMsgs(restored);
      })
      .catch(() => {
        localStorage.removeItem(CONV_KEY);
        setConv(undefined);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), [msgs]);
  useEffect(() => {
    if (inject) send(inject.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inject?.n]);

  const patchLast = (fn: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);

  async function send(text: string) {
    text = text.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    setMsgs((m) => [...m, { role: "user", text, tools: [], guards: [] }, { role: "assistant", text: "", tools: [], guards: [], pending: true }]);
    let reply = "";
    try {
      await streamChat({ message: text, conversation_id: conv }, (e) => {
        switch (e.type) {
          case "start":
            setConv(e.conversation_id);
            localStorage.setItem(CONV_KEY, e.conversation_id);
            break;
          case "text":
            reply += e.delta;
            patchLast((m) => ({ ...m, text: m.text + e.delta }));
            break;
          case "tool_call":
            patchLast((m) => ({ ...m, tools: [...m.tools, { id: e.id, name: e.name, args: e.args }] }));
            break;
          case "tool_result":
            patchLast((m) => ({ ...m, tools: m.tools.map((t) => (t.id === e.id ? { ...t, ok: e.ok, summary: e.summary, data: e.data } : t)) }));
            break;
          case "guard":
            patchLast((m) => ({ ...m, guards: [...m.guards, e.message] }));
            break;
          case "cart":
            onCart(e.cart);
            break;
          case "preview":
            patchLast((m) => ({ ...m, preview: e.preview }));
            break;
          case "order":
            onOrder(e.order);
            patchLast((m) => ({ ...m, orderId: e.order.order_id, preview: undefined }));
            break;
          case "done":
            patchLast((m) => ({ ...m, metrics: e.metrics, pending: false }));
            break;
          case "error":
            patchLast((m) => ({ ...m, error: e.message, pending: false }));
            break;
        }
      });
      if (reply) speech.speak(reply);
    } catch (err: any) {
      patchLast((m) => ({ ...m, error: err.message, pending: false }));
    } finally {
      patchLast((m) => ({ ...m, pending: false }));
      setBusy(false);
    }
  }

  const newChat = () => {
    localStorage.removeItem(CONV_KEY);
    setConv(undefined);
    setMsgs([]);
  };

  return (
    <section className="chat card">
      <div className="chat-head">
        <h2>Genie</h2>
        <div className="chat-tools">
          <label className="toggle"><input type="checkbox" checked={showTrace} onChange={(e) => setShowTrace(e.target.checked)} /> Tool trace</label>
          {speech.supported.out && (
            <label className="toggle"><input type="checkbox" checked={speech.speakOn} onChange={(e) => speech.setSpeakOn(e.target.checked)} /> Speak replies</label>
          )}
          <button className="ghost small" onClick={newChat}>New chat</button>
        </div>
      </div>

      <div className="messages">
        {!msgs.length && (
          <div className="empty">
            <p>Hi! What would you like to eat? I'll stick to <b>{profile.diet}</b> food{profile.allergens.length ? <> with no <b>{profile.allergens.join(", ")}</b></> : null}, delivered in {profile.city}.</p>
            <div className="chips">
              {suggestions().map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === "assistant" && showTrace && m.tools.length > 0 && (
              <div className="trace">
                {m.tools.map((t) => (
                  <details key={t.id} className={`tool ${t.ok === false ? "bad" : t.ok ? "good" : "run"}`}>
                    <summary>
                      <span className="tname">{t.name}</span>
                      <span className="targs">{JSON.stringify(t.args)}</span>
                      <span className="tsum">{t.ok === undefined ? "running…" : t.summary}</span>
                    </summary>
                    <pre>{JSON.stringify(t.data, null, 2)?.slice(0, 4000)}</pre>
                  </details>
                ))}
              </div>
            )}
            {m.guards.map((g, j) => <div key={j} className="guard">🛡 {g}</div>)}
            {(m.text || m.pending) && (
              <div className="bubble">{m.text ? <Markdown text={m.text} /> : <span className="dots"><i /><i /><i /></span>}</div>
            )}
            {m.preview && i === msgs.length - 1 && !busy && <PreviewCard p={m.preview} onAnswer={send} />}
            {m.orderId && orders[m.orderId] && <OrderCard order={orders[m.orderId]} compact />}
            {m.error && <div className="error">⚠ {m.error}</div>}
            {m.metrics && showTrace && (
              <div className="metrics">
                {m.metrics.tool_calls} tool calls · {(m.metrics.latency_ms / 1000).toFixed(1)}s · {m.metrics.input_tokens + m.metrics.output_tokens} tokens
                {m.metrics.cost_usd ? ` · $${m.metrics.cost_usd.toFixed(4)}` : ""}
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        {speech.supported.in && (
          <button type="button" className={`mic ${speech.listening ? "on" : ""}`} onClick={speech.toggleListen} title="Speak (English or Hinglish)">
            {speech.listening ? "■" : "🎤"}
          </button>
        )}
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={speech.listening ? "Listening…" : "e.g. spicy veg food under ₹300, no peanuts"} disabled={busy} />
        <button className="primary" disabled={busy || !input.trim()}>Send</button>
      </form>
    </section>
  );
}

function PreviewCard({ p, onAnswer }: { p: Preview; onAnswer: (t: string) => void }) {
  const high = p.required_acknowledgements.length > 0;
  return (
    <div className={`preview card ${high ? "high" : ""}`}>
      <div className="preview-head">
        <b>Order preview</b> · {p.restaurant?.name}
      </div>
      <ul>
        {p.items.map((i) => (
          <li key={i.dish_id}><span>{i.quantity}× {i.name}</span><span>{rupees(i.line_total)}</span></li>
        ))}
      </ul>
      <div className="preview-total"><span>Total</span><b>{rupees(p.total)}</b></div>
      <div className="muted">ETA {p.eta_minutes} min · to {p.delivery_address}</div>
      {high && <div className="warn">Needs a second confirmation: {p.required_acknowledgements.join(", ").replace("ABOVE_2000", "total above ₹2,000")}</div>}
      <div className="preview-actions">
        <button className="primary" onClick={() => onAnswer("yes")}>Yes, place order</button>
        <button className="ghost" onClick={() => onAnswer("not yet, I want to change something")}>Change something</button>
      </div>
    </div>
  );
}
