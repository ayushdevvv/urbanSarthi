# ESP32 Wi-Fi provisioning firmware

The canonical PlatformIO firmware lives in `hardware/`. Use that folder rather than hard-coding Wi-Fi or API credentials.

1. Copy `hardware/secrets.example.h` to `hardware/src/secrets.h`.
2. Set a unique `US_DEVICE_ID`, unique `US_SETUP_AP_PASSWORD`, the deployed HTTPS `US_API_BASE_URL`, and the trusted CA PEM.
3. Register the same `US_DEVICE_ID` in Authority → IoT sensor network, then share the one-time claim code with the device owner.
4. Build/upload with PlatformIO: `pio run -d hardware`, then `pio run -d hardware -t upload`.
5. The owner joins `UrbanSaarthi-<last-six-device-id>` using the label's setup password, opens `http://192.168.4.1`, and enters their Wi-Fi SSID/password plus the claim code.

The device creates and persists its own device API key. No source-code edit or API-key copy is required from the owner. Sampling is every five seconds, upload batches are sent every fifteen seconds, and LittleFS retains samples during Wi-Fi loss.
