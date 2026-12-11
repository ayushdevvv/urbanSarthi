/*
 * UrbanSaarthi Mobile Air Node - Wi-Fi prototype firmware for Render HTTPS API
 *
 * Hardware expected:
 *   - ESP32 development board
 *   - PMS5003 particulate sensor (UART, 9600 baud)
 *   - UART GNSS/GPS receiver (9600 baud, NMEA)
 *
 * Sampling: 5 seconds. Upload: batches of up to 20 measurements.
 * Offline: newline-delimited JSON is persisted in LittleFS and retried later.
 * Production: use HTTPS with the server's trusted CA certificate, or move to
 * AWS IoT Core MQTT/X.509 once the cloud integration phase is enabled.
 *
 * Install Arduino libraries: ArduinoJson 6.x and TinyGPSPlus.
 * Verify UART pins against the exact ESP32 board before wiring.
 */
#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <TinyGPSPlus.h>
#include <time.h>

// --------------------------- DEVICE CONFIG ---------------------------
static const char *WIFI_SSID = "REPLACE_WIFI_SSID";
static const char *WIFI_PASSWORD = "REPLACE_WIFI_PASSWORD";
static const char *API_URL = "https://YOUR-RENDER-SERVICE.onrender.com/api/v1/mobile-intelligence/telemetry/batch";
static const char *DEVICE_ID = "REPLACE_WITH_PROVISIONED_DEVICE_ID";
static const char *DEVICE_KEY = "PASTE_ONE_TIME_DEVICE_KEY_HERE";
static const char *FIRMWARE_VERSION = "esp32-wifi-prototype-0.1.0";

// Keep false only for a trusted local-network prototype. Never send device
// credentials over public/plain HTTP. For deployment, switch true and paste
// the correct CA chain for your API hostname below.
static constexpr bool USE_TLS = true;
static const char *SERVER_ROOT_CA = R"PEM(
-----BEGIN CERTIFICATE-----
PASTE_TRUSTED_SERVER_ROOT_CA_HERE
-----END CERTIFICATE-----
)PEM";

// Bench mode is only for testing the packet pipeline without a GPS fix.
// Keep false when demonstrating a moving physical prototype.
static constexpr bool USE_FIXED_GPS_FOR_BENCH_TEST = false;
static constexpr double BENCH_LATITUDE = 26.8467;
static constexpr double BENCH_LONGITUDE = 80.9462;

static constexpr int PMS_RX_PIN = 16;  // ESP32 RX2 <- PMS5003 TX
static constexpr int PMS_TX_PIN = 17;  // ESP32 TX2 -> PMS5003 RX (optional)
static constexpr int GPS_RX_PIN = 26;  // ESP32 RX1 <- GPS TX
static constexpr int GPS_TX_PIN = 27;  // ESP32 TX1 -> GPS RX (optional)
static constexpr uint32_t SAMPLE_INTERVAL_MS = 5000;
static constexpr uint32_t UPLOAD_INTERVAL_MS = 15000;
static constexpr uint32_t WIFI_RETRY_INTERVAL_MS = 10000;
static constexpr size_t MAX_BATCH_READINGS = 20;
static constexpr size_t MAX_QUEUE_BYTES = 2 * 1024 * 1024;

// ------------------------------- STATE -------------------------------
HardwareSerial PmsSerial(2);
HardwareSerial GpsSerial(1);
TinyGPSPlus gps;
Preferences preferences;
uint32_t nextSequence = 0;
uint32_t lastSampleMs = 0;
uint32_t lastUploadMs = 0;
uint32_t lastWifiAttemptMs = 0;
uint32_t lastPmsFrameMs = 0;
float latestPm25 = 0;
float latestPm10 = 0;
bool hasPmsReading = false;

