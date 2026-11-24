/**
 * NASA FIRMS active fires / thermal anomalies (VIIRS 375 m, MODIS 1 km).
 * Best near-real-time signal for crop-residue (stubble) burning, forest fires and
 * open waste burning. ~3 h latency. Free MAP_KEY: https://firms.modaps.eosdis.nasa.gov/api/map_key/
 */
import { INDIA_BBOX } from "@smokemap/shared";
import { parseCsv } from "../../lib/csv.ts";
import { severityFromFrp } from "../severity.ts";
import type { Connector, SiteIn } from "../types.ts";

const BASE = "https://firms.modaps.eosdis.nasa.gov/api/area/csv";
export const PRODUCTS = ["VIIRS_SNPP_NRT", "VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "MODIS_NRT"];

export function confidence(raw: string | undefined): number | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "l" || v === "low") return 0.3;
  if (v === "n" || v === "nominal") return 0.6;
  if (v === "h" || v === "high") return 0.9;
  const n = Number.parseFloat(v); // MODIS: 0–100
  return Number.isFinite(n) ? n / 100 : null;
}

export function parse(csvText: string, product: string): SiteIn[] {
  const out: SiteIn[] = [];
  for (const row of parseCsv(csvText)) {
    const lat = Number.parseFloat(row.latitude ?? "");
    const lon = Number.parseFloat(row.longitude ?? "");
    const t = (row.acq_time ?? "").padStart(4, "0");
    const ts = new Date(`${row.acq_date}T${t.slice(0, 2)}:${t.slice(2)}:00Z`);
    const frp = Number.parseFloat(row.frp ?? "0") || 0;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Number.isNaN(ts.getTime())) continue;
    const conf = confidence(row.confidence);
    if (conf != null && conf < 0.5) continue; // low-confidence pixels: sun glint, hot roofs
    const stamp = ts.toISOString().slice(0, 16);
    out.push({
      externalId: `${product}:${lat.toFixed(4)}:${lon.toFixed(4)}:${stamp}`,
      kind: "fire",
      lat,
      lon,
      name: "Satellite-detected fire",
      attributes: { product, satellite: row.satellite, confidence: conf, daynight: row.daynight },
      severity: severityFromFrp(frp),
      observedAt: ts,
      readings: [{ ts, parameter: "frp", value: frp, unit: "MW" }],
    });
  }
  return out;
}

export const firms: Connector = {
  name: "nasa_firms",
  attribution: "NASA FIRMS (LANCE) VIIRS/MODIS active fire data",
  intervalMs: 60 * 60_000,
  enabled: (cfg) => Boolean(cfg.keys.firms),
  async fetch(cfg, http) {
    const area = INDIA_BBOX.join(",");
    const out: SiteIn[] = [];
    const errors: string[] = [];
    for (const product of PRODUCTS) {
      try {
        const text = await http.text(`${BASE}/${cfg.keys.firms}/${product}/${area}/1`, {
          timeoutMs: 120_000,
        });
        if (/^invalid/i.test(text)) throw new Error("invalid MAP_KEY or product");
        out.push(...parse(text, product));
      } catch (e) {
        errors.push(`${product}: ${(e as Error).message}`);
      }
    }
    if (errors.length === PRODUCTS.length) throw new Error(errors.join("; "));
    return out;
  },
};
