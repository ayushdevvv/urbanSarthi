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

Set the frontend's backend base URL to `https://api.yourdomain.com` and redeploy the frontend. Add the exact deployed frontend origin to `CORS_ORIGINS`, with no trailing slash. No frontend source changes are included in this backend-only package.

## 5. Provision and connect the prototype node

The device provisioning key is separate from citizen/demo API access:

```http
POST https://api.yourdomain.com/api/v1/mobile-intelligence/devices/provision
X-IoT-Admin-Key: <IOT_ADMIN_KEY>
Content-Type: application/json

{
  "device_id": "US_BUS_001",
  "vehicle_id": "DEMO_BUS_001",
  "vehicle_type": "test_vehicle",
  "sensor_model": "PMS5003",
  "sampling_interval_seconds": 5
}
```

Copy the returned `credentials.device_key` into the ESP32 firmware once. The backend stores only its SHA-256 hash. The provided Wi-Fi firmware keeps an offline LittleFS queue and retries uploads. For a public internet endpoint, set firmware TLS on and install the trusted CA chain; do not send the device key over public HTTP.

The prototype firmware uses Wi-Fi as the available demo uplink. For moving buses away from depot access points, use LTE/4G as the primary production uplink. Use Bluetooth for setup/diagnostics only.

## 6. Database and operational safety

- Back up PostgreSQL before every production migration. The new IoT migration is additive; it creates five new tables and does not delete existing trip, traffic or AQI data.
- Configure automated backups and test a restore before the pilot.
- Restrict the database's network access to the API host and require TLS for the database connection where supported.
- Monitor `docker compose ... logs`, `/readyz`, fleet online/offline status and telemetry freshness.
- Rotate a compromised node key through `POST /api/v1/mobile-intelligence/devices/{device_id}/rotate-key`.
- Calibration updates affect new readings only; historic raw/corrected values preserve the coefficients and status used when they were ingested.

## 7. Scale-up path

The current pilot path is HTTPS batch ingestion straight into FastAPI and PostgreSQL. Keep that for the prototype. When fleet size or network reliability calls for a message broker, provision each device as an AWS IoT Thing with a unique X.509 certificate and a least-privilege IoT policy. Send MQTT messages to an IoT Rule, then SQS/Lambda or another durable adapter that validates the Thing identity and forwards batches into the same backend service. Do not expose the Lightsail database directly to devices.

This release does not claim to have created AWS resources, uploaded the application, registered IoT certificates or enabled MQTT. Those steps happen in your AWS account during deployment.
