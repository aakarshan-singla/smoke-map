import { createReadStream } from "node:fs";
import {
  ExportQuery,
  MapQuery,
  SITE_KINDS,
  type SiteDetail,
  type SiteFeature,
  type SiteFeatureCollection,
  type SourceStatus,
} from "@smokemap/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { Sql } from "../db.ts";
import { CONNECTORS } from "../ingest/scheduler.ts";
import { mediaPath } from "../lib/images.ts";
import { getCached, setCached } from "../lib/map-cache.ts";

/** Sites that don't "expire" — inventories of emitters rather than live events. */
const STATIC_KINDS = ["power_plant", "brick_kiln", "industry", "landfill"];

interface SiteRow {
  id: string;
  kind: SiteFeature["properties"]["kind"];
  source: string;
  name: string | null;
  severity: number | null;
  last_seen: Date;
  state: string | null;
  city: string | null;
  lat: number;
  lon: number;
}

const ATTRIBUTION = [
  ...CONNECTORS.map((c) => c.attribution),
  "Citizen reports: SmokeMap India contributors (CC BY 4.0)",
];

async function querySites(sql: Sql, q: z.output<typeof MapQuery>) {
  const kinds = q.kinds?.length ? q.kinds : [...SITE_KINDS];
  const bbox = q.bbox
    ? sql`AND geom && ST_MakeEnvelope(${q.bbox[0]}, ${q.bbox[1]}, ${q.bbox[2]}, ${q.bbox[3]}, 4326)`
    : sql``;
  return sql<SiteRow[]>`
    SELECT id, kind, source, name, severity, last_seen, state, city, lat, lon
    FROM sites
    WHERE kind = ANY(${kinds}::text[])
      ${bbox}
      AND (kind = ANY(${STATIC_KINDS}::text[])
           OR last_seen > now() - make_interval(hours => ${q.sinceHours}))
    ORDER BY severity DESC NULLS LAST
    LIMIT ${q.limit}`;
}

function toFeature(r: SiteRow): SiteFeature {
  const id = Number(r.id);
  return {
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [r.lon, r.lat] },
    properties: {
      id,
      kind: r.kind,
      source: r.source.startsWith("push:") ? "partner" : r.source,
      name: r.name,
      severity: r.severity,
      lastSeen: r.last_seen.toISOString(),
      state: r.state,
      city: r.city,
    },
  };
}

