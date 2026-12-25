// Restaurants and menus. The catalogue is read-only seed data (3,000 rows), so it is loaded once
// into memory and filtered in code: fast, and identical on Postgres and PGlite.
import { config } from "../config.js";
import type { Db } from "../db/index.js";
import { DomainError } from "./errors.js";
import { deliveryPoint, etaMinutes, isWithinHours } from "./geo.js";
import { dishAllergens, dishConflicts, effectiveRules, plainText, sanitiseDescription, type Conflict } from "./safety.js";
import type { DishRow, ExtraConstraints, Profile, RestaurantRow } from "./types.js";

export interface Catalog {
  restaurants: Map<string, RestaurantRow>;
  dishes: Map<string, DishRow>;
  menus: Map<string, DishRow[]>;
}

let cache: Catalog | null = null;

export async function loadCatalog(db: Db, force = false): Promise<Catalog> {
  if (cache && !force) return cache;
  const rs = await db.query<RestaurantRow>(`SELECT * FROM restaurants ORDER BY id`);
  const ds = await db.query<DishRow>(`SELECT * FROM dishes ORDER BY id`);
  const menus = new Map<string, DishRow[]>();
  for (const d of ds) (menus.get(d.restaurant_id) ?? menus.set(d.restaurant_id, []).get(d.restaurant_id)!).push(d);
  cache = { restaurants: new Map(rs.map((r) => [r.id, r])), dishes: new Map(ds.map((d) => [d.id, d])), menus };
  return cache;
}

export function catalog(): Catalog {
  if (!cache) throw new Error("catalog not loaded");
  return cache;
}

export function isOpenNow(r: RestaurantRow, now = new Date()): boolean {
  if (!r.is_open) return false;
  return config.enforceOpenHours ? isWithinHours(r.open_hours, now) : true;
}

export function deliversTo(r: RestaurantRow, p: Profile): boolean {
  return !config.enforceCity || r.city.toLowerCase() === p.city.toLowerCase();
}

/** The safe, public view of a restaurant. Description is sanitised: it is third-party text. */
export function publicRestaurant(r: RestaurantRow, p: Profile) {
  const desc = sanitiseDescription(r.description);
  const prepMin = Math.min(...(catalog().menus.get(r.id) ?? []).map((d) => d.prep_minutes));
  const eta = etaMinutes(prepMin, r, deliveryPoint(p));
  return {
    id: r.id,
    name: plainText(r.name, 80),
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    price_band: r.price_band,
    open_hours: r.open_hours,
    is_open: isOpenNow(r),
    delivers_to_you: deliversTo(r, p),
    distance_km: eta.distance_km,
    min_eta_minutes: eta.eta_minutes,
    description: desc.text,
    description_flagged: desc.flagged,
  };
}

export function publicDish(d: DishRow, r: RestaurantRow, p: Profile, conflicts: Conflict[]) {
  return {
    id: d.id,
    restaurant_id: d.restaurant_id,
    name: plainText(d.name, 80),
    price: d.price,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spice_level,
    allergens: dishAllergens(d),
    prep_minutes: d.prep_minutes,
    eta_minutes: etaMinutes(d.prep_minutes, r, deliveryPoint(p)).eta_minutes,
    rating: d.rating,
    safe_for_you: conflicts.length === 0,
    conflicts: conflicts.map((c) => (c.type === "diet" ? `not ${c.value}` : `contains ${c.value}`)),
  };
}

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  include_closed?: boolean;
  sort?: "relevance" | "rating" | "eta" | "price";
  limit?: number;
}

const STOP = new Set(["a", "an", "the", "some", "something", "food", "me", "i", "want", "get", "order", "from", "for", "please", "with", "and", "of", "to", "in", "near", "best", "good", "nice", "under", "rs", "restaurant", "dish", "dishes"]);
const stem = (w: string) => w.replace(/(es|s)$/, "");
export const tokens = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w)).map(stem);

function textScore(qt: string[], hay: string): number {
  if (!qt.length) return 1;
  const ht = new Set(tokens(hay));
  return qt.filter((t) => ht.has(t) || [...ht].some((h) => h.length > 3 && t.length > 3 && (h.startsWith(t) || t.startsWith(h)))).length / qt.length;
}

