import { useState } from "react";
import { api, rupees, type Cart } from "../api";

const VEG_DOT: Record<string, string> = { veg: "veg", egg: "egg", nonveg: "nonveg" };

export function CartPanel({ cart, onCart, onCheckout }: { cart: Cart | null; onCart: (c: Cart) => void; onCheckout: () => void }) {
  const [error, setError] = useState("");
  const [link, setLink] = useState("");

  const setQty = async (dishId: string, quantity: number) => {
    setError("");
    try {
      onCart(await api(`/api/cart/items/${dishId}`, { method: "PATCH", body: { quantity } }));
    } catch (e: any) {
      setError(e.message);
    }
  };
  const clear = async () => onCart(await api("/api/cart", { method: "DELETE" }));
  const share = async () => {
    const g = await api<{ path: string }>("/api/group", { method: "POST" });
    const url = `${location.origin}${g.path}`;
    setLink(url);
    navigator.clipboard?.writeText(url).catch(() => {});
  };

  return (
    <aside className="cart card">
      <div className="cart-head">
        <h2>Cart</h2>
        {cart?.items.length ? <button className="ghost small" onClick={clear}>Clear</button> : null}
      </div>
      {!cart || !cart.items.length ? (
        <div className="cart-empty">
          <b>Nothing here yet</b>
          <p className="muted">Ask Genie for something, or share a group link so friends can add dishes.</p>
        </div>
      ) : (
        <>
          <div className="cart-rest">
            <b>{cart.restaurant?.name}</b>
            <span className="muted"> · {cart.restaurant?.cuisine}</span>
            {!cart.restaurant?.is_open && <span className="warn"> · closed</span>}
          </div>
          <ul className="lines">
            {cart.items.map((i) => (
              <li key={i.dish_id}>
                <span className={`dot ${VEG_DOT[i.veg_type]}`} title={i.veg_type} />
                <div className="line-main">
                  <div>{i.name}</div>
                  <div className="muted tiny">
                    {i.spice_level ? `spice ${i.spice_level}/5` : "mild"} {i.allergens.length ? `· ${i.allergens.join(", ")}` : ""}
                    {i.added_by ? ` · added by ${i.added_by}` : ""}
                  </div>
                </div>
                <div className="qty">
                  <button onClick={() => setQty(i.dish_id, i.quantity - 1)} aria-label="less">−</button>
                  <span key={i.quantity} className="bump">{i.quantity}</span>
                  <button onClick={() => setQty(i.dish_id, i.quantity + 1)} aria-label="more">+</button>
                </div>
                <div className="price">{rupees(i.line_total)}</div>
              </li>
            ))}
          </ul>
          <div className="cart-total">
            <span>Total</span>
            <b key={cart.total} className="bump">{rupees(cart.total)}</b>
          </div>
          <div className="muted tiny">ETA about {cart.eta_minutes} min · free delivery</div>
          {cart.warnings.map((w) => <div key={w} className="warn tiny">{w}</div>)}
          <button className="primary wide" onClick={onCheckout}>Checkout with Genie</button>
        </>
      )}
      {error && <div className="error">{error}</div>}
      <div className="group">
        <button className="ghost wide" onClick={share}>Start a group order</button>
        {link && (
          <div className="tiny">
            Link copied. Friends can add dishes here: <a href={link} target="_blank" rel="noreferrer">{link}</a>
          </div>
        )}
      </div>
    </aside>
  );
}
