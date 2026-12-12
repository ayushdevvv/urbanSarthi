# Mobile Environmental Intelligence Network

UrbanSaarthi now accepts geotagged particulate measurements from moving sensor nodes and turns them into route, hotspot, sensitive-location and fleet-coverage decisions. It is an additive layer on the existing FastAPI / SQLAlchemy / PostgreSQL backend. The Vercel frontend is not part of this package.

## Operating model

```text
ESP32 + PMS5003 + GNSS
       │  5-second measurements; persist locally first
       │  Wi-Fi HTTPS batches in the prototype
       ▼
POST /api/v1/mobile-intelligence/telemetry/batch
       │  device-key auth, schema checks, duplicate suppression,
       │  timestamp checks, quality flags, calibration correction
       ▼
PostgreSQL
       ├── raw mobile_telemetry (audit / traceability)
       ├── mobile_grid_aggregates (15-minute grid cells)
       ├── mobile_devices (fleet heartbeat / last-known position)
       ├── sensitive_assets (schools, hospitals, transit hubs, etc.)
       └── mobile_interventions (authority investigation queue)
       │
       ├── /heatmap and /hotspots
       ├── /assets/impact and /coverage
       ├── /interventions
       └── /routing/plan (mobile PM2.5 exposure enrichment)
```

The ingestion endpoint expects PM2.5 and PM10 in µg/m³. It deliberately does **not** convert one five-second sensor reading into CPCB AQI. CPCB's published methodology uses pollutant sub-indices, health breakpoints and minimum averaging/data sufficiency rules; see [CPCB: How AQI is calculated](https://airquality.cpcb.gov.in/ccr_docs/How_AQI_Calculated.pdf). Mobile readings are exposed as measured concentration and route-exposure comparison indicators, not official AQI or regulatory measurements.

## API endpoints

All endpoints below are under `/api/v1/mobile-intelligence`.

| Endpoint | Purpose | Access |
|---|---|---|
| `POST /devices/provision` | Register a node and return its one-time device key | `X-IoT-Admin-Key` |
| `POST /telemetry/batch` | Upload 1–200 timestamped readings | `X-Device-ID`, `X-Device-Key` |
| `POST /devices/{device_id}/rotate-key` | Replace a lost/compromised key | `X-IoT-Admin-Key` |
| `PATCH /devices/{device_id}/calibration` | Store PM2.5/PM10 correction coefficients and calibration status | `X-IoT-Admin-Key` |
| `GET /overview` | Fleet, measurement and open-intervention summary | API access policy |
| `GET /vehicles` | Latest vehicle/node positions and online status | API access policy |
| `GET /heatmap?hours=2` | Recent PM2.5/PM10 by grid cell | API access policy |
| `GET /hotspots?hours=24` | Absolute screening threshold and local-spike ranking | API access policy |
| `GET /coverage?...bbox...` | Unobserved cells, sensitive-asset priority and nearest online vehicle suggestion | API access policy |
| `POST /assets` | Register school, hospital, eldercare, transit hub or public space | `X-IoT-Admin-Key` |
| `GET /assets/impact?hours=6` | Nearby measured exposure at registered assets | API access policy |
| `POST /interventions/evaluate?days=7` | Evaluate elevated/recurring cells and create/update authority review items | API access policy |
| `GET /interventions?status=open` | Read open authority investigation tasks | API access policy |
| `PATCH /interventions/{id}` | Acknowledge or resolve an investigation task | API access policy |

The existing application's archive uses a shared demo identity for several non-IoT routes. Device provisioning and telemetry have their own credentials, but this should still be treated as a **pilot/demo backend** until proper citizen, fleet-operator and authority authorization is enabled across the wider application. Do not expose unrestricted authority APIs as a production municipal service.

## Device registration and ingestion

Provision the device with a unique ID, vehicle association and sampling interval:

```http
POST /api/v1/mobile-intelligence/devices/provision
X-IoT-Admin-Key: <server-secret>
Content-Type: application/json

{
  "device_id": "US_BUS_001",
  "vehicle_id": "DEMO_BUS_001",
  "vehicle_type": "school_bus",
  "sensor_model": "PMS5003",
  "sampling_interval_seconds": 5,
  "calibration_status": "uncalibrated"
}
```

The response contains `credentials.claim_code` once. The code expires and is only used by the local Wi-Fi setup portal. The ESP32 generates its own random device key and sends the key during the HTTPS claim handshake; the backend stores only its SHA-256 hash. Repeated claims using the same local key are idempotent, so a lost HTTP response does not strand a device. Configure `IOT_ADMIN_KEY` on the server; without it, authority provisioning and management are disabled.

Upload a batch:

```http
POST /api/v1/mobile-intelligence/telemetry/batch
X-Device-ID: US_BUS_001
X-Device-Key: <one-time-device-key>
Content-Type: application/json

{
  "firmware_version": "esp32-wifi-prototype-0.1.0",
  "batch_id": "US_BUS_001-000042",
  "readings": [
    {
      "sequence_number": 42,
      "observed_at": "2026-12-11T11:30:05Z",
      "latitude": 26.8467,
      "longitude": 80.9462,
      "pm25": 42.5,
      "pm10": 68.2,
      "temperature_c": 29.4,
      "humidity_percent": 54.0,
      "speed_kmph": 18.2,
      "battery_voltage": 4.9,
      "signal_rssi": -61
    }
  ]
}
```

Use a monotonically increasing `sequence_number` per device and persist it across device restarts. Repeated sequence numbers are ignored. Readings up to `MOBILE_TELEMETRY_MAX_BACKFILL_DAYS` old can be synchronized after an offline period. A future timestamp beyond five minutes is rejected. Bad GPS fixes, extreme particle values, very high humidity and uncalibrated sensors are retained with quality flags; records below the quality threshold are not allowed into public aggregates or route estimates.

