// End-to-end against real Postgres+PostGIS: the flows that must never break.
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { type Config, loadConfig } from "../src/config.ts";
import { connect, migrate, type Sql } from "../src/db.ts";
import { persist } from "../src/ingest/persist.ts";
import { runRetention } from "../src/ingest/scheduler.ts";
import { invalidateMap } from "../src/lib/map-cache.ts";

const ADMIN = { authorization: "Bearer test-admin-token-0123456789abcdef" };
let sql: Sql;
let app: FastifyInstance;
let cfg: Config;

beforeAll(async () => {
  const mediaDir = await mkdtemp(path.join(tmpdir(), "smk-"));
  cfg = { ...loadConfig({ ...process.env, SMOKEMAP_MEDIA_DIR: mediaDir }), reportsPerHour: 1000 };
  sql = connect(cfg.databaseUrl, 4);
  // Drop only our tables: PostGIS itself is installed once by a superuser (least privilege).
  await sql`DROP TABLE IF EXISTS schema_migrations, readings_daily, readings, reports, api_keys,
    connector_runs, sites CASCADE`;
  await migrate(sql);
  app = await buildApp(cfg, sql, { logger: false });
});
afterAll(async () => {
  await app?.close();
  await sql?.end();
});
beforeEach(async () => {
  await sql`TRUNCATE sites, readings, readings_daily, reports, api_keys, connector_runs
    RESTART IDENTITY CASCADE`;
  invalidateMap(); // TRUNCATE bypasses the app, so clear its map cache too
});

/** A real JPEG; with `gps`, it carries phone-style GPS + device EXIF. */
function photo(gps?: [number, number], shade = 90) {
  const dms = (v: number) => `${Math.floor(v)}/1 ${Math.round((v % 1) * 60_000)}/1000 0/1`;
  const img = sharp({
    create: { width: 320, height: 240, channels: 3, background: { r: shade, g: 90, b: 90 } },
  }).jpeg();
  if (!gps) return img.toBuffer();
  return img
    .withExif({
      IFD0: { Model: "SecretSerial-123" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: dms(gps[0]), GPSLongitudeRef: "E", GPSLongitude: dms(gps[1]) },
    })
    .toBuffer();
}

