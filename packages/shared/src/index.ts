/**
 * Shared contract between the API and the web app.
 * Every request body / query string is validated with these schemas on the server,
 * and the web app uses the inferred types — one source of truth.
 */
import { z } from "zod";

/** west, south, east, north — fully contains India incl. A&N and Lakshadweep. */
export const INDIA_BBOX = [68.0, 6.0, 97.5, 37.5] as const;

export function inIndia(lat: number, lon: number): boolean {
  const [w, s, e, n] = INDIA_BBOX;
  return lat >= s && lat <= n && lon >= w && lon <= e;
}

export const SITE_KINDS = [
  "aqi_station", // ambient monitor (CPCB / SPCB / OpenAQ / low-cost)
  "fire", // satellite thermal anomaly (stubble, forest, waste burning)
  "power_plant", // thermal power plant
  "brick_kiln",
  "industry", // factory / refinery / cement / steel / chimney
  "landfill", // dumpsite, frequent open burning
  "citizen_report", // approved photo report
  "camera", // CCTV / smoke-detection camera event
  "stack_sensor", // industrial emission sensor (CEMS / OCEMS)
] as const;
export const SiteKind = z.enum(SITE_KINDS);
export type SiteKind = z.infer<typeof SiteKind>;

export const SITE_KIND_LABEL: Record<SiteKind, string> = {
  aqi_station: "Air-quality monitor",
  fire: "Active fire (satellite)",
  power_plant: "Thermal power plant",
  brick_kiln: "Brick kiln",
  industry: "Industry / chimney",
  landfill: "Landfill / dumpsite",
  citizen_report: "Citizen report",
  camera: "Camera detection",
  stack_sensor: "Stack emission sensor",
};

export const REPORT_CATEGORIES = [
  "garbage_burning",
  "crop_residue_burning",
  "industrial_smoke",
  "vehicle_smoke",
  "construction_dust",
  "brick_kiln",
  "other",
] as const;
export const ReportCategory = z.enum(REPORT_CATEGORIES);
export type ReportCategory = z.infer<typeof ReportCategory>;

const lat = z.coerce.number().min(-90).max(90);
const lon = z.coerce.number().min(-180).max(180);

const csvKinds = z
  .string()
  .transform((s) => s.split(",").filter(Boolean))
  .pipe(z.array(SiteKind));

export const MapQuery = z.object({
  /** "w,s,e,n" */
  bbox: z
    .string()
    .regex(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/)
    .transform((s) => s.split(",").map(Number) as [number, number, number, number])
    .optional(),
  kinds: csvKinds.optional(),
  /** Only sites seen within the last N hours (static sites are always included). */
  sinceHours: z.coerce.number().int().min(1).max(24 * 90).default(48),
  limit: z.coerce.number().int().min(1).max(50_000).default(20_000),
});
export type MapQuery = z.input<typeof MapQuery>;

export const ExportQuery = MapQuery.extend({
  format: z.enum(["geojson", "csv"]).default("geojson"),
});

/** Properties carried by every GeoJSON feature on the map. */
export interface SiteProps {
  id: number;
  kind: SiteKind;
  source: string;
  name: string | null;
  severity: number | null;
  lastSeen: string;
  state: string | null;
  city: string | null;
}

export interface SiteFeature {
  type: "Feature";
  id: number;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: SiteProps;
}

export interface SiteFeatureCollection {
  type: "FeatureCollection";
  features: SiteFeature[];
  attribution: string[];
}

export interface ReadingOut {
  ts: string;
  parameter: string;
  value: number;
  unit: string | null;
}

export interface SiteDetail extends SiteProps {
  lat: number;
  lon: number;
  attributes: Record<string, unknown>;
  firstSeen: string;
  readings: ReadingOut[];
  imageUrl?: string | null;
}

/** Multipart text fields for a citizen report (image is the file part). */
export const ReportFields = z.object({
  category: ReportCategory,
  description: z.string().trim().max(1000).optional(),
  /** Device/manual location — used only if the photo has no GPS EXIF. */
  lat: lat.optional(),
  lon: lon.optional(),
  locationSource: z.enum(["device", "manual"]).optional(),
});
export type ReportFields = z.infer<typeof ReportFields>;

export interface ReportCreated {
  id: number;
  status: "pending";
  lat: number;
  lon: number;
  locationSource: "exif" | "device" | "manual";
}

export const ModerationDecision = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().max(500).optional(),
});

/** Push ingestion for factory sensors, cameras and partner networks. */
export const PushReading = z.object({
  ts: z.coerce.date(),
  parameter: z
    .string()
    .regex(/^[a-z0-9_]{1,32}$/),
  value: z.number().finite(),
  unit: z.string().max(16).optional(),
});

export const PushSite = z.object({
  externalId: z.string().min(1).max(200),
  kind: z.enum(["stack_sensor", "camera", "aqi_station"]),
  name: z.string().max(300).optional(),
  lat,
  lon,
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .optional(),
  readings: z.array(PushReading).max(1000).default([]),
});

export const PushBatch = z.object({ sites: z.array(PushSite).min(1).max(500) });
export type PushBatch = z.infer<typeof PushBatch>;

export interface SourceStatus {
  name: string;
  attribution: string;
  enabled: boolean;
  intervalMinutes: number;
  lastRun: null | {
    startedAt: string;
    finishedAt: string | null;
    ok: boolean;
    sites: number;
    readings: number;
    error: string | null;
  };
}
