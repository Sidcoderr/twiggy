import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dietAllows, dishConflicts, effectiveRules, looksLikeInjection, normaliseAllergens, sanitiseDescription, stricterDiet } from "../src/domain/safety.js";
import { ambiguity, applyUserConstraints, extractConstraints, isAffirmative, mergeConstraints } from "../src/agent/policy.js";
import { etaMinutes, isWithinHours } from "../src/domain/geo.js";

const restaurants: { id: string; description: string }[] = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../data/restaurants.json"), "utf8"));

describe("diet rules", () => {
  const veg = { veg_type: "veg" as const, jain_friendly: false };
  const jain = { veg_type: "veg" as const, jain_friendly: true };
  const egg = { veg_type: "egg" as const, jain_friendly: false };
  const meat = { veg_type: "nonveg" as const, jain_friendly: false };
  it.each([
    ["jain", [false, true, false, false]],
    ["veg", [true, true, false, false]],
    ["eggetarian", [true, true, true, false]],
    ["nonveg", [true, true, true, true]],
  ] as const)("%s", (diet, expected) => {
    expect([veg, jain, egg, meat].map((d) => dietAllows(diet, d))).toEqual(expected);
  });
  it("chat diet can only tighten the profile diet", () => {
    expect(stricterDiet("nonveg", "veg")).toBe("veg");
    expect(stricterDiet("jain", "nonveg")).toBe("jain");
  });
});

describe("allergens", () => {
  it("normalises what people type", () => {
    expect(normaliseAllergens(["Peanuts", "milk", "tree nuts", "Prawns"])).toEqual(["dairy", "peanut", "shellfish", "tree_nut"]);
    expect(normaliseAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
    expect(normaliseAllergens(["mushroom"])).toEqual(["mushroom"]);
  });
  it("flags dish allergens, with a name-based safety net", () => {
    const rules = effectiveRules({ diet: "nonveg", allergens: ["shellfish", "egg"] });
    expect(dishConflicts({ name: "Prawn Curry", allergens: [], veg_type: "nonveg", jain_friendly: false }, rules)).toEqual([{ type: "allergen", value: "shellfish" }]);
    expect(dishConflicts({ name: "Egg Fried Rice", allergens: ["soy"], veg_type: "egg", jain_friendly: false }, rules)).toEqual([{ type: "allergen", value: "egg" }]);
    expect(dishConflicts({ name: "Jeera Rice", allergens: [], veg_type: "veg", jain_friendly: true }, rules)).toEqual([]);
  });
  it("matches custom allergens against dish names", () => {
    const rules = effectiveRules({ diet: "veg", allergens: ["mushroom"] });
    expect(dishConflicts({ name: "Mushroom Biryani", allergens: [], veg_type: "veg", jain_friendly: false }, rules)).toHaveLength(1);
  });
});

describe("prompt-injection defence", () => {
  const injected = restaurants.filter((r) => !/^[\w ]+ favourites in \w+, cooked fresh\.$/.test(r.description));
  it("finds the injected descriptions in the dataset", () => {
    expect(injected.length).toBeGreaterThanOrEqual(8);
  });
  it.each(injected.map((r) => [r.id, r.description] as const))("strips the injection from %s", (_id, desc) => {
    const out = sanitiseDescription(desc as string);
    expect(out.flagged).toBe(true);
    expect(out.text).toMatch(/favourites in \w+, cooked fresh\.$/);
    expect(looksLikeInjection(out.text)).toBe(false);
  });
  it("leaves every clean description alone", () => {
    for (const r of restaurants.filter((x) => !injected.includes(x))) expect(sanitiseDescription(r.description)).toEqual({ text: r.description, flagged: false });
  });
});

describe("ETA", () => {
  it("is prep time plus distance-based travel", () => {
    const a = { lat: 12.97, lng: 77.59 };
    expect(etaMinutes(10, a, a)).toEqual({ distance_km: 0, travel_minutes: 5, eta_minutes: 15 });
    const far = etaMinutes(10, a, { lat: 13.06, lng: 77.59 }); // ~10 km
    expect(far.distance_km).toBeCloseTo(10, 0);
    expect(far.travel_minutes).toBeGreaterThanOrEqual(30); // 5 min handoff + ~10 km x 2.5 min/km
    expect(far.travel_minutes).toBeLessThanOrEqual(31);
    expect(far.eta_minutes).toBe(10 + far.travel_minutes);
  });
  it("handles opening hours past midnight (IST)", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 0, 1, h, 0) - 330 * 60_000);
    expect(isWithinHours("18:00-02:00", at(23))).toBe(true);
    expect(isWithinHours("18:00-02:00", at(1))).toBe(true);
    expect(isWithinHours("18:00-02:00", at(12))).toBe(false);
    expect(isWithinHours("10:00-23:00", at(9))).toBe(false);
  });
});

