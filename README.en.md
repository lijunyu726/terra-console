# Terra Console

[简体中文](README.md) · **English** · [Install](#install) · [Troubleshooting](#troubleshooting) · [Watch the demo](docs/media/terra-demo.mp4)

**Watch traffic to your Linux server arrive on a 3D globe.** Follow requests from your Nginx logs, check which sites are online, and rewind the day to see how traffic lined up with CPU, memory and network activity.

![Traffic crossing a sunlit globe with server metrics and site status on either side](docs/media/terra-demo.webp)

The preview uses synthetic traffic. Your installation reads local server data. The dashboard interface is in Chinese.

## Explore the dashboard

- Press **1** for the globe with real-time daylight or **2** for the ink landscape. Press **F** to hide the panels and leave the globe and clock on screen.
- Open the calendar to replay a recorded day. Use **←** and **→** to move through the timeline.
- Click **Terra** or press **.** to adjust rendering quality, idle time and screen wake settings. Press **P** to mask sensitive labels before sharing your screen.
- Check host resources and the status of sites, ports, systemd services and Docker containers. Terra checks the host every 30 seconds.

[Compare the two themes](docs/media/dual-theme-showcase.webp) · [View the controls](docs/media/darkroom-immersion-showcase.webp)

## Install

Use a Linux host with systemd, Nginx, Python 3.9+, Bash, Git, OpenSSL and `ss`. Prepare a hostname and a TLS certificate for the dashboard. The backend uses the Python standard library. The frontend runs directly from static files. WebGL2 enables the globe, and a text view remains available without it.

### 1. Set the destination

```bash
git clone https://github.com/lijunyu726/terra-console.git
cd terra-console
```

The globe defaults to Shanghai. To change where arcs land, edit `PLACE` in [web/sites.js](web/sites.js) before installing. Set the city, coordinates, IANA time zone and UTC offset in **seconds**. Keep a copy of your changes when upgrading. The installer replaces the deployed web directory.

### 2. Install the services

Review [deploy/install.sh](deploy/install.sh) before running it as root. It creates a service account, installs files under `/opt/terra-console`, generates a session secret and starts the API, collection timer and log reader.

```bash
sudo bash deploy/install.sh
```

To specify which account can read your logs, run `sudo TERRA_LOG_USER=nginx bash deploy/install.sh` instead, replacing `nginx` with the appropriate account.

Check `/etc/terra-console/env` against [the environment template](server/env.example). Set `TERRA_VHOST_DIR` and `TERRA_LOG_DIR` to your Nginx configuration and access log directories. Set `TERRA_TZ_OFFSET` in **hours**. For example, UTC+8 uses `8` here and `28800` in `PLACE.tzOff`. Check both offsets when daylight saving time changes.

Apply the configuration and choose a password at the terminal prompt.

```bash
sudo systemctl restart terra-console terra-console-traffic
sudo systemctl start terra-console-collect
sudo python3 /opt/terra-console/set_password.py admin
```

### 3. Enable HTTPS

Create a separate Nginx virtual host using [the sample configuration](server/nginx-terra.conf.example). Replace the hostname and certificate paths. Keep the API on its default loopback address, `127.0.0.1:8741`.

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Open the dashboard over HTTPS and sign in. After a collection cycle, check that host metrics and the expected sites appear.

### 4. Enable geographic arcs

City Lite supplies estimated locations for arcs. ASN Lite adds network information. Each database is optional. Download the databases you need in MMDB format from [DB-IP Lite](https://db-ip.com/db/lite.php). Decompress and rename the files so the log reader can open these exact paths.

```text
/opt/terra-console/geoip/dbip-city.mmdb
/opt/terra-console/geoip/dbip-asn.mmdb
```

Run `sudo systemctl restart terra-console-traffic` and visit a monitored site from an external network. Locations are estimates based on the IP addresses in your logs. Host monitoring works independently of the geographic databases.

## Troubleshooting

From the repository root, run `sudo bash deploy/doctor.sh` on the installed host. If you use a custom database directory, pass it explicitly with `sudo TERRA_GEO_DIR=/path/to/geoip bash deploy/doctor.sh`.

| Symptom | What to check |
| --- | --- |
| Missing sites | Check `TERRA_VHOST_DIR` and the latest collection logs with `sudo journalctl -u terra-console-collect -n 50`. |
| No arcs | Check the database filenames, log directory and reader permissions. Look for new requests from public IP addresses in the monitored logs. |
| Sign-in fails | Check HTTPS and the Nginx proxy target. Running the password command again invalidates existing sessions. |
| Text view only | Check whether WebGL2 is available in your browser. |

Check the three long-running units with `systemctl is-active terra-console.service terra-console-collect.timer terra-console-traffic.service`. The collection job itself runs on a timer and may be inactive between runs.

## Development

Run `bash deploy/check.sh` from the repository root with Python and Node.js installed for syntax, module and unit checks. Run `node tests/terra-contract.mjs` for the browser checks with Chrome and `playwright-core` available.

## License and data credits

Terra Console is source-available under [MIT + No Capture License 1.1](LICENSE). Review the eligibility and redistribution terms before reuse.

Earth and cloud imagery draws on NASA Blue Marble, NASA Visible Earth and [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0). The sky uses NASA SVS Deep Star Maps 2020. Keep the built-in DB-IP attribution when using DB-IP Lite.
