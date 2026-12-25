import type { Db, Queryable } from "../db/index.js";
import { catalog, deliversTo, getDish, getRestaurant, isOpenNow } from "./catalog.js";
import { DomainError } from "./errors.js";
import { emitCart } from "./events.js";
import { deliveryPoint, etaMinutes } from "./geo.js";
import { dishAllergens, dishConflicts, effectiveRules } from "./safety.js";
import type { DishRow, ExtraConstraints, Profile } from "./types.js";

export const MAX_QTY = 50;

interface CartRow {
  restaurant_id: string | null;
  version: number;
}
interface ItemRow {
  dish_id: string;
  quantity: number;
  added_by: string;
}

/** Every rule a dish must pass before it may enter a cart or an order. Throws on the first failure. */
export function assertDishAllowed(d: DishRow, p: Profile, extra?: ExtraConstraints) {
  const r = getRestaurant(d.restaurant_id);
  if (!isOpenNow(r)) {
    throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed right now and cannot take orders.`, { restaurant_id: r.id });
  }
  if (!deliversTo(r, p)) {
    throw new DomainError("OUT_OF_DELIVERY_AREA", `${r.name} is in ${r.city}; it does not deliver to ${p.city}.`, { restaurant_id: r.id });
  }
  const conflicts = dishConflicts(d, effectiveRules(p, extra));
  const allergen = conflicts.filter((c) => c.type === "allergen").map((c) => c.value);
  if (allergen.length) {
    throw new DomainError(
      "ALLERGEN_CONFLICT",
      `Blocked: ${d.name} (${d.id}) contains ${allergen.join(", ")}, which the user is allergic to or asked to avoid.`,
      { dish_id: d.id, allergens: allergen },
    );
  }
  if (conflicts.some((c) => c.type === "diet")) {
    const rules = effectiveRules(p, extra);
    throw new DomainError(
      "DIET_CONFLICT",
      `Blocked: ${d.name} (${d.id}) is ${d.veg_type}${rules.diet === "jain" && !d.jain_friendly ? " and not Jain-friendly" : ""}; the user's diet is ${rules.diet}.`,
      { dish_id: d.id, diet: rules.diet, veg_type: d.veg_type, jain_friendly: d.jain_friendly },
    );
  }
}

