/*
 * UrbanSaarthi Mobile Environmental Node
 * ESP32 + PMS5003 + GNSS with password-protected SoftAP captive portal,
 * one-time server claim, HTTPS telemetry and LittleFS offline synchronization.
 *
 * First boot: connect a phone to UrbanSaarthi-<last 6 chars of DEVICE_ID>,
 * browse to http://192.168.4.1, enter destination Wi-Fi SSID/password and the
 * one-time claim code issued by the Authority dashboard.
 *
 * Owner does not need this source code or an API key. Firmware is flashed once
 * by the hardware integrator. See docs/WIFI_DEVICE_PROVISIONING.md.
 */
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiManager.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <TinyGPSPlus.h>
#include <esp_system.h>
#include <time.h>
#include <algorithm>
#include "secrets.h"

#ifndef US_DEVICE_ID
#error "Set a unique US_DEVICE_ID in hardware/src/secrets.h before building."
#endif
#ifndef US_SETUP_AP_PASSWORD
#error "Set a unique US_SETUP_AP_PASSWORD (8+ chars) in hardware/src/secrets.h before building."
#endif
#ifndef US_API_BASE_URL
#error "Set US_API_BASE_URL to the deployed HTTPS API base."
#endif
#ifndef US_ROOT_CA_PEM
#error "Set US_ROOT_CA_PEM to the trusted root CA PEM for your API host."
#endif

static constexpr char FIRMWARE_VERSION[] = "urbansaarthi-esp32-portal-1.0.0";
static constexpr uint32_t SAMPLE_INTERVAL_MS = 5000;
static constexpr uint32_t UPLOAD_INTERVAL_MS = 15000;
static constexpr uint32_t WIFI_RETRY_INTERVAL_MS = 10000;
static constexpr uint32_t MAX_BATCH_READINGS = 20;
static constexpr size_t MAX_QUEUE_BYTES = 2 * 1024 * 1024;
static constexpr int PMS_RX_PIN = 16;   // ESP32 RX2 <- PMS5003 TX
static constexpr int PMS_TX_PIN = 17;   // ESP32 TX2 -> PMS5003 RX (optional)
static constexpr int GPS_RX_PIN = 26;   // ESP32 RX1 <- GPS TX
static constexpr int GPS_TX_PIN = 27;   // ESP32 TX1 -> GPS RX (optional)
static constexpr int CONFIG_BUTTON_PIN = 32; // Hold a momentary button to GND during power-up to reopen Wi-Fi setup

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

String apiBase() {
  String value = String(US_API_BASE_URL);
  while (value.endsWith("/")) value.remove(value.length() - 1);
  return value;
}

String deviceId() { return String(US_DEVICE_ID); }

String setupSsid() {
  const String id = deviceId();
  return String("UrbanSaarthi-") + id.substring(id.length() > 6 ? id.length() - 6 : 0);
}

String newDeviceKey() {
  uint8_t randomBytes[32];
  esp_fill_random(randomBytes, sizeof(randomBytes));
  char encoded[65];
  for (size_t i = 0; i < sizeof(randomBytes); ++i) sprintf(encoded + i * 2, "%02x", randomBytes[i]);
  encoded[64] = '\0';
  return String(encoded);
}

String getOrCreateDeviceKey() {
  String value = preferences.getString("device_key", "");
  if (value.length() == 0) {
    value = newDeviceKey();
    // Persist before the claim HTTP request, so a retry after a lost response
    // submits the same key and the server can safely acknowledge it idempotently.
    preferences.putString("device_key", value);
  }
  return value;
}

bool tlsConfigured() {
  const String cert = String(US_ROOT_CA_PEM);
  return cert.indexOf("PASTE_") < 0 && cert.indexOf("BEGIN CERTIFICATE") >= 0;
}

int postHttpsJson(const String &url, const String &body, String &responseBody,
                  const String &deviceKey = "", bool telemetry = false) {
  if (!tlsConfigured()) {
    Serial.println("TLS CA is not configured. Refusing to send credentials over an unverified connection.");
    return -10;
  }
  WiFiClientSecure secureClient;
  secureClient.setCACert(US_ROOT_CA_PEM);
  HTTPClient http;
  http.setTimeout(12000);
  http.setReuse(false);
  if (!http.begin(secureClient, url)) return -11;
  http.addHeader("Content-Type", "application/json");
  if (telemetry) {
    http.addHeader("X-Device-ID", deviceId());
    http.addHeader("X-Device-Key", deviceKey);
  }
  const int status = http.POST(body);
  responseBody = http.getString();
  http.end();
  return status;
}

