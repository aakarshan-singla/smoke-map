/** Normalise heterogeneous signals to a 0..1 "how bad right now" score for map styling. */

// Upper bounds of the Indian National AQI categories (Good, Satisfactory, Moderate, Poor, Very Poor).
const BREAKS: Record<string, number[]> = {
  pm25: [30, 60, 90, 120, 250],
  pm10: [50, 100, 250, 350, 430],
  no2: [40, 80, 180, 280, 400],
  so2: [40, 80, 380, 800, 1600],
  aqi: [50, 100, 200, 300, 400],
};

export function severityFromPollutant(parameter: string, value: number): number | null {
  const breaks = BREAKS[parameter];
  if (!breaks || !Number.isFinite(value) || value < 0) return null;
  const idx = breaks.findIndex((b) => value <= b);
  return idx === -1 ? 1 : idx / breaks.length;
}

/** Fire radiative power (MW) → 0..1. Crop-residue fires are typically 1–30 MW. */
export function severityFromFrp(frpMw: number): number {
  return Math.max(0.2, Math.min(1, frpMw / 50));
}
