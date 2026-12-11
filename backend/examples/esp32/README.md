# ESP32 mobile air node (Wi-Fi prototype)

This sketch is the device-side example for the backend's `POST /api/v1/mobile-intelligence/telemetry/batch` endpoint. It samples a PMS5003 and GNSS receiver every five seconds, persists timestamped readings to LittleFS, and retries batches of up to 20 after Wi-Fi connectivity returns.

## Hardware / libraries

- ESP32 development board
- PMS5003 particulate sensor (UART, 9600 baud)
- UART GNSS/GPS module (9600 baud)
- ArduinoJson 6.x
- TinyGPSPlus

The default UART pins in the sketch are PMS5003 RX/TX `16/17` and GPS RX/TX `26/27`. Verify these against the exact ESP32 board and avoid pins reserved by the board's flash/PSRAM or connected peripherals. Share ground between modules. Supply the PMS5003 from its specified stable power rail, not from a weak 3.3V GPIO pin.

## First connection

1. Start the backend and copy `.env.example` to `.env`.
2. Set a long random `IOT_ADMIN_KEY` in the backend environment and restart the API.
3. Provision one prototype device:

```http
POST /api/v1/mobile-intelligence/devices/provision
X-IoT-Admin-Key: <IOT_ADMIN_KEY>
Content-Type: application/json

{"device_id":"US_BUS_001","vehicle_id":"DEMO_BUS_001","vehicle_type":"test_vehicle","sensor_model":"PMS5003","sampling_interval_seconds":5}
```

4. Copy the returned `credentials.device_key` once. The server stores only a SHA-256 hash, so the original key cannot be retrieved later. Rotate the key if it is lost.
5. Set `WIFI_SSID`, `WIFI_PASSWORD`, `API_URL`, `DEVICE_ID`, and `DEVICE_KEY` at the top of the sketch.
6. Upload and open Serial Monitor at 115200 baud. Wait for a GPS fix. Readings without a valid location or reliable timestamp are intentionally not uploaded.

For bench-only packet tests with no GPS lock, set `USE_FIXED_GPS_FOR_BENCH_TEST = true`. The fixed coordinates are synthetic test coordinates and must not be represented as a moving live vehicle track.

## Connectivity and offline behavior

- The prototype uses Wi-Fi because that is the hardware available for the finale demonstration.
- Samples are written to `/queue.ndjson` before upload. A failed request leaves the queue intact; retries resume when Wi-Fi returns.
- Sequence numbers persist in ESP32 NVS and make re-sent batches idempotent at the backend.
- The queue has a configured 2 MiB safety cap. If it fills, the sketch stops appending rather than silently deleting stored measurements. Monitor Serial output and clear only after a successful sync.
- For a moving vehicle outside depot Wi-Fi range, use LTE/4G for the production device. Bluetooth is appropriate for local setup/diagnostics, not for cloud telemetry.

## TLS

The sketch defaults to plain HTTP for a trusted LAN-only prototype. Do not expose that configuration to the public internet: the device key would be transmitted without transport encryption. Before a public pilot, set `USE_TLS = true`, add the trusted CA certificate for the API hostname to `SERVER_ROOT_CA`, and use an `https://` API URL. Never use `setInsecure()` for deployment.

## Sensor interpretation

PMS5003 values are stored as raw PM2.5/PM10 concentrations in µg/m³. They are not converted to CPCB AQI by this endpoint. Validate airflow, weather protection, mounting away from the vehicle exhaust, humidity effects, and co-location calibration against a reference instrument before using readings for public-health claims or operational enforcement.
