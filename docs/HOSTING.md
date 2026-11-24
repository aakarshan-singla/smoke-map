# Hosting: cheaply and safely

## Cost plan

| Stage | Where | Monthly cost |
|---|---|---|
| **Now** | Your Mac + Docker + Cloudflare Tunnel | **₹0** (electricity only). A domain is optional, about ₹800/year |
| Outgrow the Mac | One VPS (e.g. Hetzner CX22: 2 vCPU, 4 GB RAM, 40 GB disk) running the same `compose.yaml` | About €4–5 |
| Many photos | Move `media` to Cloudflare R2 (10 GB free, then about $0.015/GB, no egress fees) | ₹0–700 |

**Why this stays cheap:**

- **Small database.** Raw readings are kept for 90 days, then rolled into one row per site,
  pollutant and day. Fire pixels are pruned after 30 days (NASA keeps the full archive). Even
  with every source enabled, expect only a few GB per year.
- **Few hits on your Mac.** `/api/v1/map` uses the same URL for every visitor and sends
  `Cache-Control: public, max-age=60`. With Cloudflare in front, the CDN answers most public
  traffic and your Mac sees very little of it.
- **No paid services.** There's no managed database, Redis or queue. All data sources and the
  basemap are free.

## Run on your Mac

1. Install a container runtime. [OrbStack](https://orbstack.dev) is the lightest option (free
   for personal use); Colima or Docker Desktop also work.
2. Generate secrets and configure:

   ```bash
   cp .env.example .env
   ```

   Then fill `SMOKEMAP_ADMIN_TOKEN`, `POSTGRES_SUPERUSER_PASSWORD` and `SMOKEMAP_DB_PASSWORD`,
   each from `openssl rand -hex 32`. Add the free data-source keys when you have them.
3. Start:

   ```bash
   docker compose up -d --build
   ```

   Then open http://127.0.0.1:8080. Moderation is at http://127.0.0.1:8080/admin.
4. Keep the Mac awake while it's serving: System Settings → Battery/Energy → "Prevent automatic
   sleeping when the display is off", or run `caffeinate -s` in a terminal.

After pulling new code, run `docker compose up -d --build` again.

**Port 8080 already in use?** If the page shows a different app, something else on your Mac
owns port 8080. Find it with `lsof -nP -iTCP:8080 -sTCP:LISTEN`. Either stop that app, or set
`SMOKEMAP_HTTP_PORT=8090` in `.env`, run `docker compose up -d`, and open http://127.0.0.1:8090.

### Go public with Cloudflare Tunnel

The tunnel is an outbound-only connection from your Mac to Cloudflare. You don't open any
router ports, your home IP stays hidden, and you get free TLS, CDN caching and DDoS protection.

1. Cloudflare dashboard → Zero Trust → Networks → Tunnels → *Create tunnel* (cloudflared).
   Copy the token into `.env` as `CLOUDFLARE_TUNNEL_TOKEN`.
2. Add a public hostname, e.g. `smokemap.example.in`, pointing to service `http://api:8080`.
3. Start the stack with the public profile:

   ```bash
   docker compose --profile public up -d
   ```

4. **Protect `/admin` and `/api/v1/admin/*`** with Cloudflare Access (Zero Trust → Access →
   Applications → self-hosted; free for up to 50 users). Allow only your email. This adds a
   second lock on top of the admin token.
5. Add a Cloudflare cache rule for `/api/v1/map*` and `/api/v1/stats` ("Eligible for cache",
   respect origin TTL).

Without a domain, `cloudflared tunnel --url http://127.0.0.1:8080` gives you a temporary
`trycloudflare.com` URL for demos.

## Security checklist

**Already built in:**

- Postgres is on an internal-only Docker network: no host port, no internet access.
- The app connects as a non-superuser role.
- The API is published on `127.0.0.1` only, so it isn't reachable from your Wi-Fi network.
- The app container runs as a non-root user with a read-only filesystem, all Linux
  capabilities dropped, `no-new-privileges`, and a memory cap.
- The server refuses to start with a weak admin token.
- Rate limits: 300 requests/min per IP overall; 10 reports/hour per IP.
- Client IPs are trusted only when forwarded by the `cloudflared` container, so the limits
  can't be bypassed by spoofing.

**Your part, on the Mac:**

- [ ] FileVault on (encrypts the database and photos at rest).
- [ ] macOS automatic security updates on. Update OrbStack/Docker regularly.
- [ ] macOS firewall on (System Settings → Network → Firewall).
- [ ] A separate standard (non-admin) macOS user for daily use is ideal.
- [ ] `.env` is never committed (it's in `.gitignore`). Keep a copy in your password manager.
- [ ] Rotate `SMOKEMAP_ADMIN_TOKEN` if it's ever shared. Revoke push keys you no longer need
      (`DELETE /api/v1/admin/api-keys/:id`).

## Backups

```bash
./deploy/backup.sh    # dump DB + photos to ~/smokemap-backups, keeps 14 days
```

Schedule it nightly with `crontab -e`:

```
15 3 * * * /path/to/smokemap-india/deploy/backup.sh
```

Copy `~/smokemap-backups` somewhere off the Mac as well (an external disk with Time Machine,
or an encrypted cloud folder).

## Moving to a VPS later

Copy `.env`, restore the latest backup, and run the same `docker compose --profile public up -d`.
Nothing in the app is Mac-specific.