bool claimWithPortalCode(const String &claimCode) {
  if (claimCode.length() < 20) {
    Serial.println("No valid claim code entered. Reopen setup and enter the code from the Authority dashboard.");
    return false;
  }
  const String localKey = getOrCreateDeviceKey();
  StaticJsonDocument<384> document;
  document["device_id"] = deviceId();
  document["claim_code"] = claimCode;
  document["device_key"] = localKey;
  String body;
  serializeJson(document, body);
  String response;
  const int status = postHttpsJson(apiBase() + "/devices/claim", body, response);
  Serial.printf("Device claim returned HTTP %d\n", status);
  if (status >= 200 && status < 300) {
    preferences.putBool("paired", true);
    preferences.remove("claim_code");
    Serial.println("Device successfully enrolled. API key remains stored only on this ESP32.");
    return true;
  }
  if (status == 401 || status == 409 || status == 410) {
    // The one-time code is invalid/expired or a different key claimed the node.
    // Clear the pending claim so the next boot returns to the local portal.
    preferences.remove("claim_code");
    preferences.remove("device_key");
    preferences.putBool("paired", false);
    Serial.println("Claim was rejected. Ask the authority for a fresh claim code.");
  } else {
    Serial.println("Network/server issue during claim. Keeping the same key and claim code for a safe retry.");
  }
  return false;
}

bool configureWifiAndClaimIfNeeded() {
  const bool paired = preferences.getBool("paired", false);
  String pendingCode = preferences.getString("claim_code", "");
  const bool forcePortal = digitalRead(CONFIG_BUTTON_PIN) == LOW;

  WiFiManager manager;
  manager.setConfigPortalTimeout(240);
  manager.setConnectTimeout(25);
  String hostName = deviceId();
  manager.setHostname(hostName.c_str());

  WiFiManagerParameter claimField("claim_code", "One-time UrbanSaarthi enrollment code", "", 64);
  manager.addParameter(&claimField);

  if (forcePortal) {
    Serial.println("Manual Wi-Fi reconfiguration requested using GPIO32 config button.");
    if (!manager.startConfigPortal(setupSsid().c_str(), US_SETUP_AP_PASSWORD)) {
      Serial.println("Wi-Fi setup portal exited without a connection.");
      return false;
    }
  } else {
    // First boot (or a rejected/expired claim) must show the portal even if a
    // previous test left Wi-Fi credentials in NVS. Pending claims keep saved
    // Wi-Fi settings so the claim can retry after transient network errors.
    if (!paired && pendingCode.length() == 0) manager.resetSettings();
    if (!manager.autoConnect(setupSsid().c_str(), US_SETUP_AP_PASSWORD)) {
      Serial.println("Wi-Fi connection/setup failed; will retry after reboot.");
      return false;
    }
  }

  WiFi.setAutoReconnect(true);
  WiFi.persistent(true);
  Serial.print("Connected to Wi-Fi. IP: ");
  Serial.println(WiFi.localIP());

  String enteredCode = String(claimField.getValue());
  if (preferences.getBool("paired", false) && forcePortal && enteredCode.length() >= 20) {
    // Authority rotated/revoked this node's credential. An owner can enter the
    // new claim code in the BOOT-button portal to create a fresh local key.
    preferences.putBool("paired", false);
    preferences.remove("device_key");
    preferences.putString("claim_code", enteredCode);
    pendingCode = enteredCode;
  }
  if (!preferences.getBool("paired", false)) {
    if (pendingCode.length() == 0) {
      pendingCode = enteredCode;
      if (pendingCode.length() > 0) preferences.putString("claim_code", pendingCode);
    }
    if (pendingCode.length() == 0) {
      Serial.println("Setup portal connected Wi-Fi, but no enrollment code was entered. Restart to reopen setup.");
      return false;
    }
    return claimWithPortalCode(pendingCode);
  }
  return true;
}

void startClockSync() {
  configTime(0, 0, "pool.ntp.org", "time.cloudflare.com", "time.google.com");
}