function upload(fields: Record<string, string>, file: Buffer | string) {
  const b = "----smk";
  const head = Object.entries(fields)
    .map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    .join("");
  const payload = Buffer.concat([
    Buffer.from(`${head}--${b}\r\nContent-Disposition: form-data; name="image"; filename="p.jpg"\r\n` +
      "Content-Type: image/jpeg\r\n\r\n"),
    Buffer.from(file),
    Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  return app.inject({
    method: "POST", url: "/api/v1/reports", payload,
    headers: { "content-type": `multipart/form-data; boundary=${b}` },
  });
}

it("ingest is idempotent and India-only; map hides stale live events but keeps inventories", async () => {
  const old = new Date(Date.now() - 10 * 86_400_000);
  const fire = {
    externalId: "f1", kind: "fire" as const, lat: 30.7, lon: 75.8, observedAt: new Date(),
    readings: [{ ts: new Date(), parameter: "frp", value: 12 }],
  };
  await persist(sql, "t", [fire, { ...fire, externalId: "london", lat: 51.5, lon: -0.1 }]);
  await persist(sql, "t", [
    fire,
    { externalId: "stale", kind: "fire", lat: 30.8, lon: 75.9, observedAt: old },
    { externalId: "plant", kind: "power_plant", lat: 24.1, lon: 82.6, observedAt: old },
  ]);

  expect((await sql`SELECT count(*)::int AS n FROM readings`)[0]!.n).toBe(1);
  const features: { properties: { kind: string } }[] = (await app.inject("/api/v1/map")).json().features;
  expect(features.map((f) => f.properties.kind).sort()).toEqual(["fire", "power_plant"]);
  expect((await app.inject("/api/v1/map?kinds=spaceship")).statusCode).toBe(400);
});

it("report: GPS from photo, metadata stripped, invisible until an admin approves", async () => {
  const res = await upload({ category: "garbage_burning" }, await photo([28.6139, 77.209]));
  expect(res.statusCode).toBe(201);
  const { id, lat, locationSource } = res.json();
  expect(locationSource).toBe("exif");
  expect(lat).toBeCloseTo(28.6139, 3);

  const [file] = await readdir(cfg.mediaDir);
  const stored = await readFile(path.join(cfg.mediaDir, file!));
  expect((await sharp(stored).metadata()).exif).toBeUndefined();
  expect(stored.includes("SecretSerial")).toBe(false);

  expect((await app.inject("/api/v1/map")).json().features).toHaveLength(0);
  expect((await app.inject(`/api/v1/reports/${id}/image`)).statusCode).toBe(404);

  expect((await app.inject("/api/v1/admin/reports")).statusCode).toBe(401);
  await app.inject({
    method: "POST", url: `/api/v1/admin/reports/${id}/moderate`, headers: ADMIN,
    payload: { decision: "approve" },
  });
  const [f] = (await app.inject("/api/v1/map")).json().features;
  expect(f.properties.kind).toBe("citizen_report");
  const { imageUrl } = (await app.inject(`/api/v1/sites/${f.id}`)).json();
  expect((await app.inject(imageUrl)).statusCode).toBe(200);
});

it("report: rejects fake images, missing/foreign location and duplicates, leaving no files", async () => {
  const before = (await readdir(cfg.mediaDir)).length;
  const fake = await upload({ category: "other", lat: "22.5", lon: "88.3" }, "<svg onload=alert(1)>");
  expect(fake.statusCode).toBe(422);
  const img = await photo(undefined, 10);
  expect((await upload({ category: "other" }, img)).statusCode).toBe(422);
  expect((await upload({ category: "other", lat: "51.5", lon: "-0.1" }, img)).statusCode).toBe(422);
  expect(await readdir(cfg.mediaDir)).toHaveLength(before);

  const ok = { category: "other", lat: "22.57", lon: "88.36", locationSource: "device" };
  expect((await upload(ok, img)).json().locationSource).toBe("device");
  expect((await upload(ok, img)).statusCode).toBe(409);
});

it("push ingest: needs a valid, unrevoked key; data is namespaced per key", async () => {
  const batch = {
    sites: [{
      externalId: "stack-1", kind: "stack_sensor", lat: 21.2, lon: 81.6,
      readings: [{ ts: new Date().toISOString(), parameter: "pm25", value: 200 }],
    }],
  };
  const push = (key?: string) =>
    app.inject({ method: "POST", url: "/api/v1/ingest", payload: batch, headers: key ? { "x-api-key": key } : {} });

  expect((await push()).statusCode).toBe(401);
  const k = (await app.inject({
    method: "POST", url: "/api/v1/admin/api-keys", headers: ADMIN, payload: { name: "Plant CEMS" },
  })).json();
  expect((await push(k.key)).statusCode).toBe(202);
  expect((await sql`SELECT source FROM sites`)[0]!.source).toBe(`push:${k.id}`);
  expect((await sql`SELECT key_hash FROM api_keys`)[0]!.key_hash).not.toBe(k.key); // only the hash is stored

  await app.inject({ method: "DELETE", url: `/api/v1/admin/api-keys/${k.id}`, headers: ADMIN });
  expect((await push(k.key)).statusCode).toBe(401);
});

it("retention rolls old raw readings into daily aggregates", async () => {
  const old = new Date(Date.now() - 200 * 86_400_000);
  await persist(sql, "t", [{
    externalId: "st", kind: "aqi_station", lat: 28.6, lon: 77.3,
    readings: [
      { ts: old, parameter: "pm25", value: 100 },
      { ts: new Date(old.getTime() + 3_600_000), parameter: "pm25", value: 200 },
      { ts: new Date(), parameter: "pm25", value: 50 },
    ],
  }]);
  expect((await runRetention(sql, cfg)).rolledReadings).toBe(2);
  expect((await sql`SELECT avg, min, max, n FROM readings_daily`)[0])
    .toMatchObject({ avg: 150, min: 100, max: 200, n: 2 });
});
