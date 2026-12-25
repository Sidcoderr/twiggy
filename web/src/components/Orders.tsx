import { useState } from "react";
import { api, rupees, STATUS_LABEL, type Order } from "../api";

const FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export function OrderCard({ order, compact, onOrder }: { order: Order; compact?: boolean; onOrder?: (o: Order) => void }) {
  const [err, setErr] = useState("");
  const idx = FLOW.indexOf(order.status);
  const cancel = async () => {
    setErr("");
    try {
      const o = await api<Order>(`/api/orders/${order.order_id}/cancel`, { method: "POST", body: {} });
      onOrder?.(o);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className={`order card ${compact ? "compact" : ""}`}>
      <div className="order-head">
        <b>{order.restaurant.name}</b>
        <span className={`status s-${order.status}`}>{STATUS_LABEL[order.status] ?? order.status}</span>
      </div>
      {order.status !== "CANCELLED" && (
        <div className="steps">
          {FLOW.map((s, i) => (
            <div key={s} className={`step ${i <= idx ? "done" : ""} ${i === idx ? "now" : ""}`}>
              <i />
              <span>{STATUS_LABEL[s]}</span>
            </div>
          ))}
        </div>
      )}
      <div className="muted tiny">
        {order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")} · {rupees(order.total)} · ETA {order.eta_minutes} min · {order.order_id}
      </div>
      {!compact && order.cancellable && <button className="ghost small" onClick={cancel}>Cancel order</button>}
      {err && <div className="error">{err}</div>}
    </div>
  );
}

export function OrdersDrawer({ orders, onClose, onOrder }: { orders: Record<string, Order>; onClose: () => void; onOrder: (o: Order) => void }) {
  const list = Object.values(orders).sort((a, b) => b.placed_at.localeCompare(a.placed_at));
  return (
    <div className="overlay" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>Your orders</h2>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
        {!list.length && <p className="muted">No orders yet.</p>}
        {list.map((o) => <OrderCard key={o.order_id} order={o} onOrder={onOrder} />)}
        <p className="muted tiny">Order status updates live. The demo kitchen runs on a fast clock: each step takes a few seconds.</p>
      </div>
    </div>
  );
}
