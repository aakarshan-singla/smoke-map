# SmokeMap India

A live, open map of what is polluting India's air. It combines government monitors, satellite
fire detections, emitter inventories (power plants, brick kilns, industry, landfills), partner
sensors and cameras, and geotagged citizen photos into a single map you can query and download.

**Why:** pollution data in India is spread across many portals and formats. SmokeMap normalises
it into one open, attributed dataset with a CSV/GeoJSON export, so researchers, journalists and
government bodies can act on it.

```
 PULL (scheduled connectors)                     PUSH (API key)            CITIZENS
 CPCB stations · NASA FIRMS fires · OpenAQ        factory stack sensors     photo + GPS
 OSM kilns/industry/landfills · WRI power plants  smoke cameras, partners   (anonymous)
              │                                        │                       │
              ▼                                        ▼                       ▼
        connector.fetch() ──► persist() (idempotent upsert) ◄────────  moderation queue
                                       │
                         Postgres + PostGIS (sites, readings, daily rollups)
                                       │
                 Fastify API  ──►  /map (cached, CDN-friendly)  ──►  React + MapLibre
                                   /export (CSV, GeoJSON)
```

## Stack

Everything is TypeScript, using one language end to end.

| Part | Choice | Why |
|---|---|---|
| API | Fastify on Node 22 (runs `.ts` natively, no build step) | Fast, small, strong plugin ecosystem (helmet, rate-limit, multipart) |
| DB | Postgres 16 + PostGIS, via `postgres.js` | Geo queries; free; one box holds years of data |
| Contracts | Zod schemas in `packages/shared` | Same types and validation on server and client |
| Web | React + MapLibre GL + OpenFreeMap tiles | Free basemap, no API key, WebGL handles 20k+ points |
| Images | sharp (re-encode, strip EXIF), exifr (read GPS) | Privacy and upload safety |
| Scheduler | In-process timers | No Redis or queue needed on a single node |

```
packages/shared   Zod schemas + types shared by API and web
apps/api          Fastify API, connectors, scheduler, migrations (src/migrations/*.sql)
apps/web          React + MapLibre frontend (map, report form, /admin moderation)
deploy/           Postgres+PostGIS image, backup script
compose.yaml      Production-style stack (db + api + optional Cloudflare Tunnel)
```

## Run it

**Production-style, with Docker (recommended on a Mac).** See [docs/HOSTING.md](docs/HOSTING.md).

```bash
cp .env.example .env    # fill in the secrets (openssl rand -hex 32)
```

```bash
docker compose up -d --build    # → http://127.0.0.1:8080
```

**Development** (requires Node ≥ 22.18 and Postgres + PostGIS installed locally):

```bash
npm install
```

```bash
npm run migrate && npm run dev:api    # API on :8080
```

```bash
npm run dev:web                       # web on :5173 (proxies /api)
```

Load data straight away (no keys needed for these two):

```bash
npm run cli -w @smokemap/api -- run wri_gppd
```

```bash
npm run cli -w @smokemap/api -- run osm_overpass
```

**Tests:** run `npm test`. It needs a `smokemap_test` database with PostGIS installed; override the
connection with `SMOKEMAP_TEST_DATABASE_URL`.

## API (v1)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/map?kinds=fire,aqi_station&sinceHours=48&bbox=w,s,e,n` | GeoJSON for the map |
| GET | `/api/v1/sites/:id` | Detail + last 7 days of readings |
| GET | `/api/v1/export?format=csv\|geojson` | Bulk download, with attribution |
| GET | `/api/v1/sources`, `/api/v1/stats` | Connector health, counts |
| POST | `/api/v1/reports` | Multipart: `image`, `category`, optional `description`, `lat`, `lon` |
| POST | `/api/v1/ingest` | Sensors and cameras; header `X-API-Key` (body: `PushBatch` in `packages/shared`) |
| * | `/api/v1/admin/...` | Moderation queue, API keys, run a connector; `Authorization: Bearer <admin token>` |

Moderators use `/admin` in the browser.

## Data sources

See [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) for what is ingested, how often, the licences,
and how to add a new source (one file of about 50 lines).

## Privacy and security by design

- **Citizen reports are anonymous.** There are no accounts, and IP addresses are never stored
  (they exist only in the rate-limiter's memory). Every photo is re-encoded, which strips all
  EXIF data, including device serial numbers and the original GPS tag. Reports are invisible
  until a moderator approves them.
- Inputs are validated with Zod at every boundary. Uploads are checked by their actual bytes,
  pixel-capped, and stored under random names outside any web root.
- Admin and API keys are compared in constant time. Push keys are stored only as SHA-256
  hashes, and each key writes into its own namespace.
- Strict CSP and security headers. CSV exports are protected against spreadsheet formula
  injection.
- The database role the app uses is **not** a superuser, and the database has no exposed port.

## Notes for official use

- **Map boundaries.** Public Indian maps are expected to show the official boundary of India.
  OpenFreeMap/OSM tiles may show disputed areas differently. Before government use, replace
  the basemap style with one that uses the Survey of India boundary.
- **Licences.** Each source keeps its own licence (GODL-India, ODbL, CC BY 4.0, NASA open data),
  and attribution is shipped with every API response and export. Choose a licence for this
  code before publishing it.
