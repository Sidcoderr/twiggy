import { useEffect, useState } from "react";
import { ALLERGENS, api, CITIES, DIET_LABEL, type Diet } from "../api";

interface DemoAccount {
  name: string;
  email: string;
  password: string;
  diet: Diet;
  allergens: string[];
  city: string;
}

export function AuthScreen({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demos, setDemos] = useState<DemoAccount[]>([]);
  useEffect(() => {
    api<{ accounts: DemoAccount[] }>("/api/demo-accounts").then((r) => setDemos(r.accounts), () => {});
  }, []);

  const demoLogin = async (a: DemoAccount) => {
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/login", { body: { email: a.email, password: a.password } });
      onDone();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") await api("/api/auth/login", { body: { email, password } });
      else await api("/api/auth/signup", { body: { email, password, name, profile: { diet, allergens, city, address, budget } } });
      onDone();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-hero">
        <img src="/favicon.svg" alt="" width={56} height={56} />
        <h1>Twiggy Genie</h1>
        <p>Tell Genie what you feel like eating. It finds food that fits your diet, allergies and budget, shows you the cart, and orders only when you say yes.</p>
        <div className="demo-chat" aria-hidden="true">
          <div className="demo-bubble me">Something spicy under ₹300, no peanuts</div>
          <div className="demo-bubble">Found one that fits your diet and budget. Here's your cart. Shall I place this order?</div>
          <div className="demo-bubble me">Swap it for something less spicy</div>
        </div>
        <p className="hero-note">Also works from Claude Desktop, Cursor or any MCP client.</p>
      </div>
      <form className="card auth-form" onSubmit={submit}>
        <div className="tabs">
          <button type="button" className={mode === "signup" ? "on" : ""} onClick={() => setMode("signup")}>Sign up</button>
          <button type="button" className={mode === "login" ? "on" : ""} onClick={() => setMode("login")}>Log in</button>
        </div>
        {mode === "signup" && (
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Asha" /></label>
        )}
        <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
        <label>Password<input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
        {mode === "signup" && (
          <>
            <div className="row">
              <label>Diet
                <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)}>
                  {Object.entries(DIET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label>City
                <select value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>Budget (₹)<input type="number" min={50} value={budget} onChange={(e) => setBudget(Number(e.target.value))} /></label>
            </div>
            <fieldset>
              <legend>Allergies</legend>
              <div className="chips">
                {ALLERGENS.map((a) => (
                  <button type="button" key={a} className={`chip ${allergens.includes(a) ? "on" : ""}`} onClick={() => setAllergens((s) => (s.includes(a) ? s.filter((x) => x !== a) : [...s, a]))}>
                    {a.replace("_", " ")}
                  </button>
                ))}
              </div>
            </fieldset>
            <label>Delivery address<input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Flat, street, area" /></label>
          </>
        )}
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{busy ? "…" : mode === "signup" ? "Create account" : "Log in"}</button>
        {mode === "login" && demos.length > 0 && (
          <div className="demos">
            <p>Just looking? Sign in with a demo account</p>
            {demos.map((a) => (
              <button type="button" key={a.email} disabled={busy} onClick={() => demoLogin(a)}>
                <b>{DIET_LABEL[a.diet]}</b>
                <span>no {a.allergens.join(", ").replace(/_/g, " ")}</span>
              </button>
            ))}
            <p className="demo-note">
              Demo accounts show {demos[0].city} restaurants only. For other cities, <button type="button" onClick={() => setMode("signup")}>sign up</button> with your own details.
            </p>
          </div>
        )}
      </form>
    </div>
  );
}
