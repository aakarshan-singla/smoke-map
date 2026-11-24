import { INDIA_BBOX, SITE_KINDS, type SiteFeatureCollection } from "@smokemap/shared";
import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 runs tile work in a separate module worker; let Vite emit it as an asset.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef } from "react";
import { AQI_BANDS, KIND_COLOR } from "../theme.ts";

maplibregl.setWorkerUrl(workerUrl);

const STYLE = "https://tiles.openfreemap.org/styles/positron";
/** Used if the basemap host is unreachable, so pollution data still renders. */
const FALLBACK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#e9ecef" } }],
};

// AQI stations are coloured by NAQI band; everything else by source kind.
const colorExpr: ExpressionSpecification = [
  "case",
  ["all", ["==", ["get", "kind"], "aqi_station"], ["has", "severity"], ["!=", ["get", "severity"], null]],
  ["step", ["get", "severity"], AQI_BANDS[0]!.color,
    ...AQI_BANDS.slice(1).flatMap((b, i) => [AQI_BANDS[i]!.max + 0.01, b.color])] as unknown as ExpressionSpecification,
  ["match", ["get", "kind"], ...SITE_KINDS.flatMap((k) => [k, KIND_COLOR[k]]), "#868e96"] as unknown as ExpressionSpecification,
];

const sev: ExpressionSpecification = ["coalesce", ["get", "severity"], 0.3];

interface Props {
  data: SiteFeatureCollection | null;
  onSelect(id: number): void;
  /** When set, the next map click picks a location instead of selecting a site. */
  pickMode: boolean;
  onPick(lat: number, lon: number): void;
  pin: { lat: number; lon: number } | null;
}

export function MapView({ data, onSelect, pickMode, onPick, pin }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const pending = useRef<SiteFeatureCollection | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const handlers = useRef({ onSelect, onPick, pickMode });
  handlers.current = { onSelect, onPick, pickMode };

  useEffect(() => {
    const m = new maplibregl.Map({
      container: el.current!,
      style: STYLE,
      bounds: [[INDIA_BBOX[0], INDIA_BBOX[1]], [INDIA_BBOX[2], INDIA_BBOX[3]]],
      maxBounds: [[55, -5], [110, 45]],
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new maplibregl.GeolocateControl({ trackUserLocation: false }), "top-right");
    m.addControl(new maplibregl.ScaleControl(), "bottom-left");

    // Data layers are (re)added on every style load, including the fallback style.
    let fellBack = false;
    const fallback = () => {
      if (fellBack || m.isStyleLoaded()) return;
      fellBack = true;
      m.setStyle(FALLBACK_STYLE);
    };
    m.on("error", fallback); // basemap unreachable
    const slow = setTimeout(fallback, 10_000); // or hanging
    m.on("style.load", () => {
      if (m.getSource("sites")) return;
      m.addSource("sites", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      // Heat at country scale shows hotspots (e.g. Punjab–Haryana stubble belt) at a glance.
      m.addLayer({
        id: "sites-heat",
        type: "heatmap",
        source: "sites",
        maxzoom: 7,
        filter: ["==", ["get", "kind"], "fire"],
        paint: {
          "heatmap-weight": sev,
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 3, 6, 7, 18],
          "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.7, 7, 0],
        },
      });
      m.addLayer({
        id: "sites-circles",
        type: "circle",
        source: "sites",
        paint: {
          "circle-color": colorExpr,
          "circle-radius": ["interpolate", ["linear"], ["zoom"],
            3, ["+", 1.5, ["*", 2.5, sev]],
            10, ["+", 5, ["*", 7, sev]]],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 3, 0.3, 10, 1.5],
          "circle-opacity": 0.9,
        },
      });
      if (pending.current) (m.getSource("sites") as GeoJSONSource).setData(pending.current as never);
    });
    m.on("click", "sites-circles", (e) => {
      if (handlers.current.pickMode) return;
      const id = e.features?.[0]?.properties?.id;
      if (typeof id === "number") handlers.current.onSelect(id);
    });
    m.on("mouseenter", "sites-circles", () => (m.getCanvas().style.cursor = "pointer"));
    m.on("mouseleave", "sites-circles", () => (m.getCanvas().style.cursor = ""));
    m.on("click", (e) => {
      if (handlers.current.pickMode) handlers.current.onPick(e.lngLat.lat, e.lngLat.lng);
    });
    map.current = m;
    return () => {
      clearTimeout(slow);
      m.remove();
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    pending.current = data;
    if (!m || !data) return;
    // If the style isn't ready yet, the style.load handler applies `pending`.
    (m.getSource("sites") as GeoJSONSource | undefined)?.setData(data as never);
  }, [data]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.getCanvas().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!pin) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) marker.current = new maplibregl.Marker({ color: "#f08c00" });
    marker.current.setLngLat([pin.lon, pin.lat]).addTo(m);
  }, [pin]);

  return <div ref={el} className="map" role="application" aria-label="Map of pollution sources" />;
}
