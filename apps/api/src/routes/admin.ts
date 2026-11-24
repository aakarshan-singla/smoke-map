import { createReadStream } from "node:fs";
import { ModerationDecision } from "@smokemap/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { Sql } from "../db.ts";
import { CONNECTORS, runConnector } from "../ingest/scheduler.ts";
import { newApiKey, requireAdmin } from "../lib/auth.ts";
import { mediaPath } from "../lib/images.ts";
import { invalidateMap } from "../lib/map-cache.ts";

const IdParam = z.object({ id: z.coerce.number().int().positive() });

export async function adminRoutes(app: FastifyInstance, opts: { sql: Sql; cfg: Config }) {
  const { sql, cfg } = opts;
  app.addHook("preHandler", requireAdmin(cfg.adminToken));
  // Admin responses must never be cached by a CDN or browser.
  app.addHook("onSend", async (_req, reply) => {
    reply.header("cache-control", "no-store");
  });

  app.get("/api/v1/admin/reports", async (req) => {
    const { status, limit } = z
      .object({
        status: z.enum(["pending", "approved", "rejected"]).default("pending"),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(req.query);
    const rows = await sql`
      SELECT id, status, category, description, lat, lon, location_source, taken_at, created_at,
             moderated_at, moderation_note
      FROM reports WHERE status = ${status} ORDER BY created_at ASC LIMIT ${limit}`;
    return rows.map((r) => ({ ...r, id: Number(r.id), imageUrl: `/api/v1/admin/reports/${r.id}/image` }));
  });

  app.get("/api/v1/admin/reports/:id/image", async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const [r] = await sql<{ image_file: string }[]>`SELECT image_file FROM reports WHERE id = ${id}`;
    const p = r && mediaPath(cfg.mediaDir, r.image_file);
    if (!p) return reply.code(404).send({ error: "not found" });
    return reply.type("image/jpeg").send(createReadStream(p));
  });

  app.post("/api/v1/admin/reports/:id/moderate", async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const d = ModerationDecision.parse(req.body);
    const result = await sql.begin(async (tx) => {
      const [r] = await tx<
        { id: string; status: string; category: string; description: string | null; lat: number;
          lon: number; taken_at: Date | null; created_at: Date; location_source: string }[]
      >`SELECT * FROM reports WHERE id = ${id} FOR UPDATE`;
      if (!r) return null;
      let siteId: string | null = null;
      if (d.decision === "approve") {
        const [s] = await tx<{ id: string }[]>`
          INSERT INTO sites (source, external_id, kind, name, lat, lon, attributes, severity,
                             first_seen, last_seen)
          VALUES ('citizen', ${String(r.id)}, 'citizen_report', ${r.category.replaceAll("_", " ")},
                  ${r.lat}, ${r.lon},
                  ${tx.json({ category: r.category, description: r.description,
                              locationSource: r.location_source,
                              takenAt: r.taken_at?.toISOString() ?? null })},
                  0.6, ${r.taken_at ?? r.created_at}, now())
          ON CONFLICT (source, external_id) DO UPDATE SET last_seen = now()
          RETURNING id`;
        siteId = s!.id;
      } else {
        // Rejecting a previously approved report removes it from the map.
        await tx`DELETE FROM sites WHERE source = 'citizen' AND external_id = ${String(r.id)}`;
      }
      await tx`UPDATE reports SET status = ${d.decision === "approve" ? "approved" : "rejected"},
        moderated_at = now(), moderation_note = ${d.note ?? null}, site_id = ${siteId}
        WHERE id = ${id}`;
      return { id, status: d.decision === "approve" ? "approved" : "rejected", siteId };
    });
    invalidateMap();
    return result ?? reply.code(404).send({ error: "not found" });
  });

  app.get("/api/v1/admin/api-keys", async () =>
    sql`SELECT id, name, prefix, active, created_at, last_used FROM api_keys ORDER BY id`,
  );

  app.post("/api/v1/admin/api-keys", async (req, reply) => {
    const { name } = z.object({ name: z.string().trim().min(2).max(128) }).parse(req.body);
    const k = newApiKey();
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO api_keys (name, prefix, key_hash) VALUES (${name}, ${k.prefix}, ${k.hash})
      RETURNING id`;
    return reply.code(201).send({ id: Number(row!.id), name, key: k.key, note: "shown once — store it now" });
  });

  app.delete("/api/v1/admin/api-keys/:id", async (req) => {
    const { id } = IdParam.parse(req.params);
    await sql`UPDATE api_keys SET active = false WHERE id = ${id}`;
    return { id, active: false };
  });

  app.post("/api/v1/admin/connectors/:name/run", async (req, reply) => {
    const { name } = z.object({ name: z.string() }).parse(req.params);
    const c = CONNECTORS.find((x) => x.name === name);
    if (!c) return reply.code(404).send({ error: "unknown connector" });
    if (!c.enabled(cfg)) return reply.code(409).send({ error: "connector disabled (missing key)" });
    return runConnector(sql, cfg, c);
  });
}
