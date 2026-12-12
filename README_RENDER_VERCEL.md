# UrbanSaarthi · Vercel frontend / Render alternative

This document is retained as an optional Render deployment path from the earlier prototype stage. The recommended deployment for the current Wi-Fi device onboarding system is AWS Lightsail + Vercel; see `backend/docs/AWS_LIGHTSAIL_DEPLOYMENT.md`.

## Project layout

- `backend/` — FastAPI API, SQLAlchemy/Alembic, mobile telemetry and decision-intelligence endpoints, Render Dockerfile, ESP32 firmware and deployment notes.
- `frontend/` — existing Vite/React UI, preserved styles, new Mobile Sensor Network workspace, and route-profile / mobile-exposure UI.
- `render.yaml` — Render Blueprint for the API and managed PostgreSQL database.

## 1. Deploy the backend on Render

1. Push this complete package to a Git repository (keep `render.yaml` at the repository root).
2. In Render, choose **New → Blueprint** and connect the repository. Render will read `render.yaml` and create the API web service and PostgreSQL database.
3. During Blueprint setup, provide these secret/config values:
   - `CORS_ORIGINS`: the exact Vercel frontend URL, for example `https://your-project.vercel.app`. Add a comma-separated list if you use more than one Vercel domain. Do not use `*`.
   - `IOT_ADMIN_KEY`: a long random secret (at least 32 random bytes). This authorizes device provisioning and sensitive-asset registration.
4. Wait for the first deploy and database migrations. The backend startup command applies `alembic upgrade heads` before starting Uvicorn.
5. Verify:
   - `https://YOUR-RENDER-SERVICE.onrender.com/healthz`
   - `https://YOUR-RENDER-SERVICE.onrender.com/readyz`
   - `https://YOUR-RENDER-SERVICE.onrender.com/api/v1/mobile-intelligence/overview`

The Blueprint uses Render's `1c-2g` web plan and `0.5c-1g` PostgreSQL plan to avoid the memory constraints of a sleeping/free API for a live telemetry prototype. These are paid Render plans; you can change them in the Blueprint if your demo requirements and budget differ. Render plan IDs can change over time; the included values match the current Render compute-plan documentation.

## 2. Deploy the frontend on Vercel

1. Import the same Git repository in Vercel.
2. Set **Root Directory** to `frontend`.
3. Framework preset: **Vite**. Build command: `npm run build`. Output directory: `dist`.
4. Add this Vercel environment variable for Production (and Preview if required):

   `VITE_API_URL=https://YOUR-RENDER-SERVICE.onrender.com/api/v1`

5. Deploy. The included `frontend/vercel.json` handles SPA route fallback.
6. Copy the deployed Vercel origin into Render's `CORS_ORIGINS` environment variable and redeploy the API if you add or change the domain.

The frontend does not contain the database URL, IoT admin secret, Wi-Fi passwords, or device keys.

## 3. Provision and connect an ESP32 device

1. Open Authority → IoT sensor network.
2. Select **Register device** and enter the server-side `IOT_ADMIN_KEY`.
3. Enter the exact device ID flashed into that unit, vehicle ID/type, sensor and five-second sample interval.
4. Copy the returned one-time `claim_code`; it expires after seven days by default. The device's own API key is generated locally during pairing and is never shown to the user.
5. Build/flash the firmware in `hardware/` once per physical device. The manufacturer sets a unique `US_DEVICE_ID`, a unique `US_SETUP_AP_PASSWORD`, the deployed HTTPS `US_API_BASE_URL`, and the server's trusted root CA in `hardware/src/secrets.h`.
6. Give the device owner only the setup Wi-Fi password printed on the device label and the one-time claim code. They connect to `UrbanSaarthi-<last-six-device-id>`, open `http://192.168.4.1`, and enter the target Wi-Fi SSID/password plus claim code.
7. The node joins the target network, claims itself over HTTPS and starts sending five-second GNSS/PM samples in fifteen-second batches.

The owner does not need the sketch, Arduino IDE, an API key, or an UrbanSaarthi account. The portal is a password-protected configuration network, not a hidden backdoor. Normal WPA/WPA2 networks and phone hotspots are supported. Browser-based hotspot login pages and enterprise 802.1X networks may need a phone hotspot or separate supported router.

The firmware stores queued readings in LittleFS and retries them when connectivity returns. The backend accepts valid backfilled readings up to the configured backfill window, ignores duplicate sequence numbers and marks stale/uncertain data. The queue is bounded (2 MiB in this prototype), so extremely long outages require larger storage or periodic network access.

## 4. What is now connected in the UI

Authority → **IoT sensor network**:

- Live fleet status and last-known device positions.
- Authority-controlled registration with one-time Wi-Fi claim codes and per-device authentication.
- ESP32 HTTPS batch endpoint and downloadable firmware.
- PM2.5 grid observations and mobile hotspot screening.
- Coverage gaps, suggested sensor-vehicle passes, and sensitive-asset exposure around schools / hospitals.
- Seven-day hotspot intervention evaluation with acknowledge / resolve workflow.

Citizen → **Plan a trip**:

- Fastest, Balanced and Cleanest route preferences are sent to the backend.
- Journey profile can be set to General, School bus, Ambulance, Pedestrian or Delivery fleet.
- School-bus and pedestrian profiles apply stronger pollution weighting when comparable mobile data exists.
- Ambulance journeys prioritize fastest mapped travel time; air quality remains secondary.
- Each route shows measured PM2.5, coverage and confidence only when recent mobile observations cover it. Unmonitored roads are not labelled clean.

## 5. Data and operational caveats

- Five-second PM2.5 / PM10 readings are particulate concentrations in µg/m³, not official CPCB AQI. The UI labels them accordingly.
- Mobile route exposure is indicative, not personal dosimetry or a health prediction. Calibration/co-location against reference stations is required before making public or regulatory claims.
- Coverage gaps mean "not monitored", not "clean air".
- Intervention tasks are recommendations for human review. They do not automatically dispatch vehicles or control signals.
- A toy vehicle prototype demonstrates the ingestion and decision pipeline; it does not establish city-wide sensor coverage.

## 6. Local development

Backend (from `backend/`):

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
alembic upgrade heads
python scripts/seed_demo.py
uvicorn app.main:app --reload
```

Frontend (from `frontend/`):

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Set `VITE_API_URL=http://127.0.0.1:8000/api/v1` in `frontend/.env.local` for local development.

## Deployment references

- AWS Lightsail instances: https://docs.aws.amazon.com/lightsail/latest/userguide/
- Lightsail static IPs: https://docs.aws.amazon.com/lightsail/latest/userguide/lightsail-create-static-ip.html
- Lightsail instance firewall: https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-firewall-rules-reference.html
- Render Blueprint specification: https://render.com/docs/blueprint-spec
- Vercel Vite deployments: https://vercel.com/docs/frameworks/frontend/vite