bool readPmsFrame() {
  bool updated = false;
  while (PmsSerial.available() >= 32) {
    if (PmsSerial.peek() != 0x42) {
      PmsSerial.read();
      continue;
    }
    uint8_t frame[32];
    const size_t count = PmsSerial.readBytes(frame, sizeof(frame));
    if (count != sizeof(frame) || frame[0] != 0x42 || frame[1] != 0x4D) continue;
    uint16_t checksum = 0;
    for (int i = 0; i < 30; ++i) checksum += frame[i];
    const uint16_t supplied = (static_cast<uint16_t>(frame[30]) << 8) | frame[31];
    if (checksum != supplied) continue;
    const uint16_t atmosphericPm25 = (static_cast<uint16_t>(frame[18]) << 8) | frame[19];
    const uint16_t atmosphericPm10 = (static_cast<uint16_t>(frame[20]) << 8) | frame[21];
    // Prefer the standard atmospheric-environment fields; fall back to CF=1
    // values only when the atmospheric fields are not populated.
    latestPm25 = static_cast<float>(atmosphericPm25 > 0 ? atmosphericPm25 : ((frame[12] << 8) | frame[13]));
    latestPm10 = static_cast<float>(atmosphericPm10 > 0 ? atmosphericPm10 : ((frame[14] << 8) | frame[15]));
    hasPmsReading = true;
    lastPmsFrameMs = millis();
    updated = true;
  }
  return updated;
}

