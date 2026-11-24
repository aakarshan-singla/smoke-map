/**
 * OpenAQ v3 — aggregates government monitors *and* low-cost sensor networks
 * (PurpleAir, AirGradient, Clarity, …) across India. When the CPCB connector is on,
 * reference monitors are skipped here to avoid duplicating CPCB stations, so this
 * connector mainly adds the dense low-cost sensor layer.
 * Free key: https://explore.openaq.org/register  (60 req/min limit → throttled).
 */
import { severityFromPollutant } from "../severity.ts";
import type { Connector, Http, SiteIn } from "../types.ts";

const BASE = "https://api.openaq.org/v3";
const PARAM: Record<string, string> = { pm25: "pm25", pm10: "pm10", no2: "no2", so2: "so2", co: "co", o3: "o3" };

export interface OaqLocation {
  id: number;
  name: string | null;
  locality: string | null;
  isMonitor: boolean;
  coordinates: { latitude: number; longitude: number };
  provider?: { name?: string };
  sensors: { id: number; parameter: { name: string; units: string } }[];
  datetimeLast?: { utc?: string } | null;
}

export interface OaqLatest {
  sensorsId: number;
  value: number;
  datetime: { utc: string };
}

export function toSite(loc: OaqLocation, latest: OaqLatest[]): SiteIn {
  const sensors = new Map(loc.sensors.map((s) => [s.id, s.parameter]));
  const site: SiteIn = {
    externalId: String(loc.id),
    kind: "aqi_station",
    lat: loc.coordinates.latitude,
    lon: loc.coordinates.longitude,
    name: loc.name,
    city: loc.locality,
    attributes: { network: loc.provider?.name ?? "OpenAQ", lowCost: !loc.isMonitor },
    observedAt: loc.datetimeLast?.utc ? new Date(loc.datetimeLast.utc) : null,
    readings: [],
  };
  for (const l of latest) {
    const p = sensors.get(l.sensorsId);
    const param = p && PARAM[p.name];
    if (!param || !Number.isFinite(l.value)) continue;
    const ts = new Date(l.datetime.utc);
    site.readings!.push({ ts, parameter: param, value: l.value, unit: p.units });
    const sev = severityFromPollutant(param, l.value);
    if (sev != null) site.severity = Math.max(site.severity ?? 0, sev);
  }
  return site;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function listLocations(http: Http, key: string): Promise<OaqLocation[]> {
  const out: OaqLocation[] = [];
  for (let page = 1; page <= 20; page++) {
    const body = await http.json<{ results: OaqLocation[] }>(
      `${BASE}/locations?iso=IN&limit=1000&page=${page}`,
      { headers: { "X-API-Key": key } },
    );
    out.push(...body.results);
    if (body.results.length < 1000) break;
    await sleep(1100);
  }
  return out;
}

export const openaq: Connector = {
  name: "openaq",
  attribution: "OpenAQ (CC BY 4.0; underlying providers vary)",
  intervalMs: 3 * 60 * 60_000,
  enabled: (cfg) => Boolean(cfg.keys.openaq),
  async fetch(cfg, http) {
    const key = cfg.keys.openaq!;
    const fresh = Date.now() - 2 * 24 * 3600_000;
    const locations = (await listLocations(http, key)).filter(
      (l) =>
        l.datetimeLast?.utc &&
        Date.parse(l.datetimeLast.utc) > fresh &&
        !(cfg.keys.datagov && l.isMonitor),
    );
    const out: SiteIn[] = [];
    for (const loc of locations) {
      try {
        const body = await http.json<{ results: OaqLatest[] }>(`${BASE}/locations/${loc.id}/latest`, {
          headers: { "X-API-Key": key },
        });
        out.push(toSite(loc, body.results));
      } catch {
        out.push(toSite(loc, []));
      }
      await sleep(1100); // stay under 60 req/min
    }
    return out;
  },
};