async function cartRow(q: Queryable, userId: string): Promise<CartRow> {
  const rows = await q.query<CartRow>(`SELECT restaurant_id, version FROM carts WHERE user_id = $1`, [userId]);
  if (rows.length) return rows[0];
  await q.query(`INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
  return { restaurant_id: null, version: 0 };
}

async function touch(q: Queryable, userId: string, restaurantId: string | null) {
  await q.query(`UPDATE carts SET restaurant_id = $2, version = version + 1, updated_at = now() WHERE user_id = $1`, [userId, restaurantId]);
}

export async function viewCart(q: Queryable, userId: string, p: Profile) {
  const cart = await cartRow(q, userId);
  const items = await q.query<ItemRow>(`SELECT dish_id, quantity, added_by FROM cart_items WHERE user_id = $1 ORDER BY added_at, dish_id`, [userId]);
  const r = cart.restaurant_id && items.length ? getRestaurant(cart.restaurant_id) : null;
  const lines = items.map((i) => {
    const d = catalog().dishes.get(i.dish_id)!;
    return {
      dish_id: d.id,
      name: d.name,
      price: d.price,
      quantity: i.quantity,
      line_total: d.price * i.quantity,
      veg_type: d.veg_type,
      spice_level: d.spice_level,
      allergens: dishAllergens(d),
      prep_minutes: d.prep_minutes,
      added_by: i.added_by || undefined,
    };
  });
  const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
  const prep = lines.length ? Math.max(...lines.map((l) => l.prep_minutes)) : 0;
  const eta = r ? etaMinutes(prep, r, deliveryPoint(p)) : null;
  const warnings: string[] = [];
  if (r && !isOpenNow(r)) warnings.push(`${r.name} has closed; this cart cannot be ordered.`);
  if (subtotal > p.budget) warnings.push(`Total ₹${subtotal} is above the user's default budget of ₹${p.budget}.`);
  return {
    restaurant: r ? { id: r.id, name: r.name, cuisine: r.cuisine, is_open: isOpenNow(r) } : null,
    items: lines,
    item_count: lines.reduce((s, l) => s + l.quantity, 0),
    subtotal,
    delivery_fee: 0,
    total: subtotal,
    eta_minutes: eta?.eta_minutes ?? null,
    distance_km: eta?.distance_km ?? null,
    budget: p.budget,
    version: cart.version,
    warnings,
  };
}

export type CartView = Awaited<ReturnType<typeof viewCart>>;

export interface AddOptions {
  replace_cart?: boolean;
  extra?: ExtraConstraints;
  added_by?: string;
}

export async function addToCart(db: Db, userId: string, p: Profile, dishId: string, quantity: number, opts: AddOptions = {}) {
  const cart = await addToCartTx(db, userId, p, dishId, quantity, opts);
  emitCart(userId);
  return cart;
}

async function addToCartTx(db: Db, userId: string, p: Profile, dishId: string, quantity: number, opts: AddOptions) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
    throw new DomainError("VALIDATION", `Quantity must be a whole number from 1 to ${MAX_QTY}.`);
  }
  const d = getDish(dishId);
  assertDishAllowed(d, p, opts.extra);
  return db.tx(async (q) => {
    const cart = await cartRow(q, userId);
    const count = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM cart_items WHERE user_id = $1`, [userId]);
    const hasItems = count[0].n > 0;
    if (hasItems && cart.restaurant_id && cart.restaurant_id !== d.restaurant_id) {
      if (!opts.replace_cart) {
        const cur = getRestaurant(cart.restaurant_id);
        throw new DomainError(
          "CART_RESTAURANT_MISMATCH",
          `The cart has items from ${cur.name}. A cart can only hold one restaurant; pass replace_cart=true to start a new cart.`,
          { cart_restaurant_id: cur.id, dish_restaurant_id: d.restaurant_id },
        );
      }
      await q.query(`DELETE FROM cart_items WHERE user_id = $1`, [userId]);
    }
    await q.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity, added_by) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = LEAST(cart_items.quantity + EXCLUDED.quantity, ${MAX_QTY})`,
      [userId, d.id, quantity, opts.added_by ?? ""],
    );
    await touch(q, userId, d.restaurant_id);
    return viewCart(q, userId, p);
  });
}

/** Set an item's quantity; 0 removes it. */
export async function updateCartItem(db: Db, userId: string, p: Profile, dishId: string, quantity: number, extra?: ExtraConstraints) {
  const cart = await updateCartItemTx(db, userId, p, dishId, quantity, extra);
  emitCart(userId);
  return cart;
}

async function updateCartItemTx(db: Db, userId: string, p: Profile, dishId: string, quantity: number, extra?: ExtraConstraints) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY) {
    throw new DomainError("VALIDATION", `Quantity must be a whole number from 0 to ${MAX_QTY}.`);
  }
  const d = getDish(dishId);
  if (quantity > 0) assertDishAllowed(d, p, extra);
  return db.tx(async (q) => {
    const existing = await q.query(`SELECT 1 FROM cart_items WHERE user_id = $1 AND dish_id = $2`, [userId, d.id]);
    if (!existing.length) throw new DomainError("NOT_FOUND", `${d.name} (${d.id}) is not in the cart.`, {}, 404);
    if (quantity === 0) await q.query(`DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2`, [userId, d.id]);
    else await q.query(`UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND dish_id = $2`, [userId, d.id, quantity]);
    const left = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM cart_items WHERE user_id = $1`, [userId]);
    const cart = await cartRow(q, userId);
    await touch(q, userId, left[0].n ? cart.restaurant_id : null);
    return viewCart(q, userId, p);
  });
}

export async function clearCart(db: Db, userId: string, p: Profile) {
  const cart = await db.tx(async (q) => {
    await cartRow(q, userId);
    await q.query(`DELETE FROM cart_items WHERE user_id = $1`, [userId]);
    await touch(q, userId, null);
    return viewCart(q, userId, p);
  });
  emitCart(userId);
  return cart;
}
