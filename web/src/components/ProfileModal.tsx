import { useState } from "react";
import { ALLERGENS, api, CITIES, DIET_LABEL, type Diet, type Profile } from "../api";

export function ProfileModal({ profile, onSaved, onClose }: { profile: Profile; onSaved: (p: Profile) => void; onClose: () => void }) {
  const [p, setP] = useState<Profile>(profile);
  const [custom, setCustom] = useState("");
  const [msg, setMsg] = useState("");
  const [token, setToken] = useState<{ token: string; mcp_url: string } | null>(null);

  const save = async () => {
    try {
      const r = await api<{ profile: Profile }>("/api/me/profile", { method: "PUT", body: { diet: p.diet, allergens: p.allergens, city: p.city, address: p.address, budget: p.budget } });
      onSaved(r.profile);
      setMsg("Saved.");
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  const toggle = (a: string) => setP((s) => ({ ...s, allergens: s.allergens.includes(a) ? s.allergens.filter((x) => x !== a) : [...s.allergens, a] }));
  const mcp = async () => setToken(await api("/api/me/mcp-token", { method: "POST" }));

  const extra = p.allergens.filter((a) => !ALLERGENS.includes(a));
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal card" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>Profile</h2>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
        <p className="muted tiny">Genie and every MCP client enforce these rules in code: dishes that break them can't be added to your cart.</p>
        <div className="row">
          <label>Diet
            <select value={p.diet} onChange={(e) => setP({ ...p, diet: e.target.value as Diet })}>
              {Object.entries(DIET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>City
            <select value={p.city} onChange={(e) => setP({ ...p, city: e.target.value })}>
              {CITIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Default budget (₹)<input type="number" min={50} value={p.budget} onChange={(e) => setP({ ...p, budget: Number(e.target.value) })} /></label>
        </div>
        <fieldset>
          <legend>Allergies</legend>
          <div className="chips">
            {[...ALLERGENS, ...extra].map((a) => (
              <button type="button" key={a} className={`chip ${p.allergens.includes(a) ? "on" : ""}`} onClick={() => toggle(a)}>{a.replace("_", " ")}</button>
            ))}
          </div>
          <div className="row">
            <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other, e.g. mushroom" />
            <button type="button" className="ghost" onClick={() => { if (custom.trim()) { toggle(custom.trim().toLowerCase()); setCustom(""); } }}>Add</button>
          </div>
        </fieldset>
        <label>Delivery address<input value={p.address} onChange={(e) => setP({ ...p, address: e.target.value })} /></label>
        <div className="row end">
          {msg && <span className="muted tiny">{msg}</span>}
          <button className="primary" onClick={save}>Save profile</button>
        </div>

        <hr />
        <h3>Use Twiggy from Claude, Cursor or any MCP client</h3>
        <p className="muted tiny">Create a personal token, then add the Twiggy MCP server with it as a bearer token. Treat it like a password.</p>
        <button className="ghost" onClick={mcp}>Create MCP token</button>
        {token && (
          <div className="token">
            <div><b>URL</b> <code>{token.mcp_url}</code></div>
            <div><b>Header</b> <code>Authorization: Bearer {token.token}</code></div>
            <pre>{JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["mcp-remote", token.mcp_url, "--header", `Authorization: Bearer ${token.token}`] } } }, null, 2)}</pre>
            <div className="muted tiny">Paste into Claude Desktop's claude_desktop_config.json. Cursor: add the URL and header in mcp.json.</div>
          </div>
        )}
      </div>
    </div>
  );
}
