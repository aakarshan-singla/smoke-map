import { inIndia, type ReportCreated, ReportFields } from "@smokemap/shared";
import { unlink } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.ts";
import type { Sql } from "../db.ts";
import { ImageRejected, processUpload } from "../lib/images.ts";

/**
 * Citizen photo reports. Anonymous by design: no account, and the IP address is never
 * persisted (the rate limiter only holds it in memory for the rate-limit window).
 * Every report enters a moderation queue before it can appear on the public map.
 */
export async function reportRoutes(app: FastifyInstance, opts: { sql: Sql; cfg: Config }) {
  const { sql, cfg } = opts;

  app.post(
    "/api/v1/reports",
    { config: { rateLimit: { max: cfg.reportsPerHour, timeWindow: "1 hour" } } },
    async (req, reply) => {
      if (!req.isMultipart()) return reply.code(415).send({ error: "multipart/form-data required" });

      const fields: Record<string, string> = {};
      let image: Buffer | null = null;
      for await (const part of req.parts({
        limits: { fileSize: cfg.maxUploadBytes, files: 1, fields: 10, fieldSize: 2000 },
      })) {
        if (part.type === "file") {
          if (part.fieldname !== "image") {
            part.file.resume();
            continue;
          }
          image = await part.toBuffer(); // throws RequestFileTooLargeError past the limit
        } else if (typeof part.value === "string") {
          fields[part.fieldname] = part.value;
        }
      }
      if (!image) return reply.code(400).send({ error: "image is required" });
      const f = ReportFields.parse(fields);

      let img;
      try {
        img = await processUpload(image, cfg.mediaDir);
      } catch (e) {
        if (e instanceof ImageRejected) return reply.code(422).send({ error: e.message });
        throw e;
      }

      // Location precedence: photo GPS (hardest to fake casually) > device > manual pin.
      let loc: { lat: number; lon: number; source: ReportCreated["locationSource"] } | null = null;
      if (img.gps && inIndia(img.gps.lat, img.gps.lon)) loc = { ...img.gps, source: "exif" };
      else if (f.lat != null && f.lon != null && inIndia(f.lat, f.lon)) {
        loc = { lat: f.lat, lon: f.lon, source: f.locationSource ?? "manual" };
      }
      const discard = () => unlink(path.join(cfg.mediaDir, img.file)).catch(() => {});
      if (!loc) {
        await discard();
        return reply.code(422).send({
          error: "location required: photo has no GPS tag — share device location or drop a pin in India",
        });
      }

      const [row] = await sql<{ id: string }[]>`
        INSERT INTO reports (category, description, lat, lon, location_source, taken_at,
                             image_file, image_sha256)
        VALUES (${f.category}, ${f.description ?? null}, ${loc.lat}, ${loc.lon}, ${loc.source},
                ${img.takenAt}, ${img.file}, ${img.sha256})
        ON CONFLICT (image_sha256) DO NOTHING
        RETURNING id`;
      if (!row) {
        await discard();
        return reply.code(409).send({ error: "this photo was already submitted" });
      }

      const body: ReportCreated = {
        id: Number(row.id),
        status: "pending",
        lat: loc.lat,
        lon: loc.lon,
        locationSource: loc.source,
      };
      return reply.code(201).send(body);
    },
  );
}