/** Neutralise spreadsheet formula injection (=, +, -, @) — exports are opened in Excel. */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function publicRoutes(app: FastifyInstance, opts: { sql: Sql; cfg: Config }) {
  const { sql, cfg } = opts;

  app.get("/api/v1/health", async () => {
    await sql`SELECT 1`;
    return { ok: true };
  });

  app.get("/api/v1/map", async (req, reply) => {
    const q = MapQuery.parse(req.query);
    const key = JSON.stringify(q);
    // Read-heavy endpoint: in-process cache + public Cache-Control so a CDN (Cloudflare)
    // absorbs most traffic and the Mac rarely sees it.
    reply.header("cache-control", "public, max-age=60").type("application/geo+json");
    const hit = getCached(key);
    if (hit) return hit;
    const fc: SiteFeatureCollection = {
      type: "FeatureCollection",
      features: (await querySites(sql, q)).map(toFeature),
      attribution: ATTRIBUTION,
    };
    const body = JSON.stringify(fc);
    setCached(key, body);
    return body;
  });

  app.get("/api/v1/sites/:id", async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const [s] = await sql<(SiteRow & { attributes: Record<string, unknown>; first_seen: Date })[]>`
      SELECT id, kind, source, name, severity, last_seen, first_seen, state, city, lat, lon, attributes
      FROM sites WHERE id = ${id}`;
    if (!s) return reply.code(404).send({ error: "not found" });
    const readings = await sql<{ ts: Date; parameter: string; value: number; unit: string | null }[]>`
      SELECT ts, parameter, value, unit FROM readings
      WHERE site_id = ${id} AND ts > now() - interval '7 days'
      ORDER BY ts DESC LIMIT 1000`;
    const [report] = await sql<{ id: string }[]>`
      SELECT id FROM reports WHERE site_id = ${id} AND status = 'approved' LIMIT 1`;
    const f = toFeature(s);
    const detail: SiteDetail = {
      ...f.properties,
      lat: s.lat,
      lon: s.lon,
      firstSeen: s.first_seen.toISOString(),
      attributes: s.attributes,
      readings: readings.map((r) => ({ ...r, ts: r.ts.toISOString() })),
      imageUrl: report ? `/api/v1/reports/${report.id}/image` : null,
    };
    reply.header("cache-control", "public, max-age=60");
    return detail;
  });

  // Images of APPROVED reports only. Pending/rejected images are never public.
  app.get("/api/v1/reports/:id/image", async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const [r] = await sql<{ image_file: string }[]>`
      SELECT image_file FROM reports WHERE id = ${id} AND status = 'approved'`;
    const p = r && mediaPath(cfg.mediaDir, r.image_file);
    if (!p) return reply.code(404).send({ error: "not found" });
    return reply
      .type("image/jpeg")
      .header("cache-control", "public, max-age=86400, immutable")
      .send(createReadStream(p));
  });

  app.get("/api/v1/export", async (req, reply) => {
    const q = ExportQuery.parse(req.query);
    const rows = await querySites(sql, q);
    reply.header("x-data-attribution", ATTRIBUTION.join(" | "));
    if (q.format === "geojson") {
      reply
        .type("application/geo+json")
        .header("content-disposition", 'attachment; filename="smokemap-india.geojson"');
      return { type: "FeatureCollection", features: rows.map(toFeature), attribution: ATTRIBUTION };
    }
    const header = "id,kind,source,name,lat,lon,state,city,severity,last_seen";
    const lines = rows.map((r) =>
      [r.id, r.kind, r.source.startsWith("push:") ? "partner" : r.source, r.name, r.lat, r.lon,
        r.state, r.city, r.severity, r.last_seen.toISOString()].map(csvCell).join(","),
    );
    return reply
      .type("text/csv; charset=utf-8")
      .header("content-disposition", 'attachment; filename="smokemap-india.csv"')
      .send([header, ...lines].join("\n"));
  });

  app.get("/api/v1/sources", async () => {
    const runs = await sql<
      { connector: string; started_at: Date; finished_at: Date | null; ok: boolean;
        sites: number; readings: number; error: string | null }[]
    >`SELECT DISTINCT ON (connector) connector, started_at, finished_at, ok, sites, readings, error
      FROM connector_runs ORDER BY connector, started_at DESC`;
    const byName = new Map(runs.map((r) => [r.connector, r]));
    return CONNECTORS.map((c): SourceStatus => {
      const r = byName.get(c.name);
      return {
        name: c.name,
        attribution: c.attribution,
        enabled: c.enabled(cfg),
        intervalMinutes: c.intervalMs / 60_000,
        lastRun: r
          ? {
              startedAt: r.started_at.toISOString(),
              finishedAt: r.finished_at?.toISOString() ?? null,
              ok: r.ok,
              sites: r.sites,
              readings: r.readings,
              error: r.error,
            }
          : null,
      };
    });
  });

  app.get("/api/v1/stats", async (_req, reply) => {
    const rows = await sql<{ kind: string; n: string }[]>`
      SELECT kind, count(*) AS n FROM sites
      WHERE kind = ANY(${STATIC_KINDS}::text[]) OR last_seen > now() - interval '48 hours'
      GROUP BY kind`;
    reply.header("cache-control", "public, max-age=300");
    return Object.fromEntries(rows.map((r) => [r.kind, Number(r.n)]));
  });
}