The ESP32 sketch in [`examples/esp32`](../examples/esp32/) implements the Wi-Fi proof-of-concept: sample every five seconds, save the JSON line to LittleFS, retry upload in batches of 20 when Wi-Fi returns. The backend supports offline synchronization; Wi-Fi is just the finale prototype uplink. A vehicle operating outside depot coverage needs LTE/4G for live uplink. Bluetooth should remain a local configuration/diagnostic path.

## What the backend does with each reading

1. **Device trust:** validates the device ID and one-time provisioned secret. Each device has a unique credential.
2. **Data quality:** validates coordinates, timestamp, particulate ranges and optional environmental fields. It records quality flags rather than silently deleting suspicious raw data.
3. **Calibration correction:** applies per-device slope and offset to PM2.5 / PM10. The raw input, corrected value and calibration status are all retained.
4. **Offline merge:** duplicate sequence numbers are ignored and delayed readings are retained with their original observation time. Older backfill does not move the live fleet marker backwards.
5. **Spatial aggregation:** eligible readings are grouped into approximately 0.001-degree cells and 15-minute windows. Heatmap cells show sample count, contributing devices, calibration share and freshness.
6. **Hotspot screening:** ranks cells above a configurable PM2.5 screening threshold and local comparison baseline. This creates review leads, not statutory exceedances.
7. **Route exposure:** samples actual candidate road geometries, estimates PM2.5 near each sample from recent mobile readings, and reports average/peak concentration, sensor coverage, calibration share and confidence.
8. **Decision support:** surfaces sensitive-location exposure, monitoring gaps and suggested inspection actions for human review.

## Routes that genuinely use measurements

The existing endpoint remains `POST /api/v1/routing/plan`. It now accepts `journey_profile`:

- `general`
- `school_bus`
- `ambulance`
- `pedestrian`
- `delivery_fleet`

`preference` remains `fastest`, `cleanest` or `balanced`.

Example school-bus route request:

```json
{
  "origin_latitude": 26.8467,
  "origin_longitude": 80.9462,
  "destination_latitude": 26.8650,
  "destination_longitude": 80.9750,
  "modes": ["driving"],
  "preference": "cleanest",
  "journey_profile": "school_bus"
}
```

The `cleanest` score uses PM2.5 measurements sampled near the road geometry when those recent readings cover the route. `balanced` combines journey time, pollution and CO₂ proxies; the school-bus and pedestrian profiles give pollution higher weight. The `fastest` option ranks travel time first. The `ambulance` profile always overrides another preference to `fastest`; it can still return pollution as contextual information, but pollution cannot outrank emergency travel time.

Each road route's `itinerary.mobile_air_quality_exposure` indicates:

- `average_pm25_ugm3` and `peak_sampled_pm25_ugm3`
- `estimated_exposure_ugm3_hours` (average concentration multiplied by journey duration; a comparison proxy, not personal dosimetry)
- `coverage_percent` and covered sample-point count
- `reference_calibrated_share_percent`
- `confidence` and latest observed time
- `official_aqi: false`

A route without enough recent mobile coverage is not presented as measured clean air. If the route geometry is unavailable, the existing planner may return a labelled distance/time estimate; the system does not draw a straight line and pretend that it is a road. Different route results require multiple genuinely distinct mapped road alternatives and adequate measurement coverage.

## Action services

### School and hospital protection

Register sensitive places through `POST /assets`. `GET /assets/impact` returns recent nearby PM measurements, peak observed concentration, calibration share, latest timestamp and a screening signal. It does not issue medical advice or claim personal exposure.

### Coverage intelligence

Call `GET /coverage` with all four bounding coordinates to find grid cells that have not been sampled inside the chosen zone. The service prioritizes cells near registered schools/hospitals and suggests the nearest currently online sensor vehicle when a location is available. It produces an advisory coverage mission; it never dispatches or controls a real vehicle.

### Intervention intelligence

Call `POST /interventions/evaluate` to evaluate daily readings. It creates/updates review items for persistent elevated cells or a high single-day spike. The recommended actions include road-dust inspection, idling/congestion review, repeat sensor pass and reference co-location. Operators can acknowledge or resolve the task through the intervention endpoints. No enforcement or signal operation is performed automatically.

## Configuration

| Variable | Default | Meaning |
|---|---:|---|
| `IOT_ADMIN_KEY` | empty | Required for provisioning, calibration and key rotation |
| `MOBILE_ROUTE_FRESH_MINUTES` | 90 | Maximum age used by live route exposure |
| `MOBILE_ROUTE_RADIUS_M` | 300 | Distance within which a reading contributes to route samples |
| `MOBILE_ROUTE_MAX_SAMPLES` | 20000 | Maximum recent telemetry records considered per route request |
| `MOBILE_PM25_ALERT_THRESHOLD` | 60 | Configurable investigation screening threshold in µg/m³ |
| `MOBILE_TELEMETRY_MAX_BACKFILL_DAYS` | 30 | Maximum accepted offline history window |
| `MOBILE_ALLOW_UNCALIBRATED_ROUTING` | true | Include uncalibrated readings with reduced confidence and warnings |
| `MOBILE_DEVICE_ONLINE_MINUTES` | 3 | Device heartbeat freshness threshold |

Run the migration with the repository's standard command:

```bash
alembic upgrade heads
```

See [AWS Lightsail deployment](AWS_LIGHTSAIL_DEPLOYMENT.md) for the backend deployment. See [Research notes](RESEARCH_NOTES.md) for why the design separates five-second mobile concentration from official AQI.
