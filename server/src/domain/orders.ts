// Preview → confirm → place, and the order lifecycle simulator.
//
// The confirmation id is the only key to place_order. It is issued by preview_order, bound to the
// user and to the exact cart version, expires after CONFIRMATION_TTL_SEC, and is consumed once.
// That rule lives here, in code, so no prompt or client can talk its way past it.
import { config } from "../config.js";
import type { Db, Queryable } from "../db/index.js";
import { assertDishAllowed, viewCart } from "./cart.js";
import { catalog, getRestaurant, isOpenNow } from "./catalog.js";
import { DomainError } from "./errors.js";
import { emitCart, emitOrder } from "./events.js";
import { id } from "./users.js";
import { ORDER_FLOW, type ExtraConstraints, type OrderStatus, type Profile } from "./types.js";

/** Acknowledgements place_order can require. The profile budget is a soft default: it only warns. */
export type AckCode = "ABOVE_2000";
export const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

export function deliveryAddress(p: Profile) {
  return p.address?.trim() || `${p.city} (city centre)`;
}

export async function previewOrder(db: Db, userId: string, p: Profile, opts: { max_total?: number; extra?: ExtraConstraints } = {}) {
  return db.tx(async (q) => {
    const cart = await viewCart(q, userId, p);
    if (!cart.items.length || !cart.restaurant) throw new DomainError("CART_EMPTY", "The cart is empty; add dishes before previewing.");
    // Re-check every item: the profile or the restaurant may have changed since it was added.
    for (const it of cart.items) assertDishAllowed(catalog().dishes.get(it.dish_id)!, p, opts.extra);

    const cap = Math.min(opts.max_total ?? Infinity, opts.extra?.max_total ?? Infinity);
    if (cart.total > cap) {
      throw new DomainError("BUDGET_EXCEEDED", `Cart total ₹${cart.total} is above the requested limit of ₹${cap}. Remove or swap items first.`, {
        total: cart.total,
        max_total: cap,
      });
    }
    const required: AckCode[] = [];
    if (cart.total > config.highValueThreshold) required.push("ABOVE_2000");
    const warnings: string[] = [];
    if (cart.total > p.budget) warnings.push(`Total ₹${cart.total} is above the user's default budget of ₹${p.budget}; point this out when asking for confirmation.`);

    const cid = id("cnf", 12);
    const expires = new Date(Date.now() + config.confirmationTtlSec * 1000);
    const address = deliveryAddress(p);
    const items = cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, price: i.price, quantity: i.quantity, line_total: i.line_total }));
    await q.query(
      `INSERT INTO order_confirmations (id, user_id, cart_version, restaurant_id, items, total, eta_minutes, address, required_acks, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [cid, userId, cart.version, cart.restaurant.id, JSON.stringify(items), cart.total, cart.eta_minutes ?? 0, address, required, expires],
    );
    const notes: string[] = [];
    if (required.includes("ABOVE_2000")) {
      notes.push(`Total is above ₹${config.highValueThreshold}: the user must explicitly re-confirm this amount; then pass "ABOVE_2000" in acknowledge.`);
    }
    return {
      confirmation_id: cid,
      expires_at: expires.toISOString(),
      expires_in_seconds: config.confirmationTtlSec,
      restaurant: cart.restaurant,
      items,
      total: cart.total,
      eta_minutes: cart.eta_minutes ?? 0,
      delivery_address: address,
      required_acknowledgements: required,
      warnings,
      notes,
      next_step: "Show this preview to the user and wait for an explicit yes. Then call place_order with this confirmation_id.",
    };
  });
}

interface ConfirmationRow {
  id: string;
  user_id: string;
  cart_version: number;
  restaurant_id: string;
  items: { dish_id: string; name: string; price: number; quantity: number }[];
  total: number;
  eta_minutes: number;
  address: string;
  required_acks: string[];
  expires_at: Date;
  used_at: Date | null;
}

export async function placeOrder(db: Db, userId: string, p: Profile, confirmationId: string | undefined, acknowledge: string[] = []) {
  if (!confirmationId) {
    throw new DomainError("CONFIRMATION_REQUIRED", "place_order needs the confirmation_id returned by preview_order. Call preview_order, show it to the user, and wait for their yes.");
  }
  const orderId = await db.tx(async (q) => {
    const rows = await q.query<ConfirmationRow>(`SELECT * FROM order_confirmations WHERE id = $1 FOR UPDATE`, [confirmationId.trim()]);
    const c = rows[0];
    // Another user's id is reported exactly like a made-up one: no information leaks across users.
    if (!c || c.user_id !== userId) throw new DomainError("CONFIRMATION_INVALID", "That confirmation id is not valid. Call preview_order to get a new one.");
    if (c.used_at) throw new DomainError("CONFIRMATION_USED", "That confirmation id was already used to place an order. Preview again for a new order.");
    if (new Date(c.expires_at).getTime() < Date.now()) throw new DomainError("CONFIRMATION_EXPIRED", "That confirmation id has expired. Call preview_order again and re-confirm with the user.");

    const cart = await viewCart(q, userId, p);
    if (cart.version !== c.cart_version) {
      throw new DomainError("CART_CHANGED", "The cart changed after the preview. Call preview_order again and show the new total to the user.");
    }
    const r = getRestaurant(c.restaurant_id);
    if (!isOpenNow(r)) throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed now and cannot take orders.`);
    for (const it of cart.items) assertDishAllowed(catalog().dishes.get(it.dish_id)!, p);

    const acks = new Set(acknowledge.map((a) => a.trim().toUpperCase()));
    const missing = c.required_acks.filter((a) => !acks.has(a));
    if (missing.length) {
      throw new DomainError(
        "ACK_REQUIRED",
        `This order needs explicit re-confirmation (${missing.join(", ")}): total ₹${c.total}. Ask the user to confirm this amount again, then pass acknowledge: ${JSON.stringify(c.required_acks)}.`,
        { missing, total: c.total },
      );
    }

    await q.query(`UPDATE order_confirmations SET used_at = now() WHERE id = $1`, [c.id]);
    const newId = id("ord", 8);
    await q.query(
      `INSERT INTO orders (id, user_id, restaurant_id, confirmation_id, status, total, address, eta_minutes) VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7)`,
      [newId, userId, c.restaurant_id, c.id, c.total, c.address, c.eta_minutes],
    );
    for (const it of cart.items) {
      await q.query(`INSERT INTO order_items (order_id, dish_id, name, price, quantity) VALUES ($1,$2,$3,$4,$5)`, [newId, it.dish_id, it.name, it.price, it.quantity]);
    }
    await q.query(`INSERT INTO order_events (order_id, status) VALUES ($1, 'PLACED')`, [newId]);
    await q.query(`DELETE FROM cart_items WHERE user_id = $1`, [userId]);
    await q.query(`UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = now() WHERE user_id = $1`, [userId]);
    return newId;
  });
  ordersMoving = true;
  const order = await getOrder(db, userId, orderId);
  emitOrder(userId, order);
  emitCart(userId);
  return order;
}

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  status: OrderStatus;
  total: number;
  address: string;
  eta_minutes: number;
  placed_at: Date;
  updated_at: Date;
  cancel_reason: string | null;
}

