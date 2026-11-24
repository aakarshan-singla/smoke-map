#!/bin/bash
# First-boot only. Installs PostGIS as superuser, then hands the database to a
# NON-superuser app role — the API never runs with superuser rights.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pw="$SMOKEMAP_DB_PASSWORD" <<'SQL'
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE ROLE smokemap_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE smokemap OWNER TO smokemap_app;
ALTER SCHEMA public OWNER TO smokemap_app;
REVOKE ALL ON DATABASE smokemap FROM PUBLIC;
SQL
