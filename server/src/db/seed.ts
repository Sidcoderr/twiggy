// Seeds restaurants and dishes from data/*.json. Ids are kept exactly (R001…, D0001…).
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { signup, updateProfile } from "../domain/users.js";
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

/** Ready-made accounts for reviewers ("test logins" in the README): one per diet, each with a different allergy. */
const DEMO_ACCOUNTS = [
  { name: "Demo", email: "demo@twiggy.app", password: "genie-demo-2026", profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "12 MG Road, Bengaluru", budget: 500 } },
  { name: "Jain demo", email: "jain@twiggy.app", password: "genie-demo-2026", profile: { diet: "jain", allergens: ["gluten"], city: "Bengaluru", address: "8 Church Street, Bengaluru", budget: 400 } },
  { name: "Non-veg demo", email: "nonveg@twiggy.app", password: "genie-demo-2026", profile: { diet: "nonveg", allergens: ["shellfish"], city: "Bengaluru", address: "21 Brigade Road, Bengaluru", budget: 800 } },
];

export const demoAccounts = () => (process.env.DEMO_USER === "false" ? [] : DEMO_ACCOUNTS);

/** Creates missing demo accounts, and on every boot puts back a profile that a visitor changed. */
export async function seedDemoUsers(db: Db) {
  for (const a of demoAccounts()) {
    const [existing] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [a.email]);
    if (existing) await updateProfile(db, existing.id, a.profile);
    else await signup(db, a);
  }
}
