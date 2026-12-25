import { useCallback, useEffect, useState } from "react";
import { api, DIET_LABEL, type Cart, type Order, type Profile, type User } from "./api";
import { AuthScreen } from "./components/Auth";
import { CartPanel } from "./components/CartPanel";
import { Chat } from "./components/Chat";
import { GroupPage } from "./components/Group";
import { OrdersDrawer } from "./components/Orders";
import { ProfileModal } from "./components/ProfileModal";

export function App() {
  const groupCode = /^\/group\/([\w-]+)/.exec(location.pathname)?.[1];
  if (groupCode) return <GroupPage code={groupCode} />;
  return <Shell />;
}

function Shell() {
  const [me, setMe] = useState<{ user: User; profile: Profile } | null | undefined>(undefined);
  const refresh = useCallback(() => api("/api/me").then(setMe, () => setMe(null)), []);
  useEffect(() => void refresh(), [refresh]);

  if (me === undefined) return <div className="splash">Loading…</div>;
  if (!me) return <AuthScreen onDone={refresh} />;
  return <Main user={me.user} profile={me.profile} onProfile={(profile) => setMe({ ...me, profile })} onLogout={() => setMe(null)} />;
}

function Main({ user, profile, onProfile, onLogout }: { user: User; profile: Profile; onProfile: (p: Profile) => void; onLogout: () => void }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Record<string, Order>>({});
  const [panel, setPanel] = useState<"none" | "profile" | "orders">("none");
  const [chatInject, setChatInject] = useState<{ text: string; n: number } | null>(null);

  // G3: cart and order status are pushed live over SSE, whoever changed them (Genie, an MCP client, a friend).
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("cart", (e) => {
      const c = JSON.parse((e as MessageEvent).data);
      if (c) setCart(c);
    });
    es.addEventListener("order", (e) => {
      const o: Order = JSON.parse((e as MessageEvent).data);
      setOrders((prev) => ({ ...prev, [o.order_id]: o }));
    });
    return () => es.close();
  }, []);
  useEffect(() => {
    api<{ orders: Order[] }>("/api/orders").then((r) => setOrders(Object.fromEntries(r.orders.map((o) => [o.order_id, o]))));
  }, []);

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("genie.conversation");
    onLogout();
  };
  const active = Object.values(orders).filter((o) => !["DELIVERED", "CANCELLED"].includes(o.status)).length;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <span>Twiggy <b>Genie</b></span>
        </div>
        <div className="profile-pill" title="Your food rules: enforced on every order">
          <span>{DIET_LABEL[profile.diet]}</span>
          <span>{profile.allergens.length ? `No ${profile.allergens.join(", ").replace(/_/g, " ")}` : "No allergies"}</span>
          <span>{profile.city}</span>
          <span>₹{profile.budget} budget</span>
        </div>
        <nav>
          <button className="ghost" onClick={() => setPanel("orders")}>
            Orders{active ? <span className="badge">{active}</span> : null}
          </button>
          <button className="ghost" onClick={() => setPanel("profile")}>{user.name || user.email}</button>
          <button className="ghost" onClick={logout}>Log out</button>
        </nav>
      </header>
      <main className="layout">
        <Chat profile={profile} orders={orders} inject={chatInject} onCart={setCart} onOrder={(o) => setOrders((p) => ({ ...p, [o.order_id]: o }))} />
        <CartPanel cart={cart} onCart={setCart} onCheckout={() => setChatInject({ text: "Please preview my cart for checkout", n: Date.now() })} />
      </main>
      {panel === "profile" && <ProfileModal profile={profile} onSaved={onProfile} onClose={() => setPanel("none")} />}
      {panel === "orders" && <OrdersDrawer orders={orders} onClose={() => setPanel("none")} onOrder={(o) => setOrders((p) => ({ ...p, [o.order_id]: o }))} />}
    </div>
  );
}
