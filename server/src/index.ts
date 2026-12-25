import { config } from "./config.js";
import { openDb } from "./db/index.js";
import { seedDemoUsers, seedIfEmpty } from "./db/seed.js";
import { loadCatalog } from "./domain/catalog.js";
import { startSimulator } from "./domain/orders.js";
import { createApp } from "./http/app.js";

const db = await openDb();
if (await seedIfEmpty(db)) console.log("[seed] loaded 120 restaurants and 3,000 dishes");
await seedDemoUsers(db);
await loadCatalog(db);
startSimulator(db);

const app = createApp({ db });
const server = app.listen(config.port, () => {
  console.log(`Twiggy listening on http://localhost:${config.port}  (db: ${db.kind}, llm: ${config.llm.provider}/${config.llm.model})`);
  console.log(`MCP endpoint: ${config.publicUrl || `http://localhost:${config.port}`}/mcp`);
});

const shutdown = () => {
  server.close();
  db.close().finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
