/**
 * Ops CLI:
 *   npm run cli -- migrate
 *   npm run cli -- run <connector>        # e.g. wri_gppd, osm_overpass, nasa_firms
 *   npm run cli -- retention
 *   npm run cli -- api-key <name>          # issue a push-ingest key (shown once)
 */
import { loadConfig } from "./config.ts";
import { connect, migrate } from "./db.ts";
import { CONNECTORS, runConnector, runRetention } from "./ingest/scheduler.ts";
import { newApiKey } from "./lib/auth.ts";

const [cmd, arg] = process.argv.slice(2);
const cfg = loadConfig();
const sql = connect(cfg.databaseUrl, 2);

try {
  switch (cmd) {
    case "migrate":
      console.log("applied:", await migrate(sql));
      break;
    case "run": {
      const c = CONNECTORS.find((x) => x.name === arg);
      if (!c) throw new Error(`unknown connector; one of: ${CONNECTORS.map((x) => x.name).join(", ")}`);
      if (!c.enabled(cfg)) throw new Error(`${c.name} disabled — set its API key in .env`);
      console.log(await runConnector(sql, cfg, c));
      break;
    }
    case "retention":
      console.log(await runRetention(sql, cfg));
      break;
    case "api-key": {
      if (!arg) throw new Error("usage: api-key <name>");
      const k = newApiKey();
      await sql`INSERT INTO api_keys (name, prefix, key_hash) VALUES (${arg}, ${k.prefix}, ${k.hash})`;
      console.log(`API key for "${arg}" (shown once):\n${k.key}`);
      break;
    }
    default:
      console.log("commands: migrate | run <connector> | retention | api-key <name>");
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
