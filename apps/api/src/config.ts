import path from "node:path";
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const Env = z.object({
  SMOKEMAP_DATABASE_URL: z.string().url(),
  SMOKEMAP_HOST: z.string().default("127.0.0.1"),
  SMOKEMAP_PORT: z.coerce.number().int().default(8080),
  SMOKEMAP_MEDIA_DIR: z.string().default("./media"),
  /** Built web app to serve at "/" (optional — use Vite dev server otherwise). */
  SMOKEMAP_WEB_DIR: z.string().optional(),
  SMOKEMAP_CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  /** Long random secret for the moderation queue + key management. */
  SMOKEMAP_ADMIN_TOKEN: z.string().min(24, "SMOKEMAP_ADMIN_TOKEN must be >= 24 chars"),
  /**
   * Comma-separated IPs/CIDRs of reverse proxies (e.g. the cloudflared container) whose
   * X-Forwarded-For is trusted, so rate limits see the real client. Empty = trust none.
   */
  SMOKEMAP_TRUSTED_PROXIES: z
    .string()
    .default("")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  SMOKEMAP_SCHEDULER_ENABLED: bool.default(true),
  SMOKEMAP_MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(25).default(10),
  SMOKEMAP_REPORTS_PER_HOUR: z.coerce.number().int().min(1).default(10),
  /** Keep raw readings this many days before rolling them into daily aggregates. */
  SMOKEMAP_RAW_RETENTION_DAYS: z.coerce.number().int().min(7).default(90),
  /** Drop transient fire detections older than this many days (daily stats are kept). */
  SMOKEMAP_FIRE_RETENTION_DAYS: z.coerce.number().int().min(7).default(30),

  // Connector credentials — a connector is skipped when its key is missing.
  DATAGOV_API_KEY: z.string().optional(),
  OPENAQ_API_KEY: z.string().optional(),
  FIRMS_MAP_KEY: z.string().optional(),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const e = Env.parse(env);
  return {
    databaseUrl: e.SMOKEMAP_DATABASE_URL,
    host: e.SMOKEMAP_HOST,
    port: e.SMOKEMAP_PORT,
    mediaDir: path.resolve(e.SMOKEMAP_MEDIA_DIR),
    webDir: e.SMOKEMAP_WEB_DIR ? path.resolve(e.SMOKEMAP_WEB_DIR) : undefined,
    corsOrigins: e.SMOKEMAP_CORS_ORIGINS,
    adminToken: e.SMOKEMAP_ADMIN_TOKEN,
    trustedProxies: e.SMOKEMAP_TRUSTED_PROXIES,
    schedulerEnabled: e.SMOKEMAP_SCHEDULER_ENABLED,
    maxUploadBytes: e.SMOKEMAP_MAX_UPLOAD_MB * 1024 * 1024,
    reportsPerHour: e.SMOKEMAP_REPORTS_PER_HOUR,
    rawRetentionDays: e.SMOKEMAP_RAW_RETENTION_DAYS,
    fireRetentionDays: e.SMOKEMAP_FIRE_RETENTION_DAYS,
    keys: {
      datagov: e.DATAGOV_API_KEY || undefined,
      openaq: e.OPENAQ_API_KEY || undefined,
      firms: e.FIRMS_MAP_KEY || undefined,
    },
  };
}
