import { existsSync } from "node:fs";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import type { Config } from "./config.ts";
import type { Sql } from "./db.ts";
import { adminRoutes } from "./routes/admin.ts";
import { ingestRoutes } from "./routes/ingest.ts";
import { publicRoutes } from "./routes/public.ts";
import { reportRoutes } from "./routes/reports.ts";

/** Basemap host (OpenFreeMap: free, no key, no usage caps). */
export const TILE_HOST = "https://tiles.openfreemap.org";

export async function buildApp(cfg: Config, sql: Sql, opts: FastifyServerOptions = {}) {
  const app = Fastify({
    // Only trust X-Forwarded-For from known proxies (cloudflared), so clients can't spoof
    // their IP to dodge rate limits.
    trustProxy: cfg.trustedProxies.length ? cfg.trustedProxies : false,
    bodyLimit: 256 * 1024,
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      // Privacy: don't log client IPs or auth headers.
      serializers: {
        req: (req) => ({ method: req.method, url: req.url.split("?")[0] }),
      },
      redact: ["req.headers.authorization", "req.headers['x-api-key']"],
    },
    ...opts,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // MapLibre sets inline styles
        imgSrc: ["'self'", "data:", "blob:", TILE_HOST],
        connectSrc: ["'self'", TILE_HOST],
        workerSrc: ["'self'", "blob:"],
        fontSrc: ["'self'", TILE_HOST],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    // Allow the map page to read device location for reports; nothing else.
    permittedCrossDomainPolicies: false,
  });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("permissions-policy", "geolocation=(self), camera=(self), microphone=()");
  });

  await app.register(cors, { origin: cfg.corsOrigins, methods: ["GET", "POST", "DELETE"] });
  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: "1 minute",
    // IPs live only in this in-memory LRU for the window; never persisted.
    cache: 20_000,
  });
  await app.register(multipart, { throwFileSizeLimit: true });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: "invalid request",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error({ err }, "unhandled error");
    // Never leak internals (SQL, stack traces) to clients.
    return reply.code(status).send({ error: status >= 500 ? "internal error" : (err as Error).message });
  });

  await app.register(publicRoutes, { sql, cfg });
  await app.register(reportRoutes, { sql, cfg });
  await app.register(ingestRoutes, { sql });
  await app.register(adminRoutes, { sql, cfg });

  if (cfg.webDir && existsSync(cfg.webDir)) {
    await app.register(fastifyStatic, { root: cfg.webDir, wildcard: false });
    // SPA fallback for client-side routes (e.g. /admin), never for /api.
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api/") || req.method !== "GET"
        ? reply.code(404).send({ error: "not found" })
        : reply.sendFile("index.html"),
    );
  }

  return app;
}
