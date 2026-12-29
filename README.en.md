# Terra Console

[简体中文](README.md) · **English** · [Live demo](https://demo.terra.lijunyu.com.cn/) · [Agent tools](#cli-and-mcp) · [Offline Showcase](#preview-offline-showcase) · [Install](#install) · [Troubleshooting](#troubleshooting) · [Security Guard](docs/selfhost-guard.md) · [Watch the demo](docs/media/terra-demo.mp4)

**Watch traffic to your Linux server arrive on a 3D globe.** Follow requests from your Nginx logs, monitor host resources and site availability, and rewind the day to correlate traffic with CPU, memory and network activity.

![Traffic crossing a sunlit globe with server metrics and site status on either side](docs/media/terra-demo.webp)

> **Self-hosted production vs. static showcase**:
> - **Self-hosted (`web/` + `server/`)** reads only your real server data and has no built-in demo fallback, synthetic generator or default password. A valid session is required to read site status, traffic, and historical metrics.
> - **Offline showcase (`showcase/`)** is a strictly isolated static bundle built from deterministic synthetic data (`showcase/scenarios.js`) with zero `/api/` or external network requests. Visitors enter directly from its minimal starfield intro screen with one click—no credentials required and no access to any real host.

The dashboard UI is currently in Simplified Chinese. Preview media in `docs/media/` was recorded with local synthetic streams and contains no real host data.

## CLI and MCP

On the Linux collector, use `./terra status` for utilization and site counts, `./terra sites` for anonymous checks, `./terra traffic --days 7` for daily metrics, or `./terra doctor` to troubleshoot collection. Add `--json` for scripts. The CLI reads local summaries under the current OS account. The static demo has no access to them.

For an MCP client on the collector, set the command to `/opt/terra-console/terra` (or an absolute path to the repository launcher) and the arguments to `["mcp"]`. It exposes four read-only tools over stdio and requires no new network listener. Use a low-privilege account and review data sharing before connecting an external model.

[Configuration and examples](docs/agent-tools.md) · [Agent skill](skills/terra-console/SKILL.md) · [Changelog](CHANGELOG.md)

## Explore the dashboard

- Hover over the timeline to inspect a ten-minute interval. Drag to replay it. The total includes 5xx responses.
- Open **访问** to review hourly traffic, download 7- or 30-day CSV reports, or jump back to the start of an outage. Hourly bars show request counts up to the playhead. A lighter bar marks an incomplete hour. Missing data stays blank in the export.
- Open **主机** to check a timestamped health snapshot, trace shared services, or estimate when disk usage could reach 90%. These views use the latest available host data independently of the replay. In the static showcase, **查看故障样本** opens an isolated sample from a synthetic outage.
- Press **⌘K** or **Ctrl K** to find a view. Press **Esc** to return to the globe.
- Click a visible arc to see its latest request. Select a city, click **对比城市** (compare cities), then select a second city on the globe or from the list. Both charts use the same scale and half-hour buckets through the playhead. Change the date or press Esc to clear the comparison.
- See the [performance benchmark](docs/performance.md) for frame timing and memory sampling.
- Press **1** for the real-time daylight globe (`deep`) or **2** for the ink landscape (`ink`). Press **F** to hide the panels for full-screen immersion with an optional bottom clock.
- Open the calendar to replay any recorded day. Press **Space** to pause/resume, **←** / **→** to step 10 minutes (**Shift + ←/→** for 1 hour), or arrow keys inside the calendar.
- Click **Terra** or press **.** to open the frameless, blur-free control overlay with a center radial scrim that hides surrounding panels to keep the globe and starfield clear, covering theme, privacy, rendering quality, idle immersion and wake-lock settings. Press **P** to mask site names, service labels, ports and the last two IPv4 octets before sharing your screen.
- Monitor CPU, memory, network, disk, ports, systemd units, Docker containers and TLS certificate expiry on a 30-second collection cycle.

[Compare the two themes](docs/media/dual-theme-showcase.webp) · [View controls & immersion](docs/media/darkroom-immersion-showcase.webp) · [View lock screen & privacy mode](docs/media/security-privacy-showcase.webp)

![A simulated outage highlights a stopped dependency in red and a running cache in green](docs/media/host-topology.webp)

## Preview offline showcase

Try the full frontend locally without configuring a Linux server or backend:

```bash
python3 showcase/build.py
python3 -m http.server -d showcase/dist 8898 --bind 127.0.0.1
```

Open `http://127.0.0.1:8898/` and click **进入体验** (or press `Enter`) on the minimal starfield intro screen to launch the offline demo directly without any credentials. See [showcase/README.md](showcase/README.md) for isolation rules and static Nginx hosting templates.

## Install

Requirements: a Linux host with `systemd`, Nginx, Python 3.9+, Bash, Git, OpenSSL and `ss`, plus a hostname and TLS certificate. The backend uses only the Python standard library; the frontend uses plain static ES modules without a build step. WebGL2 powers the 3D globe, with an automatic status-only fallback when WebGL2 is unavailable.

### 1. Set the server location (optional)

```bash
git clone https://github.com/lijunyu726/terra-console.git
cd terra-console
```

The landing point defaults to Shanghai. Edit `PLACE` in [web/sites.js](web/sites.js) before installing to set your city, coordinates, IANA time zone and UTC offset in **seconds**. Keep a copy of your change when upgrading, as the installer replaces the deployed `web/` directory.

### 2. Install the services

Review [deploy/install.sh](deploy/install.sh) before running it as root. It creates a `terra-console` service account, installs files under `/opt/terra-console`, generates a session signing secret and enables the API (`127.0.0.1:8741`), 30s collector timer and isolated log reader (`PrivateNetwork=yes`).

```bash
sudo bash deploy/install.sh
```

If your Nginx log reader account is not `www-data`, specify it explicitly (for example `sudo TERRA_LOG_USER=nginx bash deploy/install.sh`; otherwise the script auto-detects `www-data`, `nginx` or `www`).

Edit `/etc/terra-console/env` using [server/env.example](server/env.example) as reference. Set `TERRA_VHOST_DIR`, `TERRA_LOG_DIR` and `TERRA_TZ_OFFSET` in **hours** (for example `8` for UTC+8, matching `28800` in `PLACE.tzOff`).

Apply settings and create your production credentials interactively from stdin:

```bash
sudo systemctl restart terra-console terra-console-traffic
sudo systemctl start terra-console-collect
sudo python3 /opt/terra-console/set_password.py admin
```

### 3. Enable HTTPS

Create a separate Nginx virtual host from [server/nginx-terra.conf.example](server/nginx-terra.conf.example), replace the hostname and certificate paths, and keep the backend bound to `127.0.0.1:8741`:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

### 4. Enable geographic arcs (optional)

City Lite provides estimated coordinates for visitor arcs; ASN Lite adds network organization labels. Both databases are optional and independent. Download MMDB files from [DB-IP Lite](https://db-ip.com/db/lite.php), decompress and place them at:

```text
/opt/terra-console/geoip/dbip-city.mmdb
/opt/terra-console/geoip/dbip-asn.mmdb
```

Restart `terra-console-traffic` (`sudo systemctl restart terra-console-traffic`) and trigger a new external request. Existing log records are not retroactively enriched.

To customize site order, display names, hidden hosts, firewall ports or service aliases, edit `/opt/terra-console/overrides.json` (see [server/overrides.example.json](server/overrides.example.json)).

## Security & architecture

- **Authentication**: PBKDF2-HMAC-SHA256 (`set_password.py` uses 600,000 iterations; backend enforces a 310,000-iteration floor), HMAC-SHA256 signed `HttpOnly; Secure; SameSite=Lax` cookies, per-IP rate limiting at both Nginx (`10r/m`, `burst=5`) and backend (5 failures in 10 min locks for 10 min before PBKDF2), in-process logout revocation (`RevocationStore`), and full session invalidation on password rotation.
- **Hardening**: strict route/query/field allowlists, same-origin enforcement, trusted proxy IP normalization (`TERRA_TRUSTED_PROXIES`), `ProtectSystem=strict` + `MemoryMax=64M` with O(64 KB) streaming `/api/traffic/day`, and `PrivateNetwork=yes` log tailing that discards raw visitor IPs, paths and UAs on ingestion.
- See [docs/selfhost-guard.md](docs/selfhost-guard.md) for the complete self-hosted security baseline and offline verification suite.

## Troubleshooting

Run `sudo bash deploy/doctor.sh` from the repository root on the installed host (exit `0` ok, `1` service failure, `2` GeoIP warnings only). Pass `TERRA_GEO_DIR` explicitly if you use a custom GeoIP directory:

```bash
sudo TERRA_GEO_DIR=/path/to/geoip bash deploy/doctor.sh
```

| Symptom | What to check |
| --- | --- |
| Missing sites | Check `TERRA_VHOST_DIR` and recent collector logs via `sudo journalctl -u terra-console-collect -n 50`. |
| No arcs | Verify `dbip-city.mmdb` filename/permissions, `TERRA_LOG_DIR`, and new requests from public IPs. |
| Sign-in fails | Check HTTPS, Nginx proxy headers and `TERRA_TRUSTED_PROXIES`; re-running `set_password.py` invalidates old sessions. |
| Status-only view | Confirm WebGL2 is enabled in your browser. |

## Known limitations

- **Platform & language**: Linux + systemd + Nginx only; UI copy is Simplified Chinese.
- **Collector privileges**: `terra-console-collect.service` runs as root on a 30s timer to inspect host metrics, ports, TLS certs and containers; API and log services run unprivileged/sandboxed.
- **GeoIP estimates**: Visitor coordinates are IP-based estimates.
- **Logout revocation scope**: `RevocationStore` is in-memory and resets on service restart; rotate credentials via `set_password.py` to invalidate all historical sessions across restarts.
- **Privacy mode boundaries**: The first two IPv4 octets, host region label, visitor city/ASN and SSH failure count remain visible in privacy mode (`P`); review screenshots before sharing.
- **Multi-node model**: [web/nodes.js](web/nodes.js) is a standalone data model and is not yet wired into collection or the UI.

## Development & verification

```bash
# Syntax, frontend integrity, JS unit tests and Python unit/guard/property tests
bash deploy/check.sh

# Self-hosted security guard suite & higher-iteration property tests
python3 -m unittest tests.test_showcase_guard -v
PROP_N=2000 python3 -m unittest tests.test_properties

# Browser E2E checks (requires Chrome and playwright-core; set PLAYWRIGHT_CORE if needed)
node tests/terra-city.mjs
node tests/terra-inspector.mjs
node tests/terra-contract.mjs
node tests/terra-studio.mjs

# Standalone showcase build, scenario tests and browser isolation checks
python3 showcase/build.py
node showcase/tests/scenarios.mjs
node showcase/tests/demo-browser.mjs
```

## License and data credits

Terra Console is **source-available** (not OSI Open Source) under the [MIT + No Capture License 1.1](LICENSE) (`LicenseRef-MITNC-1.1`). Review the eligibility and redistribution terms before reuse.

Earth and cloud textures draw on NASA Blue Marble, NASA Visible Earth and [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0). Sky textures use NASA SVS Deep Star Maps 2020. Keep the built-in DB-IP attribution when using DB-IP Lite.
