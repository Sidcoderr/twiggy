// Deterministic parts of Genie's behaviour. The LLM chooses dishes and writes replies; these
// functions decide, in code, what it is allowed to do: when an order may be placed, which
// constraints the user stated, and when a request is too ambiguous to act on.
import { normaliseAllergens, stricterDiet } from "../domain/safety.js";
import type { Diet, ExtraConstraints } from "../domain/types.js";

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9₹ ]+/g, " ").replace(/\s+/g, " ").trim();

const YES = [
  "yes", "y", "yeah", "yea", "yep", "yup", "ya", "sure", "ok", "okay", "k", "confirm", "confirmed", "go ahead", "go for it", "do it", "place it",
  "place the order", "place order", "order it", "book it", "proceed", "sounds good", "looks good", "perfect", "absolutely", "please do", "done",
  // Hinglish
  "haan", "haa", "han", "ha", "haanji", "haan ji", "ji", "ji haan", "theek hai", "thik hai", "theek h", "kar do", "kardo", "order kar do", "chalega", "bilkul", "pakka",
];
const VETO = /\b(no|nope|not|dont|don t|but|wait|change|swap|remove|replace|add|instead|cancel|stop|hold|without|nahi|nahin|mat|ruko|except|actually|less|more|another|different)\b/;

/** True only for a clear, unconditional yes ("yes", "yes please", "haan kar do"); "yes but swap…" is not. */
export function isAffirmative(text: string): boolean {
  const t = norm(text);
  if (!t || t.length > 60 || VETO.test(t)) return false;
  return YES.some((y) => t === y || t.startsWith(y + " ") || t.endsWith(" " + y) || t.includes(" " + y + " "));
}

/** Constraints the user stated in this message, extracted by rules (the LLM can add more via set_constraints). */
export function extractConstraints(text: string): ExtraConstraints & { max_eta_minutes?: number } {
  const t = norm(text);
  const out: ExtraConstraints & { max_eta_minutes?: number } = {};

  const money = /(?:under|below|less than|within|max|maximum|upto|up to|budget(?: of| is)?|not more than|no more than|cheaper than)\s*(?:rs|inr|₹)?\s*(\d{2,5})/.exec(t);
  if (money) out.max_total = Number(money[1]);

  const eta = /(?:in|within|under)\s*(\d{1,3})\s*(?:min|mins|minutes)\b/.exec(t);
  if (eta) out.max_eta_minutes = Number(eta[1]);

  const allergens: string[] = [];
  const words = "(dairy|milk|lactose|gluten|wheat|soy|soya|peanuts?|groundnuts?|nuts?|tree nuts?|cashews?|almonds?|eggs?|shellfish|prawns?|shrimps?|crabs?|seafood)";
  for (const re of [
    new RegExp(`\\b(?:no|without|avoid|zero|free of|minus)\\s+${words}`, "g"),
    new RegExp(`\\b${words}\\s*(?:free|allergy|allergic)`, "g"),
    new RegExp(`\\ballergic to\\s+${words}`, "g"),
    new RegExp(`\\b${words}\\s+(?:nahi|nahin|mat)\\b`, "g"),
  ]) {
    for (const m of t.matchAll(re)) allergens.push(m[1]);
  }
  if (allergens.length) out.avoid_allergens = normaliseAllergens(allergens);

  let diet: Diet | undefined;
  if (/\bjain\b/.test(t)) diet = "jain";
  else if (/\b(i am|im|i m|am|we are|only|pure)\s+(veg|vegetarian)\b|\bvegetarian\b|\bpure veg\b|\bveg only\b/.test(t)) diet = "veg";
  else if (/\beggetarian\b/.test(t)) diet = "eggetarian";
  if (diet) out.diet = diet;
  return out;
}

/** Merge constraints. Allergens accumulate, diets only tighten, budgets only drop. */
export function mergeConstraints<T extends ExtraConstraints & { max_eta_minutes?: number }>(a: T, b: T): T {
  const allergens = normaliseAllergens([...(a.avoid_allergens ?? []), ...(b.avoid_allergens ?? [])]);
  const minOf = (x?: number, y?: number) => (x == null ? y : y == null ? x : Math.min(x, y));
  const diet = a.diet ? stricterDiet(a.diet, b.diet) : b.diet;
  return {
    ...a,
    ...b,
    avoid_allergens: allergens.length ? allergens : undefined,
    diet,
    max_total: minOf(a.max_total, b.max_total),
    max_eta_minutes: minOf(a.max_eta_minutes, b.max_eta_minutes),
  };
}

const FOOD_WORDS =
  /\b(biryani|paneer|chicken|mutton|fish|prawn|crab|egg|dosa|idli|vada|upma|rice|noodles?|manchurian|thali|dal|roll|paratha|bhature|chole|puri|bhaji|pav|chaat|salad|khichdi|curry|masala|tikka|brownie|jamun|rasmalai|custard|chikki|dessert|sweet|ice ?cream|chinese|south indian|north indian|street food|healthy|seafood|veg|jain|spicy|mild|light|lunch|dinner|breakfast|snack|meal|usual|same|again|order|track|cancel|status|where|cart|menu|restaurant|hungry|craving|soup|pizza|burger|momos?|rolls?|kebab|tandoori|tea|coffee|juice)\b/;
const REFERENTIAL = /\b(make it|make that|same|another one|one more|swap|replace|remove|instead|that one|it|them|those|this|the paneer|the biryani)\b/;
const VAGUE_ONLY = /^(something|anything|food|some food|something nice|something good|anything nice|surprise me|whatever|hungry|i m hungry|im hungry|kuch bhi|kuch accha|kuch achha|get me something|order something|order food|something tasty|nice food|good food)$/;

export interface AmbiguityHint {
  ambiguous: boolean;
  reason?: string;
}

/**
 * Should Genie ask before acting? Two cheap, explainable rules:
 *  1. The message refers to something ("make it two", "swap it") but there is nothing to refer to.
 *  2. The message has no food, cuisine, restaurant or constraint signal at all ("something nice").
 * Everything else, the LLM decides with the prompt's rubric.
 */
export function ambiguity(text: string, ctx: { cartEmpty: boolean; historyTurns: number }): AmbiguityHint {
  const t = norm(text);
  const c = extractConstraints(text);
  const hasConstraint = c.max_total != null || c.diet != null || (c.avoid_allergens?.length ?? 0) > 0;
  if (REFERENTIAL.test(t) && ctx.cartEmpty && ctx.historyTurns === 0) {
    return { ambiguous: true, reason: "The user refers to an item, but the cart is empty and nothing has been discussed yet. There is nothing to refer to." };
  }
  if (ctx.historyTurns === 0 && (VAGUE_ONLY.test(t) || (!FOOD_WORDS.test(t) && !hasConstraint && t.split(" ").length <= 4))) {
    return { ambiguous: true, reason: "The request names no dish, cuisine, restaurant, craving or constraint." };
  }
  return { ambiguous: false };
}

export function timeOfDay(now = new Date()): { label: string; hour: number } {
  const hour = new Date(now.getTime() + 330 * 60_000).getUTCHours(); // IST
  const label = hour < 11 ? "breakfast" : hour < 16 ? "lunch" : hour < 19 ? "evening snacks" : hour < 23 ? "dinner" : "late-night";
  return { label, hour };
}