bool currentLocation(double &latitude, double &longitude, double &speedKmph) {
  if (!gps.location.isValid() || gps.location.age() > 10000) return false;
  latitude = gps.location.lat();
  longitude = gps.location.lng();
  speedKmph = gps.speed.isValid() ? gps.speed.kmph() : 0.0;
  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

String observationTimestamp() {
  struct tm info = {};
  if (gps.date.isValid() && gps.time.isValid()) {
    info.tm_year = gps.date.year() - 1900;
    info.tm_mon = gps.date.month() - 1;
    info.tm_mday = gps.date.day();
    info.tm_hour = gps.time.hour();
    info.tm_min = gps.time.minute();
    info.tm_sec = gps.time.second();
    const time_t epoch = mktime(&info);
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
  return String();
}

bool appendOfflineSample(double latitude, double longitude, double speedKmph) {
  const String observedAt = observationTimestamp();
  if (observedAt.length() == 0) {
    Serial.println("No trusted GPS/NTP time yet; sample skipped rather than inventing a timestamp.");
    return false;
  }
  File queue = LittleFS.open("/queue.ndjson", FILE_APPEND);
  if (!queue) {
    Serial.println("Could not append to offline queue.");
    return false;
  }
  if (queue.size() >= MAX_QUEUE_BYTES) {
    queue.close();
    Serial.println("Offline queue reached 2 MiB. Existing unsent readings are preserved; no new sample appended.");
    return false;
  }

  StaticJsonDocument<512> row;
  row["sequence_number"] = ++nextSequence;
  preferences.putUInt("sequence", nextSequence);
  row["observed_at"] = observedAt;
  row["latitude"] = latitude;
  row["longitude"] = longitude;
  row["pm25"] = latestPm25;
  row["pm10"] = latestPm10;
  row["speed_kmph"] = speedKmph;
  row["signal_rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : -127;
  row["temperature_c"] = nullptr;
  row["humidity_percent"] = nullptr;
  row["battery_voltage"] = nullptr;
  serializeJson(row, queue);
  queue.println();
  queue.close();
  Serial.printf("Queued sequence %lu | PM2.5 %.1f | PM10 %.1f | %.6f, %.6f\n",
                static_cast<unsigned long>(nextSequence), latestPm25, latestPm10, latitude, longitude);
  return true;
}

bool sendBatch(const String &payload) {
  String response;
  const String key = preferences.getString("device_key", "");
  const int status = postHttpsJson(apiBase() + "/telemetry/batch", payload, response, key, true);
  Serial.printf("Telemetry upload HTTP %d\n", status);
  if (status >= 200 && status < 300) {
    Serial.println(response);
    return true;
  }
  return false;
}

void removeUploadedQueuePrefix(size_t recordsToRemove) {
  File source = LittleFS.open("/queue.ndjson", FILE_READ);
  if (!source) return;
  File temp = LittleFS.open("/queue.tmp", FILE_WRITE);
  if (!temp) {
    source.close();
    return;
  }
  size_t skipped = 0;
  while (source.available()) {
    String line = source.readStringUntil('\n');
    if (line.length() == 0) continue;
    if (skipped < recordsToRemove) ++skipped;
    else temp.println(line);
  }
  source.close();
  temp.close();
  LittleFS.remove("/queue.ndjson");
  LittleFS.rename("/queue.tmp", "/queue.ndjson");
}

void flushOfflineQueue() {
  if (WiFi.status() != WL_CONNECTED || !preferences.getBool("paired", false)) return;
  File queue = LittleFS.open("/queue.ndjson", FILE_READ);
  if (!queue || queue.size() == 0) {
    if (queue) queue.close();
    return;
  }

  DynamicJsonDocument batch(20 * 512 + 1024);
  batch["firmware_version"] = FIRMWARE_VERSION;
  batch["batch_id"] = deviceId() + "-" + String(millis());
  JsonArray readings = batch.createNestedArray("readings");
  size_t count = 0;
  while (queue.available() && count < MAX_BATCH_READINGS) {
    String line = queue.readStringUntil('\n');
    if (line.length() == 0) continue;
    DynamicJsonDocument row(512);
    const DeserializationError error = deserializeJson(row, line);
    if (error) {
      Serial.printf("Malformed queued line skipped: %s\n", error.c_str());
      ++count;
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
    Serial.printf("Uploaded %u queued sample(s); queue prefix acknowledged.\n", static_cast<unsigned>(count));
  } else {
    Serial.println("Upload failed. Offline queue retained for retry.");
  }
}

void setup() {
  Serial.begin(115200);
  delay(350);
  pinMode(CONFIG_BUTTON_PIN, INPUT_PULLUP);
  setenv("TZ", "UTC0", 1);
  tzset();
  Serial.println("\nUrbanSaarthi mobile node starting...");
  Serial.printf("Device ID: %s\nSetup Wi-Fi: %s\n", deviceId().c_str(), setupSsid().c_str());

  PmsSerial.begin(9600, SERIAL_8N1, PMS_RX_PIN, PMS_TX_PIN);
  GpsSerial.begin(9600, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  preferences.begin("urbansaarthi", false);
  const bool wasReady = preferences.getBool("fs_ready", false);
  if (!LittleFS.begin(false)) {
    if (!wasReady && LittleFS.format() && LittleFS.begin(false)) preferences.putBool("fs_ready", true);
    else Serial.println("LittleFS mount failed; it was not formatted because unsynced readings may exist.");
  } else {
    preferences.putBool("fs_ready", true);
  }
  nextSequence = preferences.getUInt("sequence", 0);

  if (!configureWifiAndClaimIfNeeded()) {
    Serial.println("Provisioning or Wi-Fi setup incomplete. Restarting in 10 seconds; unsent samples remain stored.");
    delay(10000);
    ESP.restart();
  }
  startClockSync();
  WiFi.setAutoReconnect(true);
  lastSampleMs = millis();
  lastUploadMs = millis();
  Serial.println("Node ready. Sampling every 5 seconds; upload batches every 15 seconds.");
}

void loop() {
  while (GpsSerial.available()) gps.encode(GpsSerial.read());
  readPmsFrame();

  if (WiFi.status() != WL_CONNECTED && millis() - lastWifiAttemptMs >= WIFI_RETRY_INTERVAL_MS) {
    lastWifiAttemptMs = millis();
    WiFi.reconnect();
  }

  const uint32_t now = millis();
  if (now - lastSampleMs >= SAMPLE_INTERVAL_MS) {
    lastSampleMs = now;
    if (!hasPmsReading || now - lastPmsFrameMs > 15000) {
      Serial.println("No fresh PMS5003 frame; sample not written.");
    } else {
      double lat = 0, lon = 0, speed = 0;
      if (currentLocation(lat, lon, speed)) appendOfflineSample(lat, lon, speed);
      else Serial.println("Waiting for valid GNSS fix; sample not written without location.");
    }
  }

  if (now - lastUploadMs >= UPLOAD_INTERVAL_MS) {
    lastUploadMs = now;
    flushOfflineQueue();
  }
  delay(10);
}
