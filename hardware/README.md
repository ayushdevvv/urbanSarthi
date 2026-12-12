# ESP32 mobile node firmware

1. Register the device in Authority → IoT Sensor Network and copy its one-time claim code.
2. In Windows PowerShell, run `./hardware/setup-device.ps1` from the repository root; enter the same device ID, a unique 12+ character setup AP password and your deployed HTTPS API URL.
3. Install PlatformIO, then run `pio run -d hardware` and `pio run -d hardware -t upload`.
4. Print the `US_SETUP_AP_PASSWORD` you chose on that device's private label/QR and share it only with the owner, together with the one-time claim code.
5. Owner joins `UrbanSaarthi-<last-six-device-id>`, opens `http://192.168.4.1`, and enters the owner's router/hotspot SSID/password and the claim code.

The project includes Let's Encrypt ISRG Root X1/X2 trust anchors to verify Caddy TLS. If you replace Caddy/Let's Encrypt with another certificate provider, replace the PEM bundle in the generated `secrets.h` with that provider's trusted root certificate(s).

Hardware pin defaults are documented in `docs/WIFI_DEVICE_PROVISIONING.md`. Check them against the exact ESP32 board before powering the sensor modules.
