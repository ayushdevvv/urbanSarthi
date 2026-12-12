# Wi-Fi provisioning release changes

- Added password-protected ESP32 SoftAP captive configuration with dynamic SSID/password entry and one-time claim-code field.
- Added authority device registration response containing a high-entropy one-time claim code, plus public device claim endpoint.
- ESP32 generates a 256-bit API key locally, persists it to NVS before claiming, and can safely retry a claim after a lost HTTP response.
- Added claim expiry, one-time claim enforcement, idempotent retries and authority re-enrollment/claim rotation.
- Added a per-device setup AP password template and Windows PowerShell `hardware/setup-device.ps1` helper.
- Added HTTPS root trust bundle for the bundled Caddy / Let's Encrypt deployment; firmware refuses to upload when TLS CA configuration is missing.
- Added LittleFS offline queue, persisted sample sequence numbers, periodic batched upload and duplicate-safe server ingestion.
- Retained the authority mobile sensor-network workspaces and mobile pollution exposure route decisions from the previous integration.
- Added AWS Lightsail deployment and device-owner Wi-Fi setup documentation.
