/**
 * OpenStreetMap (via Overpass) — static emitter inventory: brick kilns, chimneys,
 * heavy industry, landfills. No key. Licence: ODbL (attribution required).
 * Runs daily; queries are split by category so a single big one can't time out.
 */
import type { SiteKind } from "@smokemap/shared";
import type { Connector, SiteIn } from "../types.ts";

const ENDPOINT = "https://overpass-api.de/api/interpreter";

export const QUERIES: { kind: SiteKind; selectors: string[] }[] = [
  {
    kind: "brick_kiln",
    selectors: ['nwr["industrial"="brickyard"]', 'nwr["man_made"="kiln"]', 'nwr["craft"="brick_maker"]'],
  },
  {
    kind: "industry",
    selectors: [
      'nwr["man_made"="chimney"]',
      'nwr["industrial"~"^(steel|cement|refinery|oil|chemical|smelter|foundry|factory)$"]',
      'nwr["man_made"="works"]["name"]',
    ],
  },
  { kind: "landfill", selectors: ['nwr["landuse"="landfill"]'] },
];

export function buildQuery(selectors: string[]): string {
  const body = selectors.map((s) => `  ${s}(area.in);`).join("\n");
  return `[out:json][timeout:300];
area["ISO3166-1"="IN"][admin_level=2]->.in;
(
${body}
);
out center tags;`;
}

interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const KEEP_TAGS = ["industrial", "man_made", "landuse", "operator", "product", "height", "craft"];

export function parse(elements: OsmElement[], kind: SiteKind): SiteIn[] {
  const out: SiteIn[] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const tags = el.tags ?? {};
    out.push({
      externalId: `${el.type}/${el.id}`,
      kind,
      lat,
      lon,
      name: tags.name ?? tags["name:en"] ?? null,
      city: tags["addr:city"] ?? null,
      state: tags["addr:state"] ?? null,
      attributes: {
        osm: `https://www.openstreetmap.org/${el.type}/${el.id}`,
        ...Object.fromEntries(KEEP_TAGS.filter((k) => tags[k]).map((k) => [k, tags[k]])),
      },
    });
  }
  return out;
}

export const osm: Connector = {
  name: "osm_overpass",
  attribution: "© OpenStreetMap contributors (ODbL)",
  intervalMs: 24 * 60 * 60_000,
  enabled: () => true,
  async fetch(_cfg, http) {
    const out: SiteIn[] = [];
    for (const q of QUERIES) {
      const body = await http.json<{ elements: OsmElement[] }>(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: buildQuery(q.selectors) }).toString(),
        timeoutMs: 330_000,
      });
      out.push(...parse(body.elements, q.kind));
    }
    return out;
  },
};
