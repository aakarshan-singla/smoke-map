import { inIndia } from "@smokemap/shared";
import type { Sql } from "../db.ts";
import { invalidateMap } from "../lib/map-cache.ts";
import type { SiteIn } from "./types.ts";

const CHUNK = 500;

/** Idempotently upsert sites + their readings. Returns counts actually written. */
export async function persist(
  sql: Sql,
  source: string,
  items: SiteIn[],
): Promise<{ sites: number; readings: number }> {
  const valid = dedupe(
    items.filter((i) => Number.isFinite(i.lat) && Number.isFinite(i.lon) && inIndia(i.lat, i.lon)),
  );
  let readings = 0;
  for (let i = 0; i < valid.length; i += CHUNK) {
    const chunk = valid.slice(i, i + CHUNK);
    await sql.begin(async (tx) => {
      const now = new Date();
      const rows = chunk.map((s) => ({
        source,
        external_id: s.externalId,
        kind: s.kind,
        name: s.name ?? null,
        lat: s.lat,
        lon: s.lon,
        state: s.state ?? null,
        city: s.city ?? null,
        attributes: tx.json((s.attributes ?? {}) as never),
        severity: s.severity == null ? null : clamp01(s.severity),
        first_seen: s.observedAt ?? now,
        last_seen: s.observedAt ?? now,
      }));
      const ids = await tx<{ id: string; external_id: string }[]>`
        INSERT INTO sites ${tx(rows)}
        ON CONFLICT (source, external_id) DO UPDATE SET
          kind = EXCLUDED.kind,
          name = COALESCE(EXCLUDED.name, sites.name),
          lat = EXCLUDED.lat,
          lon = EXCLUDED.lon,
          state = COALESCE(EXCLUDED.state, sites.state),
          city = COALESCE(EXCLUDED.city, sites.city),
          attributes = sites.attributes || EXCLUDED.attributes,
          severity = COALESCE(EXCLUDED.severity, sites.severity),
          last_seen = GREATEST(sites.last_seen, EXCLUDED.last_seen)
        RETURNING id, external_id`;
      const idOf = new Map(ids.map((r) => [r.external_id, r.id]));

      const rrows = chunk.flatMap((s) =>
        (s.readings ?? [])
          .filter((r) => Number.isFinite(r.value) && !Number.isNaN(r.ts.getTime()))
          .map((r) => ({
            site_id: idOf.get(s.externalId)!,
            ts: r.ts,
            parameter: r.parameter,
            value: r.value,
            unit: r.unit ?? null,
          })),
      );
      // De-dupe within the batch (ON CONFLICT can't touch the same row twice).
      const uniq = [...new Map(rrows.map((r) => [`${r.site_id}|${r.parameter}|${+r.ts}`, r])).values()];
      if (uniq.length) {
        await tx`
          INSERT INTO readings ${tx(uniq)}
          ON CONFLICT (site_id, parameter, ts) DO UPDATE SET value = EXCLUDED.value, unit = EXCLUDED.unit`;
        readings += uniq.length;
      }
    });
  }
  if (valid.length) invalidateMap();
  return { sites: valid.length, readings };
}

function clamp01(x: number) {
  return Math.max(0, Math.min(1, x));
}

/** Merge duplicate externalIds within a batch (keep last attributes, union readings). */
function dedupe(items: SiteIn[]): SiteIn[] {
  const m = new Map<string, SiteIn>();
  for (const it of items) {
    const prev = m.get(it.externalId);
    m.set(
      it.externalId,
      prev ? { ...prev, ...it, readings: [...(prev.readings ?? []), ...(it.readings ?? [])] } : it,
    );
  }
  return [...m.values()];
}
