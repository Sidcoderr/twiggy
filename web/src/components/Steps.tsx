export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  summary?: string;
  data?: unknown;
}
export interface TurnMetrics {
  tool_calls: number;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

const LABELS: Record<string, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read the menu",
  add_to_cart: "Added to cart",
  update_cart_item: "Updated the cart",
  clear_cart: "Emptied the cart",
  view_cart: "Checked the cart",
  preview_order: "Prepared the order preview",
  place_order: "Placed the order",
  track_order: "Checked the order status",
  cancel_order: "Cancelled the order",
  get_profile: "Checked your profile",
  set_constraints: "Noted your preferences",
};

/** The MCP tool-call trace of one reply: closed by default, plain words first, raw data one click deeper. */
export function Steps({ tools, guards, metrics }: { tools: ToolTrace[]; guards: string[]; metrics?: TurnMetrics }) {
  if (!tools.length) return null;
  return (
    <details className="steps-panel">
      <summary>See how Genie did this · {tools.length} {tools.length === 1 ? "step" : "steps"}</summary>
      <div className="trace">
        {tools.map((t) => (
          <details key={t.id} className={`tool ${t.ok === false ? "bad" : t.ok ? "good" : "run"}`}>
            <summary>
              <span className="tname">{t.ok === false ? "Not allowed or failed" : LABELS[t.name] ?? t.name}</span>
              <code>{t.name}</code>
              <span className="tsum">{t.summary}</span>
            </summary>
            <pre>{JSON.stringify({ input: t.args, output: t.data }, null, 2).slice(0, 4000)}</pre>
          </details>
        ))}
        {guards.map((g, i) => <div key={i} className="guard">Safety check: {g}</div>)}
        {metrics && (
          <div className="metrics">
            {metrics.tool_calls} tool calls · {(metrics.latency_ms / 1000).toFixed(1)}s · {metrics.input_tokens + metrics.output_tokens} tokens
            {metrics.cost_usd ? ` · $${metrics.cost_usd.toFixed(4)}` : ""}
          </div>
        )}
      </div>
    </details>
  );
}
