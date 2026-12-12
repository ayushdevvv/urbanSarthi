# UrbanSaarthi mobile node: Wi-Fi setup and enrollment

## What the device does

This is **not a hidden backdoor**. It is a password-protected ESP32 SoftAP + captive configuration portal. On first boot, the node advertises a private setup Wi-Fi network named `UrbanSaarthi-<last-six-of-device-id>`. The user connects a phone/laptop to that network and opens the local setup page at `http://192.168.4.1` if the operating system does not open it automatically.

The setup page collects:

1. The destination Wi-Fi SSID (the network name) and password/passphrase (the normal router or phone hotspot credentials). Standard home/phone Wi-Fi does not have a separate username field.
2. The one-time device claim code issued by the UrbanSaarthi Authority dashboard.

The ESP32 joins the destination network, creates a random device API key locally, saves it to ESP32 NVS, and sends its hash registration over HTTPS. The server stores only the hash of that device key. It then uploads batches to `POST /api/v1/mobile-intelligence/telemetry/batch` using `X-Device-ID` and `X-Device-Key`.

## Security model

- Authority staff pre-register each device using the server-side `IOT_ADMIN_KEY`.
- The claim code is high entropy, expires after seven days by default, and can be used only once.
- The device generates its API key locally; the server stores only a SHA-256 hash.
- The claim endpoint is public on the internet, but it is not anonymous: a valid one-time code and a device-generated key are required.
- Every telemetry upload requires that device's individual key. Do not expose `IOT_ADMIN_KEY` to the device owner or place it in firmware or Vercel variables.
- The local setup AP is WPA2 protected by a **unique per-device password**. Print that password on the device label/QR. Do not use one shared factory password across a fleet.
- Public uploads use HTTPS with server certificate verification. Do not switch TLS verification off.

## Hardware build

The supplied PlatformIO project expects:

- ESP32 DevKit (classic ESP32-WROOM; check UART pins for your board)
- Plantower PMS5003 on UART2: PMS TX → GPIO16, PMS RX → GPIO17 (RX only is usually sufficient)
- UART GPS/GNSS on UART1: GPS TX → GPIO26, GPS RX → GPIO27
- Optional Wi-Fi reset button between GPIO32 and GND (hold while powering on to reopen the setup portal)
- Optional temperature/humidity sensor is reserved in the telemetry schema; the example firmware sends `null` until one is wired and calibrated.

Install PlatformIO, copy `hardware/secrets.example.h` to `hardware/src/secrets.h`, edit the per-device values, then run `pio run -d hardware` and `pio run -d hardware -t upload`. With Arduino IDE, copy the example to `hardware/secrets.h` beside the `.ino` file and open the sketch from that folder.

`US_DEVICE_ID` must exactly match the device ID registered in the Authority dashboard. Use a unique value per physical node. `US_SETUP_AP_PASSWORD` must be unique per unit and at least 12 characters. `US_API_BASE_URL` must point to the deployed HTTPS API base, ending in `/api/v1/mobile-intelligence`. The sample header includes the public Let’s Encrypt ISRG Root X1/X2 trust anchors used by the supplied Caddy HTTPS setup; replace them only if you use a different certificate authority. The sample header deliberately contains device-specific placeholders and must be edited before flashing a field device.

## End-user setup

1. Power the device.
2. On a phone, open Wi-Fi and join the `UrbanSaarthi-...` network printed on the label; enter the unique setup AP password on the label.
3. Open the captive portal (usually automatic) or visit `http://192.168.4.1`.
4. Choose the user's normal Wi-Fi network, enter its password, paste the one-time claim code supplied by the authority and press Save.
5. The node joins the internet, claims itself, synchronizes its clock, and begins five-second sensing. It uploads batches approximately every fifteen seconds.
6. The owner may later hold the dedicated GPIO32 config button (wired to GND) while powering on to reopen the Wi-Fi portal without erasing the device identity. If the authority has rotated the claim code, enter that new code in the same portal; the node creates a fresh device key.

The owner does **not** need the Arduino sketch, source code, API key, or an UrbanSaarthi account. They only need the device's setup AP password, their Wi-Fi network name/password, and the one-time claim code from the authority.

## Wi-Fi compatibility limits

Normal WPA/WPA2 Personal networks and phone hotspots are supported. If an organization asks for a separate Wi-Fi username and password, it may be using WPA-Enterprise/802.1X; a network that requires a browser-based captive login page, SMS click-through, paid portal, or enterprise 802.1X username/certificate authentication is not guaranteed to work with this headless Wi-Fi client. For those networks, use a phone hotspot or a supported LTE router/modem; do not assume entering the Wi-Fi password alone bypasses a separate web login page.

## Offline synchronization

The firmware writes each valid five-second geotagged sample to a LittleFS newline-delimited queue before upload. It batches queued records, keeps the queue when HTTPS/network upload fails, and removes the transmitted prefix only after an HTTP success response. Sequence numbers are persisted in NVS and the backend ignores duplicate retries. The queue is bounded to 2 MiB in this prototype; the firmware stops appending and preserves existing queued records when full. This is not infinite storage—long outages require periodic network access or larger external storage.

The server accepts backfilled records up to `MOBILE_TELEMETRY_MAX_BACKFILL_DAYS` (default 30). It checks timestamps, coordinates and pollutant ranges and labels suspect readings. Mobile PM concentrations are not official CPCB AQI values.

## Backend endpoints

- `POST /api/v1/mobile-intelligence/devices/provision` — authority-only registration; returns one-time `claim_code`.
- `POST /api/v1/mobile-intelligence/devices/claim` — public one-time claim from the local setup portal.
- `POST /api/v1/mobile-intelligence/telemetry/batch` — authenticated device telemetry.
- `GET /api/v1/mobile-intelligence/vehicles`, `/heatmap`, `/hotspots`, `/coverage` — authority mobile-intelligence views.
- Existing route planning uses mobile telemetry when fresh, route geometry and coverage are available. Fastest stays time-first; Cleanest prioritizes measured route exposure; ambulance profile stays fastest-first. Unmonitored roads are not assumed clean.

## Lightsail deployment

Recommended for the first release: one Ubuntu Lightsail instance running Docker Compose (FastAPI + Caddy) and a PostgreSQL database. Put a domain's A record on the Lightsail static IP; expose only 80/443 publicly, keep SSH 22 restricted to your own IP, and do not expose PostgreSQL to the internet. The container entrypoint runs Alembic migrations before starting Uvicorn. Keep `IOT_ADMIN_KEY`, `DATABASE_URL`, and all provider keys in the server `.env`, not in frontend code.
