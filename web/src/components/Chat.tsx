import { useEffect, useRef, useState } from "react";
import { api, DIET_LABEL, rupees, streamChat, type Cart, type Order, type Preview, type Profile } from "../api";
import { Cloche } from "./Cloche";
import { Markdown } from "./Markdown";
import { OrderCard } from "./Orders";
import { Steps, type ToolTrace, type TurnMetrics } from "./Steps";
import { Thinking } from "./Thinking";
import { useSpeech } from "./voice";

interface Msg {
  role: "user" | "assistant";
  text: string;
  tools: ToolTrace[];
  guards: string[];
  preview?: Preview;
  orderId?: string;
  metrics?: TurnMetrics;
  error?: string;
  pending?: boolean;
}

const CONV_KEY = "genie.conversation";

const CUISINES = ["North Indian", "South Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Seafood", "Desserts"];

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? "Late-night cravings?" : h < 12 ? "Good morning! Breakfast?" : h < 16 ? "Good afternoon! Lunch time?" : h < 19 ? "Good evening! Snack time?" : "Good evening! Dinner time?";
}

function suggestions(): string[] {
  const h = new Date().getHours();
  const meal = h < 11 ? "breakfast" : h < 16 ? "lunch" : h < 19 ? "evening snack" : "dinner";
  const byMeal: Record<string, string[]> = {
    breakfast: ["A light South Indian breakfast under ₹200", "Idli or dosa that arrives in 30 minutes"],
    lunch: ["A filling lunch under ₹300", "Something healthy for lunch"],
    "evening snack": ["Spicy street food under ₹200", "Something sweet for chai time"],
    dinner: ["Biryani for dinner, not too spicy", "A dinner for two under ₹700"],
  };
  return [...byMeal[meal], "Kuch spicy chahiye, 250 ke andar", "Track my order"];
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
  const endRef = useRef<HTMLDivElement>(null);
  const speech = useSpeech();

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

  useEffect(() => {
    // Braces matter: newer browsers return a Promise here, which React would treat as a cleanup function.
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs]);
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
          {speech.supported && (
            <label className="toggle"><input type="checkbox" checked={speech.speakOn} onChange={(e) => speech.setSpeakOn(e.target.checked)} /> Speak replies</label>
          )}
          <button className="ghost small" onClick={newChat}>New chat</button>
        </div>
      </div>

      <div className="messages">
        {!msgs.length && (
          <div className="empty">
            <Cloche />
            <h3>{greeting()}</h3>
            <p>I'll stick to <b>{DIET_LABEL[profile.diet].toLowerCase()}</b> food{profile.allergens.length ? <> with no <b>{profile.allergens.join(", ").replace(/_/g, " ")}</b></> : null}, delivered in {profile.city}.</p>
            <div className="suggestions">
              {suggestions().map((s) => <button key={s} className="suggestion" onClick={() => send(s)}>{s}</button>)}
            </div>
            <div className="cuisines">
              <span>Or browse</span>
              {CUISINES.filter((name) => name !== "Seafood" || profile.diet === "nonveg").map((name) => (
                <button key={name} className="cuisine" onClick={() => send(`Show me some ${name} options`)}>{name}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {(m.text || m.pending) && (
              <div className="bubble">{m.text ? <Markdown text={m.text} /> : <Thinking />}</div>
            )}
            {m.preview && i === msgs.length - 1 && !busy && <PreviewCard p={m.preview} onAnswer={send} />}
            {m.orderId && orders[m.orderId] && <OrderCard order={orders[m.orderId]} compact />}
            {m.error && <div className="error">⚠ {m.error}</div>}
            {!m.pending && <Steps tools={m.tools} guards={m.guards} metrics={m.metrics} />}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. spicy veg food under ₹300, no peanuts" disabled={busy} />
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
