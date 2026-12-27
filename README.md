# UrbanSaarthi 2.0 — Mobile Environmental Intelligence Network

The original UrbanSaarthi project is extended with bus-mounted ESP32 air-sensing nodes, password-protected Wi-Fi onboarding, device-claim authentication, offline telemetry synchronization, mobile pollution intelligence and route-level exposure comparison.

**What is real and what is simulated.** Air quality comes from Open-Meteo (a model, shown on India's CPCB scale), roads and routes from OpenStreetMap/OSRM, and sensor readings from our own ESP32 nodes. Signal plans and the queue forecast run on a *sample* 4 x 4 road grid in Eclipse SUMO, not on a real junction. When a live source does not answer, the app says so and shows no number.

- See [`CHANGES.md`](CHANGES.md) for the December 2026 update and [`UPDATE-AWS.md`](UPDATE-AWS.md) for how to deploy it.

## Project map

- `backend/` — FastAPI, PostgreSQL/Alembic, device claim and telemetry APIs, exposure-aware routing, mobile fleet intelligence, Lightsail Docker deployment.
- `frontend/` — React/Vite application for Authority operations and citizen route planning; Vercel deployment.
- `hardware/` — ESP32 + PMS5003 + GNSS PlatformIO firmware, captive Wi-Fi portal and offline LittleFS queue.
- `backend/docs/AWS_LIGHTSAIL_DEPLOYMENT.md` — complete AWS deployment procedure.

## The device onboarding flow

1. Authority registers the physical node in Authority → IoT Sensor Network and receives a one-time claim code.
2. The owner powers the already-flashed ESP32 and joins its unique password-protected `UrbanSaarthi-...` setup Wi-Fi.
3. The owner opens `http://192.168.4.1`, enters the destination Wi-Fi SSID/password and the one-time claim code.
4. The ESP32 generates its own random API key, stores it in NVS, and claims the registered device over HTTPS. The API stores only the key hash.
5. It samples PM2.5/PM10 and GNSS every five seconds, uploads batches, and keeps an offline LittleFS queue when the network drops.

This is a captive provisioning portal, not a hidden backdoor or anonymous write API. Anyone who is given a supported device can connect it, but each device must first be registered and claimed. The authority admin key is never given to the device owner.

## Recommended deployment

Use **AWS Lightsail Ubuntu instance + Docker Compose + Caddy + PostgreSQL** for the backend and **Vercel** for the frontend. This keeps the existing FastAPI backend on a small, manageable VM, provides HTTPS for the ESP32 and permits the existing Docker Compose/Caddy setup. See [`backend/docs/AWS_LIGHTSAIL_DEPLOYMENT.md`](backend/docs/AWS_LIGHTSAIL_DEPLOYMENT.md).

**Quick deployment sequence:** Create an Ubuntu 24.04 Lightsail instance (4 GB RAM recommended for this combined API; 2 GB is a constrained pilot minimum) → attach a static IP → point `api.yourdomain.com` DNS to it → open inbound TCP 80/443 and restrict TCP 22 to your IP → install Docker Engine and Compose → copy `backend/` to the instance → set `backend/.env` with PostgreSQL `DATABASE_URL`, `API_DOMAIN`, exact Vercel `CORS_ORIGINS` and a generated 32-byte `IOT_ADMIN_KEY` → run `docker compose --env-file .env -f deploy/aws-lightsail/docker-compose.yml up -d --build` from `backend/` → verify `/healthz` and `/readyz` → set Vercel `VITE_API_URL=https://api.yourdomain.com/api/v1` and redeploy → register the ESP32 node and give its owner the one-time claim code.

Local setup and firmware requirements are described in `backend/README.md`. The source is not already deployed into your AWS account; the Lightsail resources, DNS, secrets and database must be configured there.

## Important engineering limitations

- Standard WPA/WPA2 Personal networks and phone hotspots are supported; browser click-through captive portals and enterprise 802.1X networks may need a hotspot or separate router.
- The prototype's local queue is bounded to 2 MiB; it preserves queued data on upload failures but cannot store unlimited outage data.
- Five-second PM2.5/PM10 samples are concentrations in µg/m³, not official CPCB AQI. Sensor calibration and co-location are required for public/regulatory use.
- Mobile route exposure is shown only where fresh, quality-screened mobile observations cover the route geometry. Unmonitored roads are not represented as clean air. Ambulance routing remains fastest-first.
- Firmware has not been flashed or physically tested on your exact ESP32/GPS/sensor wiring. Verify UART pins, CA certificate and unique per-device setup password before field use.
