-- SmokeMap India — initial schema.
CREATE EXTENSION IF NOT EXISTS postgis;

-- Every source becomes a point on the map: AQI station, fire pixel, kiln, plant,
-- approved citizen photo, camera, stack sensor. (source, external_id) = provenance + idempotency.
CREATE TABLE sites (
  id           bigserial PRIMARY KEY,
  source       text        NOT NULL,
  external_id  text        NOT NULL,
  kind         text        NOT NULL,
  name         text,
  lat          double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon          double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  geom         geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)) STORED,
  state        text,
  city         text,
  attributes   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  severity     real CHECK (severity BETWEEN 0 AND 1),
  first_seen   timestamptz NOT NULL DEFAULT now(),
  last_seen    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_site_source_ext UNIQUE (source, external_id)
);
CREATE INDEX ix_sites_geom ON sites USING gist (geom);
CREATE INDEX ix_sites_kind_last_seen ON sites (kind, last_seen DESC);

-- Raw (typically hourly) measurements. Kept ~90 days, then rolled into readings_daily.
CREATE TABLE readings (
  site_id    bigint      NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts         timestamptz NOT NULL,
  parameter  text        NOT NULL,
  value      double precision NOT NULL,
  unit       text,
  PRIMARY KEY (site_id, parameter, ts)
);
CREATE INDEX ix_readings_ts ON readings (ts);

-- Permanent, compact history: one row per site/parameter/day.
CREATE TABLE readings_daily (
  site_id    bigint  NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day        date    NOT NULL,
  parameter  text    NOT NULL,
  avg        double precision NOT NULL,
  min        double precision NOT NULL,
  max        double precision NOT NULL,
  n          integer NOT NULL,
  unit       text,
  PRIMARY KEY (site_id, parameter, day)
);

-- Citizen photo reports. PRIVACY: no IP, no device id, no name, no account — by design.
CREATE TABLE reports (
  id               bigserial PRIMARY KEY,
  status           text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  category         text        NOT NULL,
  description      text,
  lat              double precision NOT NULL,
  lon              double precision NOT NULL,
  location_source  text        NOT NULL CHECK (location_source IN ('exif','device','manual')),
  taken_at         timestamptz,
  image_file       text        NOT NULL,
  image_sha256     text        NOT NULL UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  moderated_at     timestamptz,
  moderation_note  text,
  site_id          bigint REFERENCES sites(id) ON DELETE SET NULL
);
CREATE INDEX ix_reports_status_created ON reports (status, created_at);

-- Credentials for push sources (factory sensors, cameras, partner networks). Only hashes stored.
CREATE TABLE api_keys (
  id          bigserial PRIMARY KEY,
  name        text        NOT NULL,
  prefix      text        NOT NULL,
  key_hash    text        NOT NULL UNIQUE,
  active      boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used   timestamptz
);

CREATE TABLE connector_runs (
  id           bigserial PRIMARY KEY,
  connector    text        NOT NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  ok           boolean     NOT NULL DEFAULT false,
  sites        integer     NOT NULL DEFAULT 0,
  readings     integer     NOT NULL DEFAULT 0,
  error        text
);
CREATE INDEX ix_connector_runs_name ON connector_runs (connector, started_at DESC);