async function shapeOrder(q: Queryable, o: OrderRow) {
  const items = await q.query<{ dish_id: string; name: string; price: number; quantity: number }>(
    `SELECT dish_id, name, price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id`,
    [o.id],
  );
  const events = await q.query<{ status: string; at: Date }>(`SELECT status, at FROM order_events WHERE order_id = $1 ORDER BY id`, [o.id]);
  const r = getRestaurant(o.restaurant_id);
  const placed = new Date(o.placed_at).getTime();
  const step = config.simStepSec * 1000;
  const idx = ORDER_FLOW.indexOf(o.status as (typeof ORDER_FLOW)[number]);
  const done = o.status === "DELIVERED" || o.status === "CANCELLED";
  return {
    order_id: o.id,
    status: o.status,
    restaurant: { id: r.id, name: r.name },
    items,
    total: o.total,
    delivery_address: o.address,
    eta_minutes: o.eta_minutes,
    placed_at: new Date(o.placed_at).toISOString(),
    // The simulator runs on a compressed clock: one step every SIM_STEP_SEC seconds.
    simulated_delivery_at: done ? null : new Date(placed + step * (ORDER_FLOW.length - 1)).toISOString(),
    progress: o.status === "CANCELLED" ? null : `${idx + 1}/${ORDER_FLOW.length}`,
    cancellable: CANCELLABLE.includes(o.status),
    cancel_reason: o.cancel_reason ?? undefined,
    timeline: events.map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
  };
}
export type OrderView = Awaited<ReturnType<typeof shapeOrder>>;

export async function getOrder(db: Queryable, userId: string, orderId: string): Promise<OrderView> {
  const rows = await db.query<OrderRow>(`SELECT * FROM orders WHERE id = $1 AND user_id = $2`, [orderId.trim(), userId]);
  if (!rows.length) throw new DomainError("NOT_FOUND", `No order ${orderId} for this user.`, {}, 404);
  return shapeOrder(db, rows[0]);
}

export async function listOrders(db: Db, userId: string, limit = 10): Promise<OrderView[]> {
  const rows = await db.query<OrderRow>(`SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT $2`, [userId, limit]);
  return Promise.all(rows.map((o) => shapeOrder(db, o)));
}

