import { PushBatch } from "@smokemap/shared";
import type { FastifyInstance } from "fastify";
import type { Sql } from "../db.ts";
import { persist } from "../ingest/persist.ts";
import { severityFromPollutant } from "../ingest/severity.ts";
import { verifyApiKey } from "../lib/auth.ts";

/**
 * Push ingestion for sources that can't be polled: factory stack sensors (CEMS/OCEMS),
 * smoke-detection cameras, partner low-cost sensor networks.
 *
 *   POST /api/v1/ingest   X-API-Key: smk_…   body: PushBatch (see packages/shared)
 *
 * Each key writes into its own namespace (source = "push:<keyId>"), so one partner can
 * never overwrite another's sites — or the government data.
 */
export async function ingestRoutes(app: FastifyInstance, opts: { sql: Sql }) {
  const { sql } = opts;
  app.post(
    "/api/v1/ingest",
    { bodyLimit: 1024 * 1024, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const key = await verifyApiKey(sql, req.headers["x-api-key"] as string | undefined);
      if (!key) return reply.code(401).send({ error: "invalid api key" });
      const batch = PushBatch.parse(req.body);
      const now = Date.now();
      const items = batch.sites.map((s) => {
        const readings = s.readings.filter((r) => r.ts.getTime() <= now + 5 * 60_000);
        const sev = readings
          .map((r) => severityFromPollutant(r.parameter, r.value))
          .filter((x): x is number => x != null);
        const latest = readings.reduce<Date | null>((m, r) => (!m || r.ts > m ? r.ts : m), null);
        return {
          externalId: s.externalId,
          kind: s.kind,
          lat: s.lat,
          lon: s.lon,
          name: s.name ?? null,
          attributes: { ...(s.attributes ?? {}), partner: key.name },
          severity: sev.length ? Math.max(...sev) : null,
          observedAt: latest,
          readings,
        };
      });
      const res = await persist(sql, `push:${key.id}`, items);
      return reply.code(202).send(res);
    },
  );
}
