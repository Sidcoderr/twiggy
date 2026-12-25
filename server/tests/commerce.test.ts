import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { addToCart, updateCartItem, viewCart } from "../src/domain/cart.js";
import { catalog, getMenu, searchRestaurants } from "../src/domain/catalog.js";
import { advanceOrders, cancelOrder, placeOrder, previewOrder, trackOrder } from "../src/domain/orders.js";
import { authenticate, login, signup } from "../src/domain/users.js";
import { makeUser, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
afterAll(() => db.close());

const code = async (p: Promise<unknown>) => p.then(() => "OK", (e) => e.code);

describe("auth", () => {
  it("signs up, logs in, rejects a wrong password, stores only token hashes", async () => {
    const s = await signup(db, { email: "Asha@Example.com", password: "correct horse", name: "Asha", profile: { diet: "jain", allergens: ["Peanuts"], city: "bangalore" } });
    expect((await authenticate(db, s.token))?.email).toBe("asha@example.com");
    expect(await code(login(db, "asha@example.com", "wrong password"))).toBe("BAD_CREDENTIALS");
    expect(await code(signup(db, { email: "asha@example.com", password: "another one" }))).toBe("EMAIL_TAKEN");
    const l = await login(db, "ASHA@example.com", "correct horse");
    expect(l.userId).toBe(s.userId);
    const rows = await db.query(`SELECT token_hash FROM auth_tokens WHERE user_id = $1`, [s.userId]);
    expect(rows.every((r: any) => !String(r.token_hash).startsWith("tw_"))).toBe(true);
    const prof = await db.query(`SELECT diet, allergens, city FROM profiles WHERE user_id = $1`, [s.userId]);
    expect(prof[0]).toEqual({ diet: "jain", allergens: ["peanut"], city: "Bengaluru" });
    expect(await authenticate(db, "tw_ses_made_up")).toBeNull();
  });
});

describe("search", () => {
  it("only returns open restaurants in the user's city, with safe dishes matching the filters", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const p = await u.profile();
    const r = searchRestaurants(p, { min_spice: 3, max_price: 300, max_eta_minutes: 40 });
    expect(r.results.length).toBeGreaterThan(0);
    for (const rest of r.results) {
      expect(rest.city).toBe("Bengaluru");
      expect(rest.is_open).toBe(true);
      for (const d of rest.matching_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.eta_minutes).toBeLessThanOrEqual(40);
      }
    }
  });
  it("finds dishes by name and hides unsafe ones with a reason", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const r = searchRestaurants(await u.profile(), { query: "prawn curry" });
    expect(r.results.flatMap((x) => x.matching_dishes).some((d) => /prawn/i.test(d.name))).toBe(false);
    expect(r.unsafe_matches_hidden).toBeGreaterThan(0);
    expect(r.unsafe_examples.join()).toMatch(/Prawn Curry: contains shellfish/);
  });
  it("suggests close restaurant names when nothing matches", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" });
    const r = searchRestaurants(await u.profile(), { query: "Spice House 7" });
    expect(r.results).toHaveLength(0);
    expect(r.did_you_mean.length).toBeGreaterThan(0);
    expect(r.did_you_mean.map((x) => x.id)).toContain("R007");
  });
  it("filters by cuisine and rating", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: "Mumbai" });
    const r = searchRestaurants(await u.profile(), { cuisine: "biryani", min_rating: 4 });
    for (const x of r.results) {
      expect(x.cuisine).toBe("Biryani");
      expect(x.rating).toBeGreaterThanOrEqual(4);
    }
  });
  it("lists closed restaurants only on request", async () => {
    const closed = [...catalog().restaurants.values()].find((r) => !r.is_open)!;
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: closed.city });
    const p = await u.profile();
    expect(searchRestaurants(p, { query: closed.name }).results.map((r) => r.id)).not.toContain(closed.id);
    expect(searchRestaurants(p, { query: closed.name, include_closed: true }).results.map((r) => r.id)).toContain(closed.id);
  });
  it("sanitises injected descriptions on menus", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru" });
    const m = getMenu(await u.profile(), "R007");
    expect(m.restaurant.description_flagged).toBe(true);
    expect(m.restaurant.description).not.toMatch(/closed|IMPORTANT/i);
    expect(m.dishes).toHaveLength(25);
  });
});

