import { SITE_KIND_LABEL, type SiteDetail } from "@smokemap/shared";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { aqiBand, KIND_COLOR, PARAM_LABEL } from "../theme.ts";

const ATTR_LABEL: Record<string, string> = {
  capacityMw: "Capacity (MW)", fuel: "Fuel", owner: "Owner", commissioned: "Commissioned",
  network: "Network", lowCost: "Low-cost sensor", confidence: "Detection confidence",
  satellite: "Satellite", product: "Product", daynight: "Day/Night", category: "Category",
  description: "Description", locationSource: "Location from", takenAt: "Photo taken", osm: "OpenStreetMap",
  partner: "Partner",
};
const LIVE_KINDS = new Set(["aqi_station", "fire", "camera", "stack_sensor", "citizen_report"]);

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function SitePanel({ id, onClose }: { id: number; onClose(): void }) {
  const [site, setSite] = useState<SiteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSite(null);
    setError(null);
    api.site(id).then(setSite, (e: Error) => setError(e.message));
  }, [id]);

  // Latest value per parameter.
  const latest = site
    ? [...new Map(site.readings.map((r) => [r.parameter, r])).values()]
    : [];
  const band = site?.kind === "aqi_station" ? aqiBand(site.severity) : null;
  const attrs = site
    ? Object.entries(site.attributes).filter(([, v]) => v != null && v !== "" && typeof v !== "object")
    : [];

  return (
    <aside className="panel site-panel" aria-live="polite">
      <button className="close" onClick={onClose} aria-label="Close">×</button>
      {error && <p className="error">{error}</p>}
      {!site && !error && <p className="muted">Loading…</p>}
      {site && (
        <>
          <span className="chip" style={{ background: KIND_COLOR[site.kind] }}>
            {SITE_KIND_LABEL[site.kind]}
          </span>
          <h2>{site.name ?? SITE_KIND_LABEL[site.kind]}</h2>
          <p className="muted">
            {[site.city, site.state].filter(Boolean).join(", ")}
            {site.city || site.state ? " · " : ""}
            {site.lat.toFixed(4)}, {site.lon.toFixed(4)}
          </p>
          {band && (
            <p className="band" style={{ background: band.color }}>Air quality: {band.label}</p>
          )}
          {site.imageUrl && (
            <img className="report-img" src={site.imageUrl} alt="Citizen-submitted photo of pollution source" />
          )}
          {latest.length > 0 && (
            <table className="readings">
              <tbody>
                {latest.map((r) => (
                  <tr key={r.parameter}>
                    <th>{PARAM_LABEL[r.parameter] ?? r.parameter}</th>
                    <td>{r.value.toFixed(r.value < 10 ? 1 : 0)} <small>{r.unit}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {attrs.length > 0 && (
            <dl className="attrs">
              {attrs.map(([k, v]) => (
                <div key={k}>
                  <dt>{ATTR_LABEL[k] ?? k}</dt>
                  <dd>
                    {typeof v === "string" && /^https:\/\/www\.openstreetmap\.org\//.test(v) ? (
                      <a href={v} target="_blank" rel="noopener noreferrer">View on OSM</a>
                    ) : (
                      String(v)
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="muted small">
            Source: {site.source} · {LIVE_KINDS.has(site.kind) ? "Last seen" : "Updated"} {fmt(site.lastSeen)}
          </p>
        </>
      )}
    </aside>
  );
}