// ------------------------------ HELPERS ------------------------------
void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  const uint32_t now = millis();
  if (now - lastWifiAttemptMs < WIFI_RETRY_INTERVAL_MS) return;
  lastWifiAttemptMs = now;
  Serial.printf("Wi-Fi connecting to %s\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

bool readPmsFrame() {
  bool updated = false;
  while (PmsSerial.available() >= 32) {
    if (PmsSerial.peek() != 0x42) {
      PmsSerial.read();
      continue;
    }
    uint8_t frame[32];
    const size_t bytes = PmsSerial.readBytes(frame, sizeof(frame));
    if (bytes != sizeof(frame) || frame[0] != 0x42 || frame[1] != 0x4D) continue;
    uint16_t checksum = 0;
    for (int i = 0; i < 30; ++i) checksum += frame[i];
    const uint16_t receivedChecksum = (static_cast<uint16_t>(frame[30]) << 8) | frame[31];
    if (checksum != receivedChecksum) continue;

    // Atmospheric/environmental values (µg/m³), not CF=1 values.
    latestPm25 = static_cast<float>((frame[12] << 8) | frame[13]);
    latestPm10 = static_cast<float>((frame[14] << 8) | frame[15]);
    hasPmsReading = true;
    lastPmsFrameMs = millis();
    updated = true;
  }
  return updated;
}

bool currentLocation(double &latitude, double &longitude, double &speedKmph) {
  if (USE_FIXED_GPS_FOR_BENCH_TEST) {
    latitude = BENCH_LATITUDE;
    longitude = BENCH_LONGITUDE;
    speedKmph = 0;
    return true;
  }
  if (!gps.location.isValid() || gps.location.age() > 10000) return false;
  latitude = gps.location.lat();
  longitude = gps.location.lng();
  speedKmph = gps.speed.isValid() ? gps.speed.kmph() : 0;
  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

String observationTimestamp() {
  struct tm timeInfo = {};
  if (gps.date.isValid() && gps.time.isValid()) {
    timeInfo.tm_year = gps.date.year() - 1900;
    timeInfo.tm_mon = gps.date.month() - 1;
    timeInfo.tm_mday = gps.date.day();
    timeInfo.tm_hour = gps.time.hour();
    timeInfo.tm_min = gps.time.minute();
    timeInfo.tm_sec = gps.time.second();
    const time_t epoch = mktime(&timeInfo);  // TZ is explicitly set to UTC.
    if (epoch > 1700000000) {
      char output[25];
      strftime(output, sizeof(output), "%Y-%m-%dT%H:%M:%SZ", gmtime(&epoch));
      return String(output);
    }
  }

  const time_t epoch = time(nullptr);
  if (epoch > 1700000000) {
    char output[25];
    strftime(output, sizeof(output), "%Y-%m-%dT%H:%M:%SZ", gmtime(&epoch));
    return String(output);
  }
  return String();  // Do not upload samples with invented timestamps.
}

bool appendOfflineSample(double latitude, double longitude, double speedKmph) {
  const String observedAt = observationTimestamp();
  if (observedAt.length() == 0) {
    Serial.println("No valid GPS/NTP clock yet; sample skipped rather than timestamped incorrectly.");
    return false;
  }

  File current = LittleFS.open("/queue.ndjson", FILE_APPEND);
  if (!current) {
    Serial.println("Could not open offline queue for append.");
    return false;
  }
  if (current.size() >= MAX_QUEUE_BYTES) {
    current.close();
    Serial.println("Offline queue reached its configured 2 MiB limit; retaining existing data.");
    return false;
  }

  StaticJsonDocument<512> sample;
  sample["sequence_number"] = ++nextSequence;
  preferences.putUInt("sequence", nextSequence);
  sample["observed_at"] = observedAt;
  sample["latitude"] = latitude;
  sample["longitude"] = longitude;
  sample["pm25"] = latestPm25;
  sample["pm10"] = latestPm10;
  sample["speed_kmph"] = speedKmph;
  sample["signal_rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0;
  sample["temperature_c"] = nullptr;  // Add a calibrated temperature/RH sensor when installed.
  sample["humidity_percent"] = nullptr;
  sample["battery_voltage"] = nullptr;  // Add a protected voltage divider if required.

  serializeJson(sample, current);
  current.println();
  current.close();
  Serial.printf("Queued #%lu  PM2.5 %.1f  PM10 %.1f  (%.5f, %.5f)\n",
                static_cast<unsigned long>(nextSequence), latestPm25, latestPm10, latitude, longitude);
  return true;
}

bool sendBatch(const String &payload) {
  HTTPClient http;
  int statusCode = -1;
  String responseBody;

  if (USE_TLS) {
    if (String(SERVER_ROOT_CA).indexOf("PASTE_TRUSTED") >= 0) {
      Serial.println("TLS enabled but SERVER_ROOT_CA is still a placeholder; refusing to send.");
      return false;
    }
    WiFiClientSecure secureClient;
    secureClient.setCACert(SERVER_ROOT_CA);
    if (!http.begin(secureClient, API_URL)) return false;
    http.setTimeout(10000);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-ID", DEVICE_ID);
    http.addHeader("X-Device-Key", DEVICE_KEY);
    statusCode = http.POST(payload);
    responseBody = http.getString();
    http.end();
  } else {
    WiFiClient plainClient;
    if (!http.begin(plainClient, API_URL)) return false;
    http.setTimeout(10000);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-ID", DEVICE_ID);
    http.addHeader("X-Device-Key", DEVICE_KEY);
    statusCode = http.POST(payload);
    responseBody = http.getString();
    http.end();
  }

  Serial.printf("Telemetry upload returned HTTP %d\n", statusCode);
  if (statusCode >= 200 && statusCode < 300) {
    Serial.println(responseBody);
    return true;  // HTTP 202 means the server processed this batch, including rejections/duplicates.
  }
  return false;
}

void removeUploadedQueuePrefix(size_t recordsToRemove) {
  File source = LittleFS.open("/queue.ndjson", FILE_READ);
  if (!source) return;
  File temporary = LittleFS.open("/queue.tmp", FILE_WRITE);
  if (!temporary) {
    source.close();
    return;
  }

  size_t skipped = 0;
  while (source.available()) {
    String line = source.readStringUntil('\n');
    if (line.length() == 0) continue;
    if (skipped < recordsToRemove) {
      ++skipped;
    } else {
      temporary.println(line);
    }
  }
  source.close();
  temporary.close();
  LittleFS.remove("/queue.ndjson");
  LittleFS.rename("/queue.tmp", "/queue.ndjson");
}

void flushOfflineQueue() {
  if (WiFi.status() != WL_CONNECTED) return;
  File queue = LittleFS.open("/queue.ndjson", FILE_READ);
  if (!queue || queue.size() == 0) {
    if (queue) queue.close();
    return;
  }

  DynamicJsonDocument batch(20 * 512 + 1024);
  batch["firmware_version"] = FIRMWARE_VERSION;
  batch["batch_id"] = String(DEVICE_ID) + "-" + String(millis());
  JsonArray readings = batch.createNestedArray("readings");
  size_t count = 0;
  while (queue.available() && count < MAX_BATCH_READINGS) {
    String line = queue.readStringUntil('\n');
    if (line.length() == 0) continue;
    DynamicJsonDocument row(512);
    const DeserializationError error = deserializeJson(row, line);
    if (error) {
      Serial.printf("Skipping malformed local queue line: %s\n", error.c_str());
      ++count;  // Corrupt record cannot block valid records behind it.
      continue;
    }
    readings.add(row.as<JsonVariantConst>());
    ++count;
  }
  queue.close();
  if (readings.size() == 0) {
    removeUploadedQueuePrefix(count);
    return;
  }

  String payload;
  serializeJson(batch, payload);
  if (sendBatch(payload)) {
    removeUploadedQueuePrefix(count);
    Serial.printf("Uploaded and removed %u queued readings.\n", static_cast<unsigned>(count));
  } else {
    Serial.println("Upload failed; queued readings are preserved for retry.");
  }
}

// -------------------------------- SETUP -------------------------------
void setup() {
  Serial.begin(115200);
  delay(300);
  setenv("TZ", "UTC0", 1);
  tzset();

  PmsSerial.begin(9600, SERIAL_8N1, PMS_RX_PIN, PMS_TX_PIN);
  GpsSerial.begin(9600, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);

  preferences.begin("urbansaarthi", false);
  const bool filesystemWasInitialized = preferences.getBool("fs_ready", false);
  if (!LittleFS.begin(false)) {
    if (!filesystemWasInitialized && LittleFS.format() && LittleFS.begin(false)) {
      // Format only on first provisioning. A later mount failure must not wipe
      // a queue that may contain unsynchronized field measurements.
      preferences.putBool("fs_ready", true);
    } else {
      Serial.println("LittleFS mount failed; not formatting because queued data may exist.");
    }
  } else {
    preferences.putBool("fs_ready", true);
  }
  nextSequence = preferences.getUInt("sequence", 0);

  WiFi.setAutoReconnect(true);
  connectWiFi();
  lastSampleMs = millis();
  lastUploadMs = millis();
}

// -------------------------------- LOOP --------------------------------
void loop() {
  while (GpsSerial.available()) gps.encode(GpsSerial.read());
  readPmsFrame();
  connectWiFi();

  if (WiFi.status() == WL_CONNECTED) {
    static bool ntpStarted = false;
    if (!ntpStarted) {
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      ntpStarted = true;
    }
  }

  const uint32_t now = millis();
  if (now - lastSampleMs >= SAMPLE_INTERVAL_MS) {
    lastSampleMs = now;
    if (!hasPmsReading || now - lastPmsFrameMs > 15000) {
      Serial.println("No fresh PMS5003 frame; skipping sample.");
    } else {
      double latitude = 0, longitude = 0, speedKmph = 0;
      if (currentLocation(latitude, longitude, speedKmph)) {
        appendOfflineSample(latitude, longitude, speedKmph);
      } else {
        Serial.println("Waiting for a valid GPS fix; sample is not geotagged or uploaded.");
      }
    }
  }

  if (now - lastUploadMs >= UPLOAD_INTERVAL_MS) {
    lastUploadMs = now;
    flushOfflineQueue();
  }
  delay(10);
}
