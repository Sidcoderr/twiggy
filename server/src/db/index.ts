// A very small database adapter: the same SQL runs on real Postgres (pg) and on PGlite
// (Postgres compiled to WASM), so local dev and tests need no database server.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  kind: "pg" | "pglite";
}

async function openPg(url: string): Promise<Db> {
  const { default: pg } = await import("pg");
  // Return NUMERIC as JS numbers and BIGINT counts as numbers too.
  pg.types.setTypeParser(1700, (v) => Number(v));
  pg.types.setTypeParser(20, (v) => Number(v));
  const pool = new pg.Pool({
    connectionString: url,
    ssl: /sslmode=require|neon\.tech|supabase/.test(url) ? { rejectUnauthorized: false } : undefined,
    max: 10,
  });
  // Serverless Postgres drops idle connections. Without a listener, that error would stop the process.
  pool.on("error", (e) => console.warn("[db] idle connection lost:", e.message));
  return {
    kind: "pg",
    async query(sql, params) {
      return (await pool.query(sql, params as any[])).rows;
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({ query: async (s, p) => (await client.query(s, p as any[])).rows });
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dir: string): Promise<Db> {
  const { PGlite, types } = await import("@electric-sql/pglite");
  if (!dir.startsWith("memory://")) fs.mkdirSync(dir, { recursive: true });
  const parsers = { [types.NUMERIC]: (v: string) => Number(v), [types.INT8]: (v: string) => Number(v) };
  const pg = new PGlite(dir, { parsers });
  await pg.waitReady;
  // PGlite is single-connection, so serialise transactions to keep them isolated.
  let chain: Promise<unknown> = Promise.resolve();
  return {
    kind: "pglite",
    async query(sql, params) {
      return (await pg.query(sql, params as any[])).rows as any[];
    },
    async exec(sql) {
      await pg.exec(sql);
    },
    tx(fn) {
      const run = chain.then(() =>
        pg.transaction(async (t) => fn({ query: async (s, p) => (await t.query(s, p as any[])).rows as any[] })),
      );
      chain = run.catch(() => {});
      return run;
    },
    close: () => pg.close(),
  };
}

export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<Db> {
  const url = opts.url ?? config.databaseUrl;
  const db = url ? await openPg(url) : await openPglite(opts.dir ?? config.pgliteDir);
  await migrate(db);
  return db;
}

const here = path.dirname(fileURLToPath(import.meta.url));
function schemaSql() {
  // schema.sql sits next to this file in src/; when compiled, look back in src/.
  for (const p of [path.join(here, "schema.sql"), path.join(here, "../../../src/db/schema.sql")]) {
    if (fs.existsSync(p)) return fs.readFileSync(p, "utf8");
  }
  throw new Error("schema.sql not found");
}

export async function migrate(db: Db) {
  await db.exec(schemaSql());
}
