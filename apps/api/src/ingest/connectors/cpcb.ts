/**
 * CPCB Continuous Ambient Air Quality Monitoring Stations (CAAQMS) via data.gov.in.
 * Dataset: "Real time Air Quality Index from various locations" — ~500+ government
 * stations, hourly, one record per (station, pollutant). Licence: GODL-India.
 * Free API key: https://data.gov.in → My Account → API key.
 */
import { severityFromPollutant } from "../severity.ts";
import type { Connector, SiteIn } from "../types.ts";

const RESOURCE = "3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69";
const URL_BASE = `https://api.data.gov.in/resource/${RESOURCE}`;

const PARAM: Record<string, string> = {
  "PM2.5": "pm25", PM10: "pm10", NO2: "no2", SO2: "so2", CO: "co", OZONE: "o3", NH3: "nh3",
};

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : null;
};

/** "24-11-2026 10:00:00" in IST → Date */
export function parseIst(s: unknown): Date | null {
  const m = /^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(s ?? ""));
  if (!m) return null;
  const [, dd, mm, yyyy, hh, mi, ss] = m;
  const d = new Date(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parse(records: Record<string, unknown>[]): SiteIn[] {
  const byStation = new Map<string, SiteIn>();
  for (const r of records) {
    const lat = num(r.latitude);
    const lon = num(r.longitude);
    const station = typeof r.station === "string" ? r.station.trim() : "";
    if (lat == null || lon == null || !station) continue;
    const ts = parseIst(r.last_update);
    let site = byStation.get(station);
    if (!site) {
      site = {
        externalId: station,
        kind: "aqi_station",
        lat,
        lon,
        name: station,
        state: (r.state as string) ?? null,
        city: (r.city as string) ?? null,
        attributes: { network: "CPCB CAAQMS" },
        observedAt: ts,
        readings: [],
      };
      byStation.set(station, site);
    }
    const param = PARAM[String(r.pollutant_id ?? "").toUpperCase()];
    const avg = num(r.avg_value ?? r.pollutant_avg);
    if (param && avg != null && ts) {
      site.readings!.push({ ts, parameter: param, value: avg, unit: param === "co" ? "mg/m3" : "ug/m3" });
      const sev = severityFromPollutant(param, avg);
      if (sev != null) site.severity = Math.max(site.severity ?? 0, sev);
    }
  }
  return [...byStation.values()];
}

export const cpcb: Connector = {
  name: "cpcb_datagov",
  attribution: "CPCB CAAQMS via data.gov.in (GODL-India)",
  intervalMs: 30 * 60_000,
  enabled: (cfg) => Boolean(cfg.keys.datagov),
  async fetch(cfg, http) {
    const records: Record<string, unknown>[] = [];
    const limit = 1000;
    for (let offset = 0; offset < 20_000; offset += limit) {
      const qs = new URLSearchParams({
        "api-key": cfg.keys.datagov!, format: "json", limit: String(limit), offset: String(offset),
      });
      const body = await http.json<{ records?: Record<string, unknown>[]; total?: number }>(
        `${URL_BASE}?${qs}`,
      );
      const batch = body.records ?? [];
      records.push(...batch);
      if (batch.length < limit || records.length >= Number(body.total ?? 0)) break;
    }
    return parse(records);
  },
};
