import type { SiteKind } from "@smokemap/shared";

/** One colour per source kind (distinct hues, legible on a light basemap). */
export const KIND_COLOR: Record<SiteKind, string> = {
  fire: "#e8590c",
  aqi_station: "#1c7ed6",
  power_plant: "#5f3dc4",
  brick_kiln: "#a61e4d",
  industry: "#495057",
  landfill: "#2b8a3e",
  citizen_report: "#f08c00",
  camera: "#0b7285",
  stack_sensor: "#862e9c",
};

/** Indian NAQI category colours, keyed by severity bucket (0, .2, .4, .6, .8, 1). */
export const AQI_BANDS = [
  { max: 0.0, label: "Good", color: "#2f9e44" },
  { max: 0.2, label: "Satisfactory", color: "#94d82d" },
  { max: 0.4, label: "Moderate", color: "#fab005" },
  { max: 0.6, label: "Poor", color: "#fd7e14" },
  { max: 0.8, label: "Very poor", color: "#e03131" },
  { max: 1.0, label: "Severe", color: "#862e2e" },
];

export function aqiBand(sev: number | null | undefined) {
  if (sev == null) return null;
  return AQI_BANDS.find((b) => sev <= b.max + 1e-9) ?? AQI_BANDS[AQI_BANDS.length - 1]!;
}

export const PARAM_LABEL: Record<string, string> = {
  pm25: "PM2.5", pm10: "PM10", no2: "NO₂", so2: "SO₂", co: "CO", o3: "O₃", nh3: "NH₃",
  frp: "Fire radiative power", aqi: "AQI",
};