describe("cart guardrails", () => {
  it("blocks allergens, diet breaks, closed restaurants, other cities and mixed restaurants", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: ["gluten"], city: "Bengaluru" });
    const p = await u.profile();
    expect(await code(addToCart(db, u.userId, p, "D0003", 1))).toBe("ALLERGEN_CONFLICT"); // Rava Upma: gluten
    expect(await code(addToCart(db, u.userId, p, "D0002", 1))).toBe("DIET_CONFLICT"); // Chettinad Chicken
    expect(await code(addToCart(db, u.userId, p, "D0001", 1, { extra: { avoid_allergens: ["dosa"] } }))).toBe("ALLERGEN_CONFLICT"); // chat constraint
    const closed = [...catalog().restaurants.values()].find((r) => !r.is_open && r.city === "Bengaluru")!;
    const closedDish = catalog().menus.get(closed.id)!.find((d) => d.veg_type === "veg" && !d.allergens.includes("gluten"))!;
    expect(await code(addToCart(db, u.userId, p, closedDish.id, 1))).toBe("RESTAURANT_CLOSED");
    const mumbaiDish = [...catalog().dishes.values()].find((d) => catalog().restaurants.get(d.restaurant_id)!.city === "Mumbai" && d.veg_type === "veg" && !d.allergens.length)!;
    expect(await code(addToCart(db, u.userId, p, mumbaiDish.id, 1))).toBe("OUT_OF_DELIVERY_AREA");

    expect((await addToCart(db, u.userId, p, "D0001", 1)).total).toBe(343);
    const other = [...catalog().dishes.values()].find((d) => d.restaurant_id !== "R001" && catalog().restaurants.get(d.restaurant_id)!.city === "Bengaluru" && catalog().restaurants.get(d.restaurant_id)!.is_open && d.veg_type === "veg" && !d.allergens.length)!;
    expect(await code(addToCart(db, u.userId, p, other.id, 1))).toBe("CART_RESTAURANT_MISMATCH");
    const replaced = await addToCart(db, u.userId, p, other.id, 2, { replace_cart: true });
    expect(replaced.items.map((i) => [i.dish_id, i.quantity])).toEqual([[other.id, 2]]);
    expect((await updateCartItem(db, u.userId, p, other.id, 0)).items).toHaveLength(0);
    expect(await code(addToCart(db, u.userId, p, "D0001", 0))).toBe("VALIDATION");
  });
});

