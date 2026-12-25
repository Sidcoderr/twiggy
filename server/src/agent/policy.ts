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
/** Words that may surround a yes without changing its meaning. */
const FILLER = ["please", "pls", "thanks", "thank you", "it", "the order", "this", "that", "now", "im", "i am", "genie", "bhai", "yaar", "thing", "and", "all good"];
const byLength = (a: string, b: string) => b.length - a.length;
const YES_RE = new RegExp(`\\b(?:${[...YES].sort(byLength).join("|")})\\b`, "g");
const FILLER_RE = new RegExp(`\\b(?:${[...FILLER].sort(byLength).join("|")})\\b`, "g");

/**
 * True only for a clear, unconditional yes ("yes", "yes please", "haan kar do").
 * An allow-list, not a block-list: after removing yes-phrases and polite filler, nothing may be left.
 * So "sure, what's in it?", "ok show me others" and "yes but swap…" are never treated as consent.
 */
export function isAffirmative(text: string): boolean {
  if (text.includes("?")) return false;
  const t = norm(text);
  const rest = t.replace(YES_RE, " ");
  if (rest === t) return false; // no yes-phrase at all
  return rest.replace(FILLER_RE, " ").trim() === "";
}

const ALLERGEN_WORD = "(?:dairy|milk|lactose|gluten|wheat|soy|soya|peanuts?|groundnuts?|tree nuts?|nuts?|cashews?|almonds?|eggs?|shellfish|prawns?|shrimps?|crabs?|seafood)";
const AND = "(?:\\s*,\\s*(?:and |or )?|\\s+(?:and|or|nor|aur|ya)\\s+)(?:no |any )?";
const ALLERGEN_LIST = `(${ALLERGEN_WORD}(?:${AND}${ALLERGEN_WORD}\\b)*)`;
// After "no …" a listed word must end the phrase, so "no nuts, egg curry" still allows the egg curry.
const PHRASE_END = "(?=\\s*(?:$|[,|]|(?:and|or|nor|aur|ya|please|products?|items?|stuff|in|for|under|i|im|we)\\b))";
const ALLERGEN_RULES = [
  new RegExp(`\\b(?:no|without|avoid|zero|free of|minus)\\s+(?:any )?(${ALLERGEN_WORD}\\b(?:${AND}${ALLERGEN_WORD}\\b${PHRASE_END})*)`, "g"),
  new RegExp(`\\b(?:allergic to|allergy to|allergies to|allergies)\\s+(?:both |all |any )?${ALLERGEN_LIST}`, "g"),
  new RegExp(`\\b${ALLERGEN_LIST}\\s*(?:free|allerg(?:y|ic|ies))\\b`, "g"),
  new RegExp(`\\b${ALLERGEN_LIST}\\s+(?:nahi|nahin|mat)\\b`, "g"),
];
const NOT_MONEY = "(?!\\d)(?!\\s*(?:m|min|mins|minutes?|hrs?|hours?|km|kms|people|persons?|log)\\b)";
const MONEY_BEFORE = new RegExp(`(?:under|below|less than|within|max|maximum|upto|up to|budget(?: of| is| to)?|not more than|no more than|cheaper than)\\s*(?:rs|inr|rupees|₹)?\\s*(\\d{2,5})${NOT_MONEY}`);
const MONEY_HINGLISH = /(\d{2,5})\s*(?:rs|rupees|rupaye|rupay)?\s*(?:ke andar|se kam|tak)\b/;
const ETA_BEFORE = /(?:in|within|under|less than|max)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b/;
const ETA_HINGLISH = /(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:ke andar|me|mein|se kam|tak)\b/;
const NOT_THAT_DIET = /\b(?:non|not|no|isnt|arent|never)\s+(?:a |pure |only |just )?(?:veg|vegetarian|eggetarian|jain)\b/g;

/** Constraints the user stated in this message, extracted by rules (the LLM can add more via set_constraints). */
export function extractConstraints(text: string): ExtraConstraints & { max_eta_minutes?: number } {
  const plain = text.replace(/(\d),(?=\d)/g, "$1"); // "1,500" → "1500"
  const t = norm(plain);
  const out: ExtraConstraints & { max_eta_minutes?: number } = {};

  const money = MONEY_BEFORE.exec(t) ?? MONEY_HINGLISH.exec(t);
  if (money) out.max_total = Number(money[1]);
  const eta = ETA_BEFORE.exec(t) ?? ETA_HINGLISH.exec(t);
  if (eta) out.max_eta_minutes = Number(eta[1]);

  // Lists need their commas, and "|" marks a sentence end that a list may not cross.
  const listed = plain.toLowerCase().replace(/[’']/g, "").replace(/&/g, " and ").replace(/[.;!?\n]+/g, " | ").replace(/[^a-z0-9,| ]+/g, " ").replace(/\s+/g, " ").trim();
  const allergens = ALLERGEN_RULES.flatMap((re) => [...listed.matchAll(re)]).flatMap((m) => m[1].match(new RegExp(ALLERGEN_WORD, "g")) ?? []);
  if (allergens.length) out.avoid_allergens = normaliseAllergens(allergens);

  const d = t.replace(NOT_THAT_DIET, " "); // "non vegetarian" is not a request for vegetarian food
  let diet: Diet | undefined;
  if (/\bjain\b/.test(d)) diet = "jain";
  else if (/\b(i am|im|i m|am|we are|only|pure)\s+(veg|vegetarian)\b|\bvegetarian\b|\bpure veg\b|\bveg only\b/.test(d)) diet = "veg";
  else if (/\beggetarian\b/.test(d)) diet = "eggetarian";
  if (diet) out.diet = diet;
  return out;
}

/**
 * Apply what the user just typed. Allergens and diet only ever tighten, but a new budget or time
 * limit in the user's own words replaces the old one ("my budget is 500 now"). The model cannot do
 * this: its set_constraints tool goes through mergeConstraints, which only tightens.
 */
export function applyUserConstraints<T extends ExtraConstraints & { max_eta_minutes?: number }>(prev: T, stated: T): T {
  const next = mergeConstraints(prev, stated);
  if (stated.max_total != null) next.max_total = stated.max_total;
  if (stated.max_eta_minutes != null) next.max_eta_minutes = stated.max_eta_minutes;
  return next;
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
