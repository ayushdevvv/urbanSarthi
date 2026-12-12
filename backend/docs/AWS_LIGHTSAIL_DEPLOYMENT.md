# AWS Lightsail deployment

This release keeps the existing React app on Vercel. Only the FastAPI backend runs on Lightsail. Caddy terminates HTTPS and obtains/renews the certificate for the configured API domain. The API listens on the private Docker network; port 8000 is not published to the internet.

## 1. AWS resources

For the finale/pilot, create:

1. An Ubuntu 24.04 Lightsail instance. A 2 GB RAM instance is a practical minimum for the core API; 4 GB is a safer starting point if you will also run forecasting/agent workloads. The core image intentionally omits the heavy vision extras.
2. A Lightsail static IP attached to the instance.
3. A PostgreSQL database (Lightsail managed database or your existing PostgreSQL provider). Keep it private where possible and allow connections only from the Lightsail static IP / trusted network. Do not expose PostgreSQL port 5432 to the public internet.
4. A DNS `A` record such as `api.yourdomain.com` pointing to the static IP.

Lightsail firewall: allow TCP 80 and 443 from the internet. Restrict TCP 22 to your own IP. Do not open 8000 or 5432 publicly.

## 2. Install Docker on the instance

Install Docker Engine and the Compose plugin using the current Docker instructions for Ubuntu, then verify:

```bash
docker --version
docker compose version
```

Copy this backend folder to the instance (for example `/opt/urbansaarthi/backend`). Do not copy the frontend folder. Enter the backend directory:

```bash
cd /opt/urbansaarthi/backend
cp .env.example .env
```

Edit `.env` and set at least:

```dotenv
APP_ENV=production
DATABASE_URL=postgresql+psycopg://DB_USER:DB_PASSWORD@DB_HOST:5432/urbansaarthi?sslmode=require
CORS_ORIGINS=https://YOUR-VERCEL-FRONTEND-DOMAIN
API_DOMAIN=api.yourdomain.com
IOT_ADMIN_KEY=PASTE_A_LONG_RANDOM_SECRET
```

Generate the IoT admin key on the server rather than reusing an example value:

```bash
openssl rand -hex 32
```

Put the generated value in `.env`. Keep `.env` private (`chmod 600 .env`) and do not commit it. The production config rejects SQLite and wildcard CORS origins. Existing optional weather, routing and AI provider keys can be added later without changing the IoT ingestion path.

## 3. Start the API and HTTPS proxy

Run from the backend folder:

```bash
docker compose --env-file .env -f deploy/aws-lightsail/docker-compose.yml up -d --build
```

The container startup script applies all Alembic heads before starting Uvicorn. Caddy will request a TLS certificate after DNS is pointing at the Lightsail static IP and inbound 80/443 are reachable.

Check:

```bash
curl https://api.yourdomain.com/healthz
curl https://api.yourdomain.com/readyz
docker compose -f deploy/aws-lightsail/docker-compose.yml logs -f api
```

`/readyz` verifies that the API can reach PostgreSQL. `/docs` and OpenAPI are enabled outside `APP_ENV=production`; production intentionally disables the interactive schema endpoints. For development, run with `APP_ENV=development` and access `/docs` through a trusted network.

## 4. Connect the Vercel frontend

In Vercel, set `VITE_API_URL=https://api.yourdomain.com/api/v1` and redeploy the included `frontend/` app. Add the exact deployed frontend origin to `CORS_ORIGINS`, with no trailing slash.

## 5. Provision and connect the prototype node

1. Set a strong `IOT_ADMIN_KEY` in the server `.env` (the production settings require at least 32 characters). Generate one with `openssl rand -hex 32`.
2. Open Authority → IoT sensor network on the Vercel app and register the exact `US_DEVICE_ID` flashed into the physical node.
3. Copy the returned `credentials.claim_code`. It is high entropy, shown once and expires after seven days by default.
4. On the manufacturing/integrator side, copy `hardware/secrets.example.h` to `hardware/src/secrets.h` and set a unique device ID, a unique setup AP password of at least 12 characters, and the HTTPS API base. The example already includes public Let’s Encrypt ISRG Root X1/X2 trust anchors for the bundled Caddy setup. Build/upload with PlatformIO.
5. The user joins the device's password-protected `UrbanSaarthi-<last-six-device-id>` setup Wi-Fi, opens `http://192.168.4.1`, and enters their normal Wi-Fi SSID/password plus the one-time claim code.
6. The ESP32 generates its own 256-bit random device key locally, saves it in NVS before the claim request, and sends its hash enrollment over HTTPS. A retry with the same locally stored key is idempotent if the server response was lost.
7. Telemetry uses `POST /api/v1/mobile-intelligence/telemetry/batch` with `X-Device-ID` and `X-Device-Key`. The firmware samples every five seconds, batches every fifteen seconds and stores unsent samples in a bounded LittleFS queue.

The device owner is not given the source sketch, server admin key or device API key. They only use the local Wi-Fi setup portal and the claim code. Do not make the setup AP open; provision a unique setup password per unit and print it on the device label.

Normal WPA/WPA2 Personal access points and phone hotspots are supported. Public Wi-Fi that requires a browser click-through/captive login or enterprise 802.1X authentication is not guaranteed for a headless ESP32; use a phone hotspot or supported LTE router in those cases.

## 6. Database and operational safety

- Back up PostgreSQL before every production migration. The new IoT migration is additive; it creates five new tables and does not delete existing trip, traffic or AQI data.
- Configure automated backups and test a restore before the pilot.
- Restrict the database's network access to the API host and require TLS for the database connection where supported.
- Monitor `docker compose ... logs`, `/readyz`, fleet online/offline status and telemetry freshness.
- Re-enrol a device after lost local credentials through `POST /api/v1/mobile-intelligence/devices/{device_id}/rotate-claim`; this revokes the previous key and issues a new one-time claim code.
- Calibration updates affect new readings only; historic raw/corrected values preserve the coefficients and status used when they were ingested.

## 7. Scale-up path

The current pilot path is HTTPS batch ingestion straight into FastAPI and PostgreSQL. Keep that for the prototype. When fleet size or network reliability calls for a message broker, provision each device as an AWS IoT Thing with a unique X.509 certificate and a least-privilege IoT policy. Send MQTT messages to an IoT Rule, then SQS/Lambda or another durable adapter that validates the Thing identity and forwards batches into the same backend service. Do not expose the Lightsail database directly to devices.

This package does not create AWS resources or deploy itself. You must create the Lightsail instance, attach a static IP, configure DNS/firewall and provide a real PostgreSQL URL in your AWS account.
