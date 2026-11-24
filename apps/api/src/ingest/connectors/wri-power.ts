/**
 * WRI Global Power Plant Database — combustion power plants in India with capacity and
 * fuel. Static (v1.3, 2021) but the most complete open inventory. Licence: CC BY 4.0.
 * Only fossil/biomass/waste plants are kept (solar/wind/hydro/nuclear don't smoke).
 */
import { parseCsv } from "../../lib/csv.ts";
import type { Connector, SiteIn } from "../types.ts";

const URL_CSV =
  "https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv";

const COMBUSTION = new Set(["Coal", "Gas", "Oil", "Petcoke", "Biomass", "Waste", "Cogeneration"]);

export function parse(csvText: string): SiteIn[] {
  const out: SiteIn[] = [];
  for (const r of parseCsv(csvText)) {
    if (r.country !== "IND" || !COMBUSTION.has(r.primary_fuel ?? "")) continue;
    const lat = Number.parseFloat(r.latitude ?? "");
    const lon = Number.parseFloat(r.longitude ?? "");
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !r.gppd_idnr) continue;
    const capacity = Number.parseFloat(r.capacity_mw ?? "");
    out.push({
      externalId: r.gppd_idnr,
      kind: "power_plant",
      lat,
      lon,
      name: r.name ?? null,
      attributes: {
        fuel: r.primary_fuel,
        capacityMw: Number.isFinite(capacity) ? capacity : null,
        owner: r.owner || null,
        commissioned: r.commissioning_year || null,
      },
      // Static proxy for emission potential: big coal plants rank highest.
      severity: Number.isFinite(capacity)
        ? Math.min(1, capacity / (r.primary_fuel === "Coal" ? 3000 : 6000))
        : null,
    });
  }
  return out;
}

export const wriPower: Connector = {
  name: "wri_gppd",
  attribution: "WRI Global Power Plant Database (CC BY 4.0)",
  intervalMs: 7 * 24 * 60 * 60_000,
  enabled: () => true,
  async fetch(_cfg, http) {
    return parse(await http.text(URL_CSV, { timeoutMs: 180_000 }));
  },
};
