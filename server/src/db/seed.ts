// Seeds restaurants and dishes from data/*.json. Ids are kept exactly (R001…, D0001…).
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import type { Db } from "./index.js";

export async function seedIfEmpty(db: Db, dataDir = config.dataDir) {
  const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM dishes`);
  if (n >= 3000) return false;
  const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"));
  const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"));
  await db.tx(async (q) => {
    // Batched multi-row inserts keep seeding fast on a remote database.
    for (let i = 0; i < restaurants.length; i += 60) {
      const chunk = restaurants.slice(i, i + 60);
      const vals: unknown[] = [];
      const rows = chunk.map((r: any, j: number) => {
        vals.push(r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band);
        return `(${Array.from({ length: 11 }, (_, k) => `$${j * 11 + k + 1}`).join(",")})`;
      });
      await q.query(
        `INSERT INTO restaurants (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band) VALUES ${rows.join(",")}
         ON CONFLICT (id) DO NOTHING`,
        vals,
      );
    }
    for (let i = 0; i < dishes.length; i += 250) {
      const chunk = dishes.slice(i, i + 250);
      const vals: unknown[] = [];
      const rows = chunk.map((d: any, j: number) => {
        vals.push(d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating);
        return `(${Array.from({ length: 10 }, (_, k) => `$${j * 10 + k + 1}`).join(",")})`;
      });
      await q.query(
        `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating) VALUES ${rows.join(",")}
         ON CONFLICT (id) DO NOTHING`,
        vals,
      );
    }
  });
  return true;
}

/** A ready-made account for reviewers ("test logins" in the README). Disable with DEMO_USER=false. */
export async function seedDemoUser(db: Db) {
  if (process.env.DEMO_USER === "false") return;
  const email = process.env.DEMO_EMAIL ?? "demo@twiggy.app";
  const exists = await db.query(`SELECT 1 FROM users WHERE email = $1`, [email]);
  if (exists.length) return;
  const { signup } = await import("../domain/users.js");
  await signup(db, {
    email,
    password: process.env.DEMO_PASSWORD ?? "genie-demo-2026",
    name: "Demo",
    profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "12 MG Road, Bengaluru", budget: 500 },
  });
}