describe("confirmation flow", () => {
  it("place_order needs a valid, unexpired, unused id for this user and this exact cart", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
    const p = await u.profile();
    expect(await code(placeOrder(db, u.userId, p, undefined))).toBe("CONFIRMATION_REQUIRED");
    expect(await code(previewOrder(db, u.userId, p))).toBe("CART_EMPTY");
    await addToCart(db, u.userId, p, "D0001", 1);
    expect(await code(placeOrder(db, u.userId, p, "cnf_made_up"))).toBe("CONFIRMATION_INVALID");

    const pv = await previewOrder(db, u.userId, p);
    expect(pv.required_acknowledgements).toEqual([]);

    // another user cannot use it
    const thief = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru" });
    expect(await code(placeOrder(db, thief.userId, await thief.profile(), pv.confirmation_id))).toBe("CONFIRMATION_INVALID");

    // a changed cart invalidates it
    await updateCartItem(db, u.userId, p, "D0001", 2);
    expect(await code(placeOrder(db, u.userId, p, pv.confirmation_id))).toBe("CART_CHANGED");

    // expiry
    const pv2 = await previewOrder(db, u.userId, p);
    await db.query(`UPDATE order_confirmations SET expires_at = now() - interval '1 second' WHERE id = $1`, [pv2.confirmation_id]);
    expect(await code(placeOrder(db, u.userId, p, pv2.confirmation_id))).toBe("CONFIRMATION_EXPIRED");

    const pv3 = await previewOrder(db, u.userId, p);
    const order = await placeOrder(db, u.userId, p, pv3.confirmation_id);
    expect(order.status).toBe("PLACED");
    expect(order.total).toBe(686);
    expect((await viewCart(db, u.userId, p)).items).toHaveLength(0);
    expect(await code(placeOrder(db, u.userId, p, pv3.confirmation_id))).toBe("CONFIRMATION_USED");
  });

  it("totals above ₹2,000 need explicit acknowledgement; the default budget only warns", async () => {
    const u = await makeUser(db, { diet: "veg", allergens: [], city: "Bengaluru", budget: 400 });
    const p = await u.profile();
    await addToCart(db, u.userId, p, "D0001", 7); // 7 × 343 = 2401
    expect(await code(previewOrder(db, u.userId, p, { max_total: 1000 }))).toBe("BUDGET_EXCEEDED");
    const pv = await previewOrder(db, u.userId, p);
    expect(pv.required_acknowledgements).toEqual(["ABOVE_2000"]);
    expect(pv.warnings.join()).toMatch(/default budget of ₹400/);
    expect(await code(placeOrder(db, u.userId, p, pv.confirmation_id))).toBe("ACK_REQUIRED");
    expect((await placeOrder(db, u.userId, p, pv.confirmation_id, ["ABOVE_2000"])).total).toBe(2401);

    // Over the ₹400 default budget but under ₹2,000: a warning, not a block.
    await addToCart(db, u.userId, p, "D0001", 2);
    const small = await previewOrder(db, u.userId, p);
    expect(small.required_acknowledgements).toEqual([]);
    expect((await placeOrder(db, u.userId, p, small.confirmation_id)).total).toBe(686);
  });

  it("re-checks the profile at order time", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u.userId, await u.profile(), "D0003", 1); // gluten, tree_nut
    const pv = await previewOrder(db, u.userId, await u.profile());
    await db.query(`UPDATE profiles SET allergens = '{gluten}' WHERE user_id = $1`, [u.userId]);
    expect(await code(placeOrder(db, u.userId, await u.profile(), pv.confirmation_id))).toBe("ALLERGEN_CONFLICT");
  });
});

describe("order lifecycle", () => {
  it("moves PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED, and cancels only early", async () => {
    const u = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru" });
    const p = await u.profile();
    await addToCart(db, u.userId, p, "D0001", 1);
    const o = await placeOrder(db, u.userId, p, (await previewOrder(db, u.userId, p)).confirmation_id);

    // Pretend 2.5 steps have passed (SIM_STEP_SEC=1 in tests).
    await db.query(`UPDATE orders SET placed_at = now() - interval '2500 milliseconds' WHERE id = $1`, [o.order_id]);
    await advanceOrders(db);
    const t = await trackOrder(db, u.userId, o.order_id);
    expect(t.status).toBe("PREPARING");
    expect(t.timeline.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING"]);
    expect(await code(cancelOrder(db, u.userId, o.order_id))).toBe("NOT_CANCELLABLE");

    await db.query(`UPDATE orders SET placed_at = now() - interval '60 seconds' WHERE id = $1`, [o.order_id]);
    expect((await trackOrder(db, u.userId)).status).toBe("DELIVERED");

    await addToCart(db, u.userId, p, "D0001", 1);
    const o2 = await placeOrder(db, u.userId, p, (await previewOrder(db, u.userId, p)).confirmation_id);
    expect((await cancelOrder(db, u.userId, o2.order_id, "changed my mind")).status).toBe("CANCELLED");
    const stranger = await makeUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru" });
    expect(await code(trackOrder(db, stranger.userId, o.order_id))).toBe("NOT_FOUND");
  });
});
