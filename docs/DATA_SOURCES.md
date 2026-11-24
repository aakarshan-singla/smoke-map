# Data sources

Every source becomes `sites` (a point on the map, keyed by `source` + `external_id` for
provenance and idempotent re-ingestion) plus time-stamped `readings`.

## Ingested today

| Connector | What it adds | Kind | Refresh | Key | Licence |
|---|---|---|---|---|---|
| `cpcb_datagov` | ~500+ CPCB/SPCB continuous monitors (PM2.5, PM10, NO₂, SO₂, CO, O₃, NH₃) | `aqi_station` | 30 min | free [data.gov.in](https://data.gov.in) key | GODL-India |
| `nasa_firms` | VIIRS (375 m) + MODIS active-fire pixels: stubble, forest and waste burning | `fire` | 1 h | free [FIRMS MAP_KEY](https://firms.modaps.eosdis.nasa.gov/api/map_key/) | NASA open data |
| `openaq` | Low-cost sensor networks (PurpleAir, AirGradient, …); reference monitors skipped when CPCB is on | `aqi_station` | 3 h | free [OpenAQ key](https://explore.openaq.org/register) | CC BY 4.0 |
| `osm_overpass` | Brick kilns, chimneys, heavy industry, landfills mapped in OpenStreetMap | `brick_kiln`, `industry`, `landfill` | daily | none | ODbL |
| `wri_gppd` | Coal, gas, oil and biomass power plants with capacity (388 plants in India) | `power_plant` | weekly | none | CC BY 4.0 |
| push `/api/v1/ingest` | Factory stack sensors (CEMS/OCEMS), smoke cameras, partner networks | `stack_sensor`, `camera`, `aqi_station` | real time | issued per partner | partner's |
| citizen reports | Geotagged photos, moderated before publishing | `citizen_report` | real time | none | CC BY 4.0 |

Colour on the map: monitors use the Indian NAQI bands; fires are sized by fire radiative
power; power plants by capacity.

## Worth adding next (in order of value)

1. **Sentinel-5P (TROPOMI) NO₂ / SO₂ / CO.** Daily satellite pollution grids, which reveal
   plumes from power plants and industrial clusters. Free via Copernicus. This is a raster
   layer, not points; best done as a small Python worker (xarray/rasterio) that writes map
   tiles or per-district averages.
2. **Brick kiln inventories.** Research datasets (e.g. satellite-detected kilns across the
   Indo-Gangetic plain) are far more complete than OSM.
3. **Global Energy Monitor (Global Coal Plant Tracker).** More current than WRI and includes
   units under construction. Free download after registering; check the licence.
4. **SAFAR / state pollution control board portals.** Some states publish extra stations.
5. **Industry OCEMS.** CPCB requires 17 categories of heavy industry to stream stack data to
   CPCB/SPCB servers. It isn't public today. The push API is ready for any SPCB, industry
   body or partner willing to share; issue a key with
   `npm run cli -w @smokemap/api -- api-key "<name>"`.
6. **Traffic and smoke cameras.** Run smoke detection at the edge and push only events
   (`kind: "camera"`, `parameter: "smoke"`, value = confidence). Don't stream video.

## Adding a connector

Create `apps/api/src/ingest/connectors/<name>.ts`:

```ts
export function parse(raw: unknown): SiteIn[] { /* pure: payload → normalised sites */ }

export const myFeed: Connector = {
  name: "my_feed",                       // stable; becomes sites.source
  attribution: "Who to credit (licence)",
  intervalMs: 60 * 60_000,
  enabled: (cfg) => true,                // or require a key
  fetch: async (cfg, http) => parse(await http.json(URL)),
};
```

Then add it to `CONNECTORS` in `ingest/scheduler.ts` and add one `parse()` test with a
realistic sample in `test/parsers.test.ts`. Points outside India are dropped, re-runs are
idempotent, and failures are recorded in `connector_runs` and shown in the UI.
