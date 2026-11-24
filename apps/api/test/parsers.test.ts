// One check per connector: real-shaped payload in → normalised sites out.
import { expect, it } from "vitest";
import * as cpcb from "../src/ingest/connectors/cpcb.ts";
import * as firms from "../src/ingest/connectors/firms.ts";
import * as osm from "../src/ingest/connectors/osm.ts";
import * as wri from "../src/ingest/connectors/wri-power.ts";
import { csvCell } from "../src/routes/public.ts";

it("cpcb: groups pollutants per station (IST time), skips rows without coordinates", () => {
  const row = { station: "Anand Vihar", state: "Delhi", city: "Delhi", latitude: "28.64", longitude: "77.31",
    last_update: "24-11-2026 10:00:00" };
  const sites = cpcb.parse([
    { ...row, pollutant_id: "PM2.5", avg_value: "312" },
    { ...row, pollutant_id: "NO2", avg_value: "71" },
    { ...row, station: "Broken", latitude: "NA", pollutant_id: "PM10", avg_value: "NA" },
  ]);
  expect(sites).toHaveLength(1);
  expect(sites[0]!.readings!.map((r) => r.parameter)).toEqual(["pm25", "no2"]);
  expect(sites[0]!.readings![0]!.ts.toISOString()).toBe("2026-11-24T04:30:00.000Z");
  expect(sites[0]!.severity).toBe(1); // PM2.5 312 = Severe
});

it("firms: drops low-confidence pixels, stable ids, UTC time", () => {
  const csv = `latitude,longitude,acq_date,acq_time,satellite,confidence,frp,daynight
30.71234,75.84321,2026-11-24,812,N,n,12.4,D
29.00001,76.00002,2026-11-24,812,N,l,2.1,D`;
  const [fire, ...rest] = firms.parse(csv, "VIIRS_NOAA20_NRT");
  expect(rest).toHaveLength(0);
  expect(fire!.externalId).toBe("VIIRS_NOAA20_NRT:30.7123:75.8432:2026-11-24T08:12");
  expect(fire!.readings).toEqual([{ ts: new Date("2026-11-24T08:12:00Z"), parameter: "frp", value: 12.4, unit: "MW" }]);
});

it("wri: keeps Indian combustion plants only, handles quoted CSV", () => {
  const csv = `country,name,gppd_idnr,capacity_mw,latitude,longitude,primary_fuel,owner
IND,"Vindhyachal, Super Thermal",IND1,4760,24.09,82.67,Coal,NTPC
IND,Solar Park,IND2,500,27.5,71.9,Solar,X
PAK,Elsewhere,PAK1,100,30,70,Coal,Y`;
  const plants = wri.parse(csv);
  expect(plants.map((p) => p.name)).toEqual(["Vindhyachal, Super Thermal"]);
  expect(plants[0]!.attributes).toMatchObject({ fuel: "Coal", capacityMw: 4760 });
});

it("osm: uses node coords or way centre, skips elements without geometry", () => {
  const sites = osm.parse([
    { type: "node", id: 1, lat: 28.9, lon: 77.1, tags: { man_made: "kiln" } },
    { type: "way", id: 2, center: { lat: 26.8, lon: 80.9 } },
    { type: "relation", id: 3 },
  ], "brick_kiln");
  expect(sites.map((s) => s.externalId)).toEqual(["node/1", "way/2"]);
});

it("csv export neutralises spreadsheet formula injection", () => {
  expect(csvCell("=cmd|calc")).toBe("'=cmd|calc");
  expect(csvCell('a,"b"')).toBe('"a,""b"""');
});
