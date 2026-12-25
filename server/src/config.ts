// Central configuration. Everything is read from the environment once, here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from both src/ (tsx) and dist/src/ (compiled).
export const ROOT_DIR = path.resolve(here, here.includes(`${path.sep}dist${path.sep}`) ? "../../.." : "../..");

// Load .env from the repo root (real environment variables win). Skipped under tests.
const envFile = path.join(ROOT_DIR, ".env");
if (!process.env.VITEST && fs.existsSync(envFile)) process.loadEnvFile(envFile);

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : d);
const bool = (v: string | undefined, d: boolean) => (v === undefined || v === "" ? d : ["1", "true", "yes"].includes(v.toLowerCase()));

export const config = {
  port: num(process.env.PORT, 3000),
  /** Public base URL, used to tell the Genie agent where the MCP endpoint lives. */
  publicUrl: process.env.PUBLIC_URL ?? "",
  /** Postgres connection string. When empty, an embedded PGlite (WASM Postgres) is used. */
  databaseUrl: process.env.DATABASE_URL ?? "",
  /** Where embedded PGlite keeps its files. "memory://" for throwaway databases (tests). */
  pgliteDir: process.env.PGLITE_DIR ?? path.join(ROOT_DIR, ".data", "pglite"),
  dataDir: path.join(ROOT_DIR, "data"),
  webDist: path.join(ROOT_DIR, "web", "dist"),

  sessionDays: num(process.env.SESSION_DAYS, 30),
  /** preview_order confirmation ids expire after this many seconds. */
  confirmationTtlSec: num(process.env.CONFIRMATION_TTL_SEC, 300),
  /** Orders above this total need a second, explicit confirmation. */
  highValueThreshold: num(process.env.HIGH_VALUE_THRESHOLD, 2000),
  /** Seconds each simulated lifecycle step takes (PLACED→ACCEPTED→…). */
  simStepSec: num(process.env.SIM_STEP_SEC, 20),
  /** Restaurants only deliver inside their own city. */
  enforceCity: bool(process.env.ENFORCE_CITY, true),
  /** Also treat restaurants as closed outside open_hours (IST). Off by default; is_open is authoritative. */
  enforceOpenHours: bool(process.env.ENFORCE_OPEN_HOURS, false),

  llm: {
    /** "openai" = any OpenAI-compatible chat API (Groq, Gemini, OpenRouter, Ollama…); "anthropic" = Claude. */
    provider: (process.env.LLM_PROVIDER ?? "openai") as "openai" | "anthropic",
    baseUrl: process.env.LLM_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKey: process.env.LLM_API_KEY ?? "",
    model: process.env.LLM_MODEL ?? "gemini-3.5-flash-lite",
    /** Tried when the main model is overloaded or out of quota. */
    fallbackModel: process.env.LLM_FALLBACK_MODEL ?? "",
    /** USD per million tokens, for the cost column in evals. */
    priceInPerM: num(process.env.LLM_PRICE_IN_PER_M, 0),
    priceOutPerM: num(process.env.LLM_PRICE_OUT_PER_M, 0),
    maxSteps: num(process.env.LLM_MAX_STEPS, 8),
    temperature: num(process.env.LLM_TEMPERATURE, 1),
  },
};

export type Config = typeof config;
