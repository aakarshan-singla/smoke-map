import {
  SITE_KIND_LABEL,
  SITE_KINDS,
  type SiteFeatureCollection,
  type SiteKind,
  type SourceStatus,
} from "@smokemap/shared";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";
import { MapView } from "./components/MapView.tsx";
import { ReportForm } from "./components/ReportForm.tsx";
import { SitePanel } from "./components/SitePanel.tsx";
import { AQI_BANDS, KIND_COLOR } from "./theme.ts";

const WINDOWS = [
  { h: 24, label: "24 h" },
  { h: 48, label: "48 h" },
  { h: 24 * 7, label: "7 days" },
  { h: 24 * 30, label: "30 days" },
];
const REFRESH_MS = 5 * 60_000;

export function App() {
  const [kinds, setKinds] = useState<SiteKind[]>([...SITE_KINDS]);
  const [sinceHours, setSinceHours] = useState(48);
  const [data, setData] = useState<SiteFeatureCollection | null>(null);
  const [stats, setStats] = useState<Partial<Record<SiteKind, number>>>({});
  const [sources, setSources] = useState<SourceStatus[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [reporting, setReporting] = useState(false);
  const [pickMode, setPickMode] = useState(false);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api.map(kinds, sinceHours).then(
        (d) => !cancelled && (setData(d), setError(null)),
        (e: Error) => !cancelled && setError(e.message),
      );
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [kinds, sinceHours]);

  useEffect(() => {
    api.stats().then(setStats, () => {});
    api.sources().then(setSources, () => {});
  }, []);

  const toggle = (k: SiteKind) =>
    setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]));

  const onPick = useCallback((lat: number, lon: number) => {
    setPicked({ lat, lon });
    setPickMode(false);
  }, []);
  const onLocation = useCallback((l: { lat: number; lon: number } | null) => setPin(l), []);

  const closeReport = () => {
    setReporting(false);
    setPickMode(false);
    setPicked(null);
    setPin(null);
  };

  return (
    <div className="app">
      <header>
        <button className="menu" aria-label="Layers" onClick={() => setMenuOpen((o) => !o)}>☰</button>
        <h1>SmokeMap <span>India</span></h1>
        <p className="tagline">Live, open map of what's polluting India's air</p>
        <button className="primary report-btn" onClick={() => { setReporting(true); setSelected(null); }}>
          + Report smoke
        </button>
      </header>

      <nav className={`sidebar ${menuOpen ? "open" : ""}`} aria-label="Layers and filters">
        <section>
          <h3>Layers</h3>
          {SITE_KINDS.map((k) => (
            <label key={k} className="layer">
              <input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} />
              <span className="dot" style={{ background: KIND_COLOR[k] }} />
              {SITE_KIND_LABEL[k]}
              {stats[k] != null && <small>{stats[k]!.toLocaleString("en-IN")}</small>}
            </label>
          ))}
          <div className="row small-btns">
            <button onClick={() => setKinds([...SITE_KINDS])}>All</button>
            <button onClick={() => setKinds([])}>None</button>
          </div>
        </section>

        <section>
          <h3>Live events from the last</h3>
          <div className="seg">
            {WINDOWS.map((w) => (
              <button key={w.h} aria-pressed={sinceHours === w.h} onClick={() => setSinceHours(w.h)}>
                {w.label}
              </button>
            ))}
          </div>
          <p className="muted small">Factories, plants, kilns and landfills are always shown.</p>
        </section>

        <section>
          <h3>Air quality (monitors)</h3>
          <div className="legend">
            {AQI_BANDS.map((b) => (
              <span key={b.label}><i style={{ background: b.color }} />{b.label}</span>
            ))}
          </div>
        </section>

        <section>
          <h3>Open data</h3>
          <p className="small">
            Download what's on the map:{" "}
            <a href={`/api/v1/export?format=csv&sinceHours=${sinceHours}&kinds=${kinds.join(",")}`}>CSV</a> ·{" "}
            <a href={`/api/v1/export?format=geojson&sinceHours=${sinceHours}&kinds=${kinds.join(",")}`}>GeoJSON</a>
          </p>
          <details>
            <summary className="small">Data sources</summary>
            <ul className="sources small">
              {sources.map((s) => (
                <li key={s.name}>
                  <span className={`status ${!s.enabled ? "off" : s.lastRun?.ok ? "ok" : s.lastRun ? "err" : "off"}`} />
                  {s.attribution}
                  {s.lastRun?.finishedAt && (
                    <small> · updated {new Date(s.lastRun.finishedAt).toLocaleString("en-IN")}</small>
                  )}
                  {!s.enabled && <small> · not configured</small>}
                </li>
              ))}
              {(data?.attribution ?? []).filter((a) => a.startsWith("Citizen")).map((a) => <li key={a}>{a}</li>)}
            </ul>
          </details>
        </section>
      </nav>

      <main className="map-wrap">
        <MapView data={data} onSelect={setSelected} pickMode={pickMode} onPick={onPick} pin={pin} />
        {pickMode && <div className="toast">Tap the map where the smoke is</div>}
        {error && <div className="toast error">Couldn't load map data: {error}</div>}
        {data && (
          <div className="count">{data.features.length.toLocaleString("en-IN")} sources shown</div>
        )}
        {selected != null && !reporting && <SitePanel id={selected} onClose={() => setSelected(null)} />}
        {reporting && (
          <ReportForm
            onClose={closeReport}
            requestPick={() => setPickMode(true)}
            picked={picked}
            onLocation={onLocation}
          />
        )}
      </main>
    </div>
  );
}