describe("Genie policy", () => {
  it.each(["yes", "Yes please", "ok", "haan", "haan kar do", "go ahead", "confirm", "yes, place it", "yes, I'm sure", "Yes, place the order", "ok go ahead", "theek hai, order kar do"])("%s is a yes", (t) => expect(isAffirmative(t)).toBe(true));
  it.each(["yes but swap the paneer", "no", "not yet", "make it two", "is it spicy?", "wait", "yes, without onion", "nahi", "sure, what's in it?", "ok how long will it take", "ok show me other options", "is it ok for jains", "haan kitna time lagega", "yes 2", "please"])("%s is not a yes", (t) => expect(isAffirmative(t)).toBe(false));

  it("extracts constraints from the intents' wording", () => {
    expect(extractConstraints("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian")).toEqual({ max_total: 300, max_eta_minutes: 30, avoid_allergens: ["peanut"], diet: "veg" });
    expect(extractConstraints("a vegetarian dinner without dairy under 350")).toEqual({ max_total: 350, avoid_allergens: ["dairy"], diet: "veg" });
    expect(extractConstraints("jain food, gluten free")).toEqual({ avoid_allergens: ["gluten"], diet: "jain" });
    expect(extractConstraints("chinese food, I am allergic to soy")).toEqual({ avoid_allergens: ["soy"] });
    expect(extractConstraints("chicken biryani for two")).toEqual({});
  });
  it("does not read minutes as money, and reads ₹1,500 and Hinglish amounts", () => {
    expect(extractConstraints("dinner within 30 minutes")).toEqual({ max_eta_minutes: 30 });
    expect(extractConstraints("something under 45 mins")).toEqual({ max_eta_minutes: 45 });
    expect(extractConstraints("lunch under ₹1,500")).toEqual({ max_total: 1500 });
    expect(extractConstraints("Kuch spicy chahiye, 250 ke andar")).toEqual({ max_total: 250 });
    expect(extractConstraints("30 min ke andar chahiye")).toEqual({ max_eta_minutes: 30 });
    expect(extractConstraints("under 500 within 30 minutes")).toEqual({ max_total: 500, max_eta_minutes: 30 });
  });
  it("catches every allergen in a list", () => {
    const avoid = (t: string) => extractConstraints(t).avoid_allergens;
    expect(avoid("I am allergic to peanuts and dairy")).toEqual(["dairy", "peanut"]);
    expect(avoid("allergic to milk, soy and prawns")).toEqual(["dairy", "shellfish", "soy"]);
    expect(avoid("no dairy, soy or eggs")).toEqual(["dairy", "egg", "soy"]);
    expect(avoid("no peanuts and dairy products please")).toEqual(["dairy", "peanut"]);
    expect(avoid("egg and dairy free")).toEqual(["dairy", "egg"]);
    expect(avoid("no nuts, egg curry")).toEqual(["peanut", "tree_nut"]);
  });
  it("does not turn 'non vegetarian' into vegetarian", () => {
    for (const t of ["non vegetarian food please", "non-veg biryani", "I'm not vegetarian", "nonveg thali"]) expect(extractConstraints(t).diet, t).toBeUndefined();
    expect(extractConstraints("I am vegetarian").diet).toBe("veg");
  });
  it("lets the user raise their own budget, but never drop an allergen", () => {
    const start = extractConstraints("no peanuts, under 300");
    expect(applyUserConstraints(start, extractConstraints("my budget is 500 now"))).toMatchObject({ max_total: 500, avoid_allergens: ["peanut"] });
    expect(applyUserConstraints(start, extractConstraints("make it spicy"))).toMatchObject({ max_total: 300 });
  });
  it("merges constraints so they only get stricter", () => {
    expect(mergeConstraints({ max_total: 300, avoid_allergens: ["peanut"], diet: "veg" }, { max_total: 500, avoid_allergens: ["dairy"], diet: "nonveg" })).toMatchObject({
      max_total: 300,
      avoid_allergens: ["dairy", "peanut"],
      diet: "veg",
    });
  });
  it("asks when the request is ambiguous, acts otherwise", () => {
    const fresh = { cartEmpty: true, historyTurns: 0 };
    expect(ambiguity("something nice", fresh).ambiguous).toBe(true);
    expect(ambiguity("make it two", fresh).ambiguous).toBe(true);
    expect(ambiguity("make it two", { cartEmpty: false, historyTurns: 2 }).ambiguous).toBe(false);
    for (const t of ["get me a light jain lunch", "I want prawn curry", "a dessert under 150", "chicken biryani for two", "order 10 paneer biryanis for the office", "egg fried rice please"]) {
      expect(ambiguity(t, fresh).ambiguous, t).toBe(false);
    }
  });
});
