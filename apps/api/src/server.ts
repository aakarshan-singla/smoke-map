import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { connect, migrate } from "./db.ts";
import { startScheduler } from "./ingest/scheduler.ts";

const cfg = loadConfig();
if (cfg.adminToken === "change-me" || cfg.adminToken.length < 32) {
  console.error("Refusing to start: set SMOKEMAP_ADMIN_TOKEN to a random value (openssl rand -hex 32)");
  process.exit(1);
}

const sql = connect(cfg.databaseUrl);
const applied = await migrate(sql);
const app = await buildApp(cfg, sql);
if (applied.length) app.log.info({ applied }, "migrations applied");

const stopScheduler = cfg.schedulerEnabled ? startScheduler(sql, cfg, app.log) : () => {};

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  stopScheduler();
  await app.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: cfg.host, port: cfg.port });
