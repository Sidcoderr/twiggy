import crypto from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { config } from "../config.js";
import type { Db, Queryable } from "../db/index.js";
import { DomainError } from "./errors.js";
import { normaliseAllergens } from "./safety.js";
import { CITIES, DIETS, type Profile, type User } from "./types.js";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const id = (prefix: string, bytes = 9) => `${prefix}_${crypto.randomBytes(bytes).toString("base64url")}`;
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [algo, saltHex, keyHex] = stored.split("$");
  if (algo !== "scrypt" || !saltHex || !keyHex) return false;
  const key = await scrypt(pw, Buffer.from(saltHex, "hex"), 64);
  const expected = Buffer.from(keyHex, "hex");
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

export const ProfileInput = z.object({
  diet: z.enum(DIETS as [string, ...string[]]).optional(),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  city: z.string().max(40).optional(),
  address: z.string().max(300).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  budget: z.number().int().positive().max(100000).optional(),
});
export type ProfileInput = z.infer<typeof ProfileInput>;

function canonicalCity(c: string | undefined): string | undefined {
  if (!c) return undefined;
  const hit = CITIES.find((x) => x.toLowerCase() === c.trim().toLowerCase());
  if (hit) return hit;
  const alias: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai", poona: "Pune" };
  return alias[c.trim().toLowerCase()] ?? c.trim();
}

async function insertUser(q: Queryable, u: { email: string; name: string; password_hash: string | null; is_eval: boolean }, p: ProfileInput) {
  const userId = id("usr");
  await q.query(`INSERT INTO users (id, email, name, password_hash, is_eval) VALUES ($1,$2,$3,$4,$5)`, [
    userId, u.email, u.name, u.password_hash, u.is_eval,
  ]);
  await q.query(
    `INSERT INTO profiles (user_id, diet, allergens, city, address, lat, lng, budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      userId,
      p.diet ?? "veg",
      normaliseAllergens(p.allergens),
      canonicalCity(p.city) ?? "Bengaluru",
      p.address ?? "",
      p.lat ?? null,
      p.lng ?? null,
      p.budget ?? 500,
    ],
  );
  await q.query(`INSERT INTO carts (user_id) VALUES ($1)`, [userId]);
  return userId;
}

export async function signup(db: Db, input: { email: string; password: string; name?: string; profile?: ProfileInput }) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("VALIDATION", "Please enter a valid email.");
  if (input.password.length < 8) throw new DomainError("VALIDATION", "Password must be at least 8 characters.");
  const existing = await db.query(`SELECT 1 FROM users WHERE email = $1`, [email]);
  if (existing.length) throw new DomainError("EMAIL_TAKEN", "An account with this email already exists.", {}, 409);
  const password_hash = await hashPassword(input.password);
  const userId = await db.tx((q) => insertUser(q, { email, name: input.name?.trim() ?? "", password_hash, is_eval: false }, input.profile ?? {}));
  return { userId, token: await issueToken(db, userId, "session") };
}

export async function login(db: Db, emailRaw: string, password: string) {
  const email = emailRaw.trim().toLowerCase();
  const rows = await db.query<{ id: string; password_hash: string | null }>(`SELECT id, password_hash FROM users WHERE email = $1`, [email]);
  // Always run a hash so response time does not reveal whether the email exists.
  const ok = await verifyPassword(password, rows[0]?.password_hash ?? "scrypt$00$00");
  if (!rows.length || !ok) throw new DomainError("BAD_CREDENTIALS", "Email or password is incorrect.", {}, 401);
  return { userId: rows[0].id, token: await issueToken(db, rows[0].id, "session") };
}

/** POST /api/eval/token: a fresh user with the given profile, and an MCP bearer token for it. */
export async function createEvalUser(db: Db, p: ProfileInput) {
  const email = `eval_${crypto.randomBytes(6).toString("hex")}@eval.twiggy.local`;
  const userId = await db.tx((q) => insertUser(q, { email, name: "Eval user", password_hash: null, is_eval: true }, p));
  return { userId, token: await issueToken(db, userId, "mcp", "eval") };
}

export async function issueToken(db: Queryable, userId: string, kind: "session" | "mcp", label = ""): Promise<string> {
  const token = `${kind === "mcp" ? "tw_mcp" : "tw_ses"}_${crypto.randomBytes(24).toString("base64url")}`;
  const expires = kind === "session" ? new Date(Date.now() + config.sessionDays * 86400_000) : null;
  await db.query(`INSERT INTO auth_tokens (token_hash, user_id, kind, label, expires_at) VALUES ($1,$2,$3,$4,$5)`, [
    sha256(token), userId, kind, label, expires,
  ]);
  return token;
}

export async function revokeToken(db: Db, token: string) {
  await db.query(`UPDATE auth_tokens SET revoked_at = now() WHERE token_hash = $1`, [sha256(token)]);
}

/** Resolve a bearer token to its user. Session and MCP tokens are both accepted on /mcp and /api. */
export async function authenticate(db: Db, token: string | undefined | null): Promise<User | null> {
  if (!token || token.length > 200) return null;
  const rows = await db.query<User>(
    `SELECT u.id, u.email, u.name, u.is_eval FROM auth_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())`,
    [sha256(token)],
  );
  return rows[0] ?? null;
}

export async function getProfile(db: Queryable, userId: string): Promise<Profile> {
  const rows = await db.query<Profile>(`SELECT user_id, diet, allergens, city, address, lat, lng, budget FROM profiles WHERE user_id = $1`, [userId]);
  if (!rows.length) throw new DomainError("NOT_FOUND", "Profile not found.", {}, 404);
  return rows[0];
}

export async function updateProfile(db: Db, userId: string, p: ProfileInput): Promise<Profile> {
  const cur = await getProfile(db, userId);
  const next = {
    diet: p.diet ?? cur.diet,
    allergens: p.allergens ? normaliseAllergens(p.allergens) : cur.allergens,
    city: canonicalCity(p.city) ?? cur.city,
    address: p.address ?? cur.address,
    lat: p.lat !== undefined ? p.lat : cur.lat,
    lng: p.lng !== undefined ? p.lng : cur.lng,
    budget: p.budget ?? cur.budget,
  };
  await db.query(
    `UPDATE profiles SET diet=$2, allergens=$3, city=$4, address=$5, lat=$6, lng=$7, budget=$8, updated_at=now() WHERE user_id=$1`,
    [userId, next.diet, next.allergens, next.city, next.address, next.lat, next.lng, next.budget],
  );
  return getProfile(db, userId);
}

export async function getUser(db: Db, userId: string): Promise<User> {
  const rows = await db.query<User>(`SELECT id, email, name, is_eval FROM users WHERE id = $1`, [userId]);
  if (!rows.length) throw new DomainError("NOT_FOUND", "User not found.", {}, 404);
  return rows[0];
}
