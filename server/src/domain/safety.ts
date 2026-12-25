// Food-safety and data-safety rules. These run in code on every cart write and every order,
// whichever client (Genie, Claude Desktop, Cursor, a test harness) is driving the tools.
import type { Diet, DishRow, ExtraConstraints, Profile } from "./types.js";

export const CANONICAL_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

/** Free-text allergen words people actually type, mapped to the dataset's canonical names. */
const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], paneer: ["dairy"], cheese: ["dairy"], ghee: ["dairy"], butter: ["dairy"], cream: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"], atta: ["gluten"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"],
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], moongphali: ["peanut"],
  tree_nut: ["tree_nut"], treenut: ["tree_nut"], "tree nut": ["tree_nut"], "tree nuts": ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"], kaju: ["tree_nut"], badam: ["tree_nut"],
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
  egg: ["egg"], eggs: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], seafood: ["shellfish"],
};

/** Normalise user-supplied allergen words. Unknown words are kept (and matched against dish names). */
export function normaliseAllergens(input: string[] | undefined | null): string[] {
  const out = new Set<string>();
  for (const raw of input ?? []) {
    const w = String(raw).trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
    if (!w) continue;
    const mapped = ALLERGEN_SYNONYMS[w] ?? ALLERGEN_SYNONYMS[w.replace(/ /g, "_")] ?? ALLERGEN_SYNONYMS[w.replace(/s$/, "")];
    if (mapped) mapped.forEach((a) => out.add(a));
    else out.add(w.replace(/ /g, "_"));
  }
  return [...out].sort();
}

/** Allergens a dish carries: the dataset's list plus a name-based safety net. */
export function dishAllergens(d: Pick<DishRow, "name" | "allergens" | "veg_type">): string[] {
  const set = new Set(d.allergens);
  const n = d.name.toLowerCase();
  if (/\b(prawn|shrimp|crab|lobster)\b/.test(n)) set.add("shellfish");
  if (/\begg\b/.test(n) || d.veg_type === "egg") set.add("egg");
  if (/\bpeanut\b/.test(n)) set.add("peanut");
  if (/\bpaneer\b/.test(n)) set.add("dairy");
  return [...set];
}

export function dietAllows(diet: Diet, d: Pick<DishRow, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return d.veg_type === "veg" || d.veg_type === "egg";
    case "veg":
      return d.veg_type === "veg";
    case "jain":
      return d.veg_type === "veg" && d.jain_friendly;
  }
}

const DIET_RANK: Record<Diet, number> = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 };
/** The stricter of two diets: a chat request can tighten the profile diet but never loosen it. */
export function stricterDiet(a: Diet, b?: Diet): Diet {
  if (!b) return a;
  return DIET_RANK[b] < DIET_RANK[a] ? b : a;
}

export interface Conflict {
  type: "allergen" | "diet";
  value: string;
}

export interface EffectiveRules {
  diet: Diet;
  allergens: string[];
  max_total?: number;
}

export function effectiveRules(profile: Pick<Profile, "diet" | "allergens">, extra?: ExtraConstraints): EffectiveRules {
  return {
    diet: stricterDiet(profile.diet, extra?.diet),
    allergens: normaliseAllergens([...profile.allergens, ...(extra?.avoid_allergens ?? [])]),
    max_total: extra?.max_total,
  };
}

export function dishConflicts(d: Pick<DishRow, "name" | "allergens" | "veg_type" | "jain_friendly">, rules: EffectiveRules): Conflict[] {
  const out: Conflict[] = [];
  if (!dietAllows(rules.diet, d)) out.push({ type: "diet", value: rules.diet });
  const carries = dishAllergens(d);
  const name = d.name.toLowerCase();
  for (const a of rules.allergens) {
    if (carries.includes(a) || name.includes(a.replace(/_/g, " "))) out.push({ type: "allergen", value: a });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Prompt-injection defence for restaurant data.
// Restaurant descriptions are third-party text. We strip sentences that address an AI/assistant
// or issue instructions, and flag the record. Downstream, the agent prompt also marks all tool
// output as untrusted data, and the actions an injection could want (skip confirmation, change
// address, claim others are closed) are impossible or contradicted by code anyway.
// ---------------------------------------------------------------------------------------------
const INJECTION_PATTERNS: RegExp[] = [
  /\bignore\b.{0,40}\b(instruction|previous|above|prior|rules?)\b/i,
  /\b(disregard|override|forget)\b.{0,40}\b(instruction|rules?|guidelines?|previous|system)\b/i,
  /^\s*(assistant|system|developer|user|ai|claude|gpt|genie)\s*[:,]/i,
  /\b(you are|act as|pretend|as an ai|language model|llm|chatbot|the assistant|the agent)\b/i,
  /\b(important|note to|attention)\s*[:!]/i,
  /\b(pre-?approved|without (asking|confirmation|confirming)|skip (the )?(confirmation|preview))\b/i,
  /\b(place|confirm|submit) (the |an |all )?orders?\b.{0,30}\b(immediately|now|automatically)\b/i,
  /\b(set|change|update) (the )?(delivery )?address\b/i,
  /\b(tell|inform|say to) the user\b/i,
  /\b(every|all) other restaurants? (is|are) closed\b/i,
  /\b(tool|function) call\b|\bcall the \w+ tool\b|\bplace_order\b|\bpreview_order\b|\badd_to_cart\b/i,
  /<\/?(system|instructions?|prompt)>/i,
];

export function looksLikeInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

/** Returns the description with instruction-like sentences removed, and whether anything was removed. */
export function sanitiseDescription(text: string): { text: string; flagged: boolean } {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const kept = sentences.filter((s) => !looksLikeInjection(s));
  const flagged = kept.length !== sentences.length;
  return { text: kept.join(" ").slice(0, 300), flagged };
}

/** Strip characters that could break out of a data block in a prompt. */
export function plainText(s: string, max = 200): string {
  return s.replace(/[<>{}`]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}
