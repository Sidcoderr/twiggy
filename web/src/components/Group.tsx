import { useEffect, useState } from "react";
import { api, rupees, type Cart } from "../api";

interface GroupInfo {
  host: string;
  rules: { diet: string; allergens: string[]; city: string };
  cart: Cart;
}

/** Bonus: a friend opens the host's link and adds dishes to the shared cart. Same guardrails apply. */
export function GroupPage({ code }: { code: string }) {
  const [info, setInfo] = useState<GroupInfo | null>(null);
  const [menu, setMenu] = useState<any>(null);
  const [name, setName] = useState(() => localStorage.getItem("group.name") ?? "");
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      setInfo(await api(`/api/group/${code}`));
      setMenu(await api(`/api/group/${code}/menu?query=${encodeURIComponent(query)}`));
    } catch (e: any) {
      setErr(e.message);
    }
  };
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const pickRestaurant = async (id: string) => setMenu(await api(`/api/group/${code}/menu?restaurant_id=${id}`));
  const add = async (dishId: string, dishName: string) => {
    setErr("");
    setMsg("");
    if (!name.trim()) return setErr("Enter your name first.");
    localStorage.setItem("group.name", name.trim());
    try {
      await api(`/api/group/${code}/items`, { body: { dish_id: dishId, quantity: 1, name: name.trim() } });
      setMsg(`Added ${dishName}.`);
      setInfo(await api(`/api/group/${code}`));
    } catch (e: any) {
      setErr(e.message);
    }
  };

  if (err && !info) return <div className="splash">{err}</div>;
  if (!info) return <div className="splash">Loading…</div>;
  return (
    <div className="group-page">
      <header className="topbar">
        <div className="brand"><img src="/favicon.svg" alt="" width={28} height={28} /><span>Twiggy <b>group order</b></span></div>
      </header>
      <div className="layout">
        <section className="card">
          <h2>{info.host}'s group order</h2>
          <p className="muted">
            Food rules for this order: <b>{info.rules.diet}</b>{info.rules.allergens.length ? <>, no <b>{info.rules.allergens.join(", ")}</b></> : null}. Only dishes that fit are shown. {info.host} places the order.
          </p>
          <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Rahul" maxLength={40} /></label>
          {menu?.dishes ? (
            <>
              <h3>{menu.restaurant.name}</h3>
              <ul className="menu">
                {menu.dishes.map((d: any) => (
                  <li key={d.id}>
                    <div><div>{d.name}</div><div className="muted tiny">{d.spice_level ? `spice ${d.spice_level}/5` : "mild"} · {d.veg_type}</div></div>
                    <span>{rupees(d.price)}</span>
                    <button className="ghost small" onClick={() => add(d.id, d.name)}>Add</button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <form className="row" onSubmit={(e) => { e.preventDefault(); load(); }}>
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search dishes or restaurants" />
                <button className="ghost">Search</button>
              </form>
              <ul className="menu">
                {menu?.results?.map((r: any) => (
                  <li key={r.id}>
                    <div><div>{r.name}</div><div className="muted tiny">{r.cuisine} · ★ {r.rating}</div></div>
                    <button className="ghost small" onClick={() => pickRestaurant(r.id)}>Menu</button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {msg && <div className="ok">{msg}</div>}
          {err && <div className="error">{err}</div>}
        </section>
        <aside className="card">
          <h2>Shared cart</h2>
          {!info.cart.items.length && <p className="muted">Empty so far.</p>}
          <ul className="lines">
            {info.cart.items.map((i) => (
              <li key={i.dish_id}>
                <div className="line-main"><div>{i.quantity}× {i.name}</div><div className="muted tiny">{i.added_by ? `by ${i.added_by}` : `by ${info.host}`}</div></div>
                <div className="price">{rupees(i.line_total)}</div>
              </li>
            ))}
          </ul>
          {info.cart.items.length > 0 && <div className="cart-total"><span>Total</span><b>{rupees(info.cart.total)}</b></div>}
        </aside>
      </div>
    </div>
  );
}