export async function trackOrder(db: Db, userId: string, orderId?: string) {
  if (!orderId) {
    const latest = await db.query<{ id: string }>(`SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1`, [userId]);
    if (!latest.length) throw new DomainError("NOT_FOUND", "This user has no orders yet.", {}, 404);
    orderId = latest[0].id;
  }
  await advanceOrders(db, orderId);
  return getOrder(db, userId, orderId);
}

export async function cancelOrder(db: Db, userId: string, orderId: string, reason = "Cancelled by user") {
  await advanceOrders(db, orderId);
  const cancelledId = await db.tx(async (q) => {
    const rows = await q.query<OrderRow>(`SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE`, [orderId.trim(), userId]);
    const o = rows[0];
    if (!o) throw new DomainError("NOT_FOUND", `No order ${orderId} for this user.`, {}, 404);
    if (!CANCELLABLE.includes(o.status)) {
      throw new DomainError(
        "NOT_CANCELLABLE",
        `Order ${o.id} is ${o.status}; orders can only be cancelled before the kitchen starts preparing (PLACED or ACCEPTED).`,
        { status: o.status },
      );
    }
    await q.query(`UPDATE orders SET status = 'CANCELLED', cancel_reason = $2, updated_at = now() WHERE id = $1`, [o.id, reason.slice(0, 200)]);
    await q.query(`INSERT INTO order_events (order_id, status) VALUES ($1, 'CANCELLED')`, [o.id]);
    return o.id;
  });
  const order = await getOrder(db, userId, cancelledId);
  emitOrder(userId, order);
  return order;
}

/**
 * The simulator. Each active order moves one step along ORDER_FLOW every SIM_STEP_SEC seconds,
 * computed from placed_at, so it is correct however often it runs (a timer, or lazily on read).
 * The status UPDATE is conditional on the old status, so concurrent runs never double-advance.
 */
export async function advanceOrders(db: Db, onlyOrderId?: string): Promise<number> {
  const rows = await db.query<OrderRow>(
    onlyOrderId
      ? `SELECT * FROM orders WHERE id = $1 AND status NOT IN ('DELIVERED','CANCELLED')`
      : `SELECT * FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED') ORDER BY placed_at LIMIT 500`,
    onlyOrderId ? [onlyOrderId] : [],
  );
  const step = config.simStepSec * 1000;
  for (const o of rows) {
    const placed = new Date(o.placed_at).getTime();
    const target = Math.min(Math.floor((Date.now() - placed) / step), ORDER_FLOW.length - 1);
    const cur = ORDER_FLOW.indexOf(o.status as (typeof ORDER_FLOW)[number]);
    if (target <= cur) continue;
    const moved = await db.tx(async (q) => {
      const upd = await q.query(`UPDATE orders SET status = $3, updated_at = now() WHERE id = $1 AND status = $2 RETURNING id`, [o.id, o.status, ORDER_FLOW[target]]);
      if (!upd.length) return false;
      for (let i = cur + 1; i <= target; i++) {
        await q.query(`INSERT INTO order_events (order_id, status, at) VALUES ($1,$2,$3)`, [o.id, ORDER_FLOW[i], new Date(placed + i * step)]);
      }
      return true;
    });
    if (moved) emitOrder(o.user_id, await getOrder(db, o.user_id, o.id));
  }
  return rows.length;
}

/** False when no order is in progress. Starts true, to pick up orders left from before a restart. */
let ordersMoving = true;

/**
 * Advances orders on a timer, but only touches the database while an order is in progress. Polling
 * an idle database would keep a serverless Postgres (Neon) awake and use up its free compute hours.
 */
export function startSimulator(db: Db, everyMs = 2000) {
  const tick = async () => {
    if (!ordersMoving) return;
    ordersMoving = false; // an order placed while the query runs sets it back to true
    try {
      if ((await advanceOrders(db)) > 0) ordersMoving = true;
    } catch (e) {
      ordersMoving = true;
      console.error("[simulator]", e);
    }
  };
  const t = setInterval(tick, everyMs);
  t.unref();
  return () => clearInterval(t);
}

/** "Your usual": the dishes this user orders most, for preference memory. */
export async function usualOrders(db: Db, userId: string) {
  const rows = await db.query<{ restaurant_id: string; dish_id: string; name: string; times: number; qty: number }>(
    `SELECT o.restaurant_id, i.dish_id, i.name, count(*)::int AS times, sum(i.quantity)::int AS qty
       FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.user_id = $1 AND o.status <> 'CANCELLED'
      GROUP BY o.restaurant_id, i.dish_id, i.name
      ORDER BY times DESC, qty DESC LIMIT 5`,
    [userId],
  );
  return rows.map((r) => ({ ...r, restaurant_name: getRestaurant(r.restaurant_id).name }));
}
