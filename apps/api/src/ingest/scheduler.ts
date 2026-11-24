import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.ts";
import type { Sql } from "../db.ts";
import { cpcb } from "./connectors/cpcb.ts";
import { firms } from "./connectors/firms.ts";
import { openaq } from "./connectors/openaq.ts";
import { osm } from "./connectors/osm.ts";
import { wriPower } from "./connectors/wri-power.ts";
import { invalidateMap } from "../lib/map-cache.ts";
import { persist } from "./persist.ts";
import { type Connector, type Http, makeHttp } from "./types.ts";

export const CONNECTORS: Connector[] = [cpcb, firms, openaq, osm, wriPower];

/** Run one connector, recording the outcome in connector_runs. Never throws. */
export async function runConnector(sql: Sql, cfg: Config, c: Connector, http: Http = makeHttp()) {
  const [run] = await sql<{ id: string }[]>`
    INSERT INTO connector_runs (connector) VALUES (${c.name}) RETURNING id`;
  try {
    const items = await c.fetch(cfg, http);
    const res = await persist(sql, c.name, items);
    await sql`UPDATE connector_runs SET finished_at = now(), ok = true,
      sites = ${res.sites}, readings = ${res.readings} WHERE id = ${run!.id}`;
    return { ok: true as const, ...res };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    await sql`UPDATE connector_runs SET finished_at = now(), ok = false, error = ${msg}
      WHERE id = ${run!.id}`;
    return { ok: false as const, error: msg };
  }
}

/**
 * Retention keeps the database small (and hosting cheap):
 *  - raw readings older than N days → rolled into readings_daily, then deleted
 *  - transient fire pixels older than M days → deleted (NASA keeps the full archive)
 *  - connector_runs older than 30 days → deleted
 */
export async function runRetention(sql: Sql, cfg: Config) {
  return sql.begin(async (tx) => {
    const cutoff = new Date(Date.now() - cfg.rawRetentionDays * 86_400_000);
    await tx`
      INSERT INTO readings_daily (site_id, day, parameter, avg, min, max, n, unit)
      SELECT site_id, (ts AT TIME ZONE 'Asia/Kolkata')::date, parameter,
             avg(value), min(value), max(value), count(*), max(unit)
      FROM readings WHERE ts < ${cutoff}
      GROUP BY 1, 2, 3
      ON CONFLICT (site_id, parameter, day) DO UPDATE SET
        avg = (readings_daily.avg * readings_daily.n + EXCLUDED.avg * EXCLUDED.n)
              / (readings_daily.n + EXCLUDED.n),
        min = LEAST(readings_daily.min, EXCLUDED.min),
        max = GREATEST(readings_daily.max, EXCLUDED.max),
        n = readings_daily.n + EXCLUDED.n`;
    const rolled = await tx`DELETE FROM readings WHERE ts < ${cutoff}`;
    const fireCutoff = new Date(Date.now() - cfg.fireRetentionDays * 86_400_000);
    const fires = await tx`DELETE FROM sites WHERE kind = 'fire' AND last_seen < ${fireCutoff}`;
    await tx`DELETE FROM connector_runs WHERE started_at < now() - interval '30 days'`;
    return { rolledReadings: rolled.count, deletedFires: fires.count };
  }).finally(invalidateMap);
}

/** Lightweight in-process scheduler — no Redis/queue needed for a single node. */
export function startScheduler(sql: Sql, cfg: Config, log: FastifyBaseLogger) {
  const timers: NodeJS.Timeout[] = [];
  let stopped = false;
  const running = new Set<string>();

  const loop = (name: string, intervalMs: number, job: () => Promise<unknown>) => {
    const tick = async () => {
      if (stopped) return;
      if (!running.has(name)) {
        running.add(name);
        try {
          log.info({ job: name, result: await job() }, "job finished");
        } catch (e) {
          log.error({ job: name, err: e }, "job failed");
        } finally {
          running.delete(name);
        }
      }
      if (!stopped) timers.push(setTimeout(tick, intervalMs));
    };
    return tick;
  };

  for (const c of CONNECTORS) {
    if (!c.enabled(cfg)) {
      log.info({ connector: c.name }, "connector disabled (missing key)");
      continue;
    }
    const tick = loop(c.name, c.intervalMs, () => runConnector(sql, cfg, c));
    // Resume where we left off: only run now if the last successful run is stale.
    void sql<{ finished_at: Date }[]>`
      SELECT finished_at FROM connector_runs WHERE connector = ${c.name} AND ok
      ORDER BY finished_at DESC LIMIT 1`.then(([last]) => {
      const age = last ? Date.now() - last.finished_at.getTime() : Infinity;
      const delay = age >= c.intervalMs ? 5_000 + Math.random() * 10_000 : c.intervalMs - age;
      timers.push(setTimeout(tick, delay));
    });
  }
  timers.push(setTimeout(loop("retention", 24 * 3600_000, () => runRetention(sql, cfg)), 60_000));

  return () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
  };
}
