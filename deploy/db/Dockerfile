# Official Postgres (multi-arch: runs natively on Apple Silicon) + PostGIS from Debian.
FROM postgres:16.16-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-16-postgis-3 \
 && rm -rf /var/lib/apt/lists/*
COPY init.sh /docker-entrypoint-initdb.d/10-smokemap.sh