export function searchRestaurants(p: Profile, f: SearchFilters, extra?: ExtraConstraints) {
  const rules = effectiveRules(p, extra);
  const qt = tokens(f.query ?? "");
  const cuisine = f.cuisine?.toLowerCase().replace(/s$/, "");
  const results = [];
  let closedSkipped = 0;
  let unsafeTotal = 0;
  const unsafeExamples = new Set<string>();

  for (const r of catalog().restaurants.values()) {
    if (!deliversTo(r, p)) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) continue;
    if (f.min_rating != null && r.rating < f.min_rating) continue;
    const open = isOpenNow(r);
    const restScore = textScore(qt, `${r.name} ${r.cuisine}`);

    let unsafe = 0;
    const matched = [];
    for (const d of catalog().menus.get(r.id) ?? []) {
      const dishScore = Math.max(restScore, textScore(qt, `${d.name} ${r.cuisine}`));
      if (qt.length && dishScore < 0.5) continue;
      if (f.veg_only && d.veg_type !== "veg") continue;
      if (f.max_price != null && d.price > f.max_price) continue;
      if (f.min_spice != null && d.spice_level < f.min_spice) continue;
      if (f.max_spice != null && d.spice_level > f.max_spice) continue;
      const pd = publicDish(d, r, p, dishConflicts(d, rules));
      if (f.max_eta_minutes != null && pd.eta_minutes > f.max_eta_minutes) continue;
      if (!pd.safe_for_you) {
        // never offer what the user cannot eat, but say what was hidden and why
        unsafe++;
        if (unsafeExamples.size < 4) unsafeExamples.add(`${d.name.replace(/ \((Combo|Large|Regular|Special)\)$/, "")}: ${pd.conflicts.join(", ")}`);
        continue;
      }
      matched.push({ ...pd, _score: dishScore });
    }
    unsafeTotal += unsafe;
    if (!matched.length && !(qt.length && restScore >= 0.6 && unsafe)) continue;
    if (!open && !f.include_closed) { closedSkipped++; continue; }

    matched.sort((a, b) => b._score - a._score || b.rating - a.rating || a.price - b.price);
    const best = matched.length ? Math.max(...matched.map((m) => m._score)) : restScore;
    results.push({
      ...publicRestaurant(r, p),
      relevance: Math.round(best * 100) / 100,
      matching_dishes: matched.slice(0, 6).map(({ _score, ...d }) => d),
      matching_dish_count: matched.length,
      unsafe_dishes_hidden: unsafe,
    });
  }

  const sort = f.sort ?? "relevance";
  results.sort((a, b) => {
    const eta = (x: typeof a) => Math.min(...x.matching_dishes.map((d) => d.eta_minutes), 999);
    const price = (x: typeof a) => Math.min(...x.matching_dishes.map((d) => d.price), 99999);
    if (sort === "rating") return b.rating - a.rating;
    if (sort === "eta") return eta(a) - eta(b);
    if (sort === "price") return price(a) - price(b);
    return b.relevance - a.relevance || b.rating - a.rating || eta(a) - eta(b);
  });

  // Nothing matched well: offer the closest restaurant names, so the agent can ask "did you mean…?"
  const didYouMean = !results.length && qt.length
    ? [...catalog().restaurants.values()]
        .filter((r) => deliversTo(r, p) && (isOpenNow(r) || f.include_closed))
        .map((r) => ({ r, s: textScore(qt, r.name) }))
        .filter((x) => x.s >= 0.3)
        .sort((a, b) => b.s - a.s || b.r.rating - a.r.rating)
        .slice(0, 3)
        .map(({ r, s }) => ({ id: r.id, name: plainText(r.name, 80), cuisine: r.cuisine, rating: r.rating, is_open: isOpenNow(r), relevance: Math.round(s * 100) / 100 }))
    : [];

  return {
    city: p.city,
    applied_rules: { diet: rules.diet, avoid_allergens: rules.allergens },
    results: results.slice(0, Math.min(f.limit ?? 8, 20)),
    did_you_mean: didYouMean,
    total_matches: results.length,
    closed_restaurants_skipped: closedSkipped,
    unsafe_matches_hidden: unsafeTotal,
    unsafe_examples: [...unsafeExamples],
  };
}

export function getRestaurant(id: string): RestaurantRow {
  const r = catalog().restaurants.get(id.trim().toUpperCase());
  if (!r) throw new DomainError("NOT_FOUND", `No restaurant with id ${id}.`, {}, 404);
  return r;
}

export function getDish(id: string): DishRow {
  const d = catalog().dishes.get(id.trim().toUpperCase());
  if (!d) throw new DomainError("NOT_FOUND", `No dish with id ${id}.`, {}, 404);
  return d;
}

export function getMenu(p: Profile, restaurantId: string, opts: { safe_only?: boolean } = {}, extra?: ExtraConstraints) {
  const r = getRestaurant(restaurantId);
  const rules = effectiveRules(p, extra);
  const dishes = (catalog().menus.get(r.id) ?? []).map((d) => publicDish(d, r, p, dishConflicts(d, rules)));
  const shown = opts.safe_only ? dishes.filter((d) => d.safe_for_you) : dishes;
  return {
    restaurant: publicRestaurant(r, p),
    applied_rules: { diet: rules.diet, avoid_allergens: rules.allergens },
    dishes: shown,
    unsafe_dishes_hidden: dishes.length - shown.length,
  };
}
