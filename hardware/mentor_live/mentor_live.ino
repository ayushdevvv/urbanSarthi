/* UrbanSaarthi / NAVKALP - four-sensor firmware
 * Classic ESP32 Dev Module (38 pin). No external Wi-Fi module.
 * Change SETUP_PASSWORD below before first upload. No router password in code.
 * Local dashboard: http://<ESP32-IP>:8080/ ; JSON: /api/data
 * Hold BOOT 3 seconds while running (not during reset), or send w over USB
 * Serial Monitor, to open the temporary Wi-Fi setup portal.
 */
#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
// Set these before upload. Use a trusted HTTPS certificate root.
const char* CLOUD_URL = "https://YOUR_DOMAIN/api/v1/iot/telemetry";
const char* CLOUD_KEY = "YOUR_INGESTION_KEY";
const char* CLOUD_CA = R"CERT(PASTE_ROOT_CA_PEM_HERE)CERT";
void uploadReading(const String& payload) {
  if(WiFi.status()!=WL_CONNECTED) return;
  if(time(nullptr)<1700000000){Serial.println("Cloud: waiting for network clock");return;}
  WiFiClientSecure client; client.setCACert(CLOUD_CA);
  HTTPClient http; http.setConnectTimeout(2000); http.setTimeout(2500);
  if(!http.begin(client,CLOUD_URL)) return;
  http.addHeader("Content-Type","application/json");
  http.addHeader("X-Ingestion-Key",CLOUD_KEY);
  http.addHeader("X-Device-ID",String("ESP32-")+String((uint32_t)(ESP.getEfuseMac()>>32),HEX)+String((uint32_t)ESP.getEfuseMac(),HEX));
  int status=http.POST(payload); Serial.printf("Cloud POST: %d\n",status); http.end();
}

#include <WiFiManager.h>
#include <WebServer.h>
#include <DHT.h>
#include <SensirionUartSps30.h>
#include <TinyGPS++.h>
#include <SoftwareSerial.h>
#include <time.h>
#include <math.h>

const char* SETUP_SSID = "UrbanSaarthi-Setup";
const char* SETUP_PASSWORD = "ChangeMe-US2026"; // EDIT: 8-63 characters, unique
const char* DASH_USER = "admin";
const uint32_t SAMPLE_MS = 5000, CO2_WARM_MS = 60000;
const uint32_t SPS_RETRY_MS = 10000, SPS_WARM_MS = 30000;
const uint32_t GPS_FRESH_MS = 3000, PORTAL_MS = 180000;
const int BOOT_PIN = 0; // existing onboard BOOT button, no wiring needed
DHT dht(27, DHT11);
HardwareSerial co2Serial(1);
SensirionUartSps30 sps;
EspSoftwareSerial::UART gpsSerial;
TinyGPSPlus gps;
WiFiManager wm;
WebServer web(8080); // separate from setup portal on port 80
bool gpsReady=false, spsReady=false, webRunning=false;
bool bootHeld=false, bootHandled=false, portalWasOpen=false;
uint32_t bootAt=0, portalAt=0, lastSample=0, startedAt=0;
uint32_t spsAttempt=0, spsStarted=0, gpsBytes=0, gpsOverflows=0;
uint32_t lastGpsByte=0, sampleId=0;
uint8_t spsFailures=0;
int16_t spsStartError=0, spsReadError=0;
String latestJson="{\"status\":\"starting\"}";
String latestText="Starting sensors...";

void pollGPS(){
  if(!gpsReady) return;
  while(gpsSerial.available()){
    int c=gpsSerial.read();
    if(c>=0){gps.encode((char)c); ++gpsBytes; lastGpsByte=millis();}
  }
  if(gpsSerial.overflow()) ++gpsOverflows;
}
void serviceDelay(uint32_t ms){
  uint32_t t=millis();
  while(millis()-t<ms){pollGPS();delay(1);}
}
bool gpsFix(){return gps.location.isValid() && gps.location.age()<GPS_FRESH_MS;}

// Read-only CO2 command: no zero calibration or ABC changes.
// -1 timeout, -2 invalid response/checksum; otherwise ppm.
int readCO2(){
  const uint8_t cmd[9]={0xFF,0x01,0x86,0,0,0,0,0,0x79};
  while(co2Serial.available()) co2Serial.read();
  co2Serial.write(cmd,sizeof(cmd));
  uint8_t r[9]; size_t n=0; uint32_t t=millis(); bool invalid=false;
  while(millis()-t<1000){
    pollGPS();
    while(co2Serial.available()){
      uint8_t c=(uint8_t)co2Serial.read();
      if(n==0 && c!=0xFF) continue;
      if(n==1 && c!=0x86){invalid=true;n=(c==0xFF)?1:0;continue;}
      r[n++]=c;
      if(n==9){
        uint8_t sum=0; for(int i=1;i<8;i++)sum+=r[i];
        if((uint8_t)(0-sum)==r[8]) return (int)r[2]*256+r[3];
        invalid=true;n=0;
      }
    }
    delay(1);
  }
  return invalid?-2:-1;
}

void startSPS(){
  spsAttempt=millis();
  // A warm ESP32 reset may leave the sensor already measuring.
  int16_t stopError=sps.stopMeasurement();
  serviceDelay(200);
  spsStartError=sps.startMeasurement(SPS30_OUTPUT_FORMAT_OUTPUT_FORMAT_FLOAT);
  spsReady=(spsStartError==0);
  if(spsReady){
    spsStarted=millis();spsFailures=0;spsReadError=0;
    Serial.println("SPS30 initialised successfully");
  }else{
    Serial.printf("SPS30 start error: %d; stop result: %d; retry in 10 seconds\n",spsStartError,stopError);
  }
  pollGPS();
}

// UTC system clock; fallback uses fresh GPS date/time and location.
// The timezone is kept UTC for mktime; IST is applied only for display.
time_t getUTC(const char*& source){
  time_t t=time(nullptr);
  if(t>=1704067200LL){source="NTP/ESP32 clock";return t;}
  if(gpsFix() && gps.date.isValid() && gps.time.isValid() &&
    gps.date.age()<GPS_FRESH_MS && gps.time.age()<GPS_FRESH_MS &&
    gps.date.year()>=2024 && gps.date.year()<=2099){
    struct tm u={};u.tm_year=gps.date.year()-1900;u.tm_mon=gps.date.month()-1;
    u.tm_mday=gps.date.day();u.tm_hour=gps.time.hour();u.tm_min=gps.time.minute();u.tm_sec=gps.time.second();u.tm_isdst=0;
    t=mktime(&u);
    if(t>=1704067200LL){source="GPS";return t;}
  }
  source="unsynchronised";return 0;
}

// Output helpers: missing readings are NA in text and null in valid JSON.
void addNumber(String& j,const char* key,double v,int digits){
  j+=",\"";j+=key;j+="\":";
  if(isfinite(v)) j+=String(v,digits);else j+="null";
}
void addText(String& j,const char* key,const char* v){ // fixed trusted strings only
  j+=",\"";j+=key;j+="\":\"";j+=v;j+='"';
}
void line(String& t,const char* label,double value,const char* unit,int digits){
  t+=label;t+=" : ";
  if(isfinite(value)){t+=String(value,digits);if(unit[0]){t+=' ';t+=unit;}}
  else t+="NA";
  t+='\n';
}
void lineText(String& t,const char* label,const char* value){t+=label;t+=" : ";t+=value;t+='\n';}

void sampleAll(){
  float temperature=dht.readTemperature(), humidity=dht.readHumidity();pollGPS();
  bool co2Warm=millis()-startedAt<CO2_WARM_MS;
  int co2=co2Warm?-3:readCO2();
  float p[10];for(float& v:p)v=NAN;
  const char* spsStatus="START_FAILED";
  if(spsReady){
    if(millis()-spsStarted<SPS_WARM_MS) spsStatus="WARMING_UP";
    else{
      spsReadError=sps.readMeasurementValuesFloat(p[0],p[1],p[2],p[3],p[4],p[5],p[6],p[7],p[8],p[9]);
      if(spsReadError==0){spsFailures=0;spsStatus="OK";}
      else{
        for(float& v:p)v=NAN;
        spsStatus="READ_FAILED";
        if(++spsFailures>=3){spsReady=false;spsAttempt=millis();spsStatus="RECOVERY_PENDING";}
      }
    }
  }else if(spsFailures>=3) spsStatus="RECOVERY_PENDING";
  pollGPS();
  bool fix=gpsFix();
  bool receiving=gpsReady && gpsBytes>0 && millis()-lastGpsByte<GPS_FRESH_MS;
  double lat=fix?gps.location.lat():NAN,lon=fix?gps.location.lng():NAN;
  double speed=fix && gps.speed.isValid() && gps.speed.age()<GPS_FRESH_MS?gps.speed.kmph():NAN;
  double altitude=fix && gps.altitude.isValid() && gps.altitude.age()<GPS_FRESH_MS?gps.altitude.meters():NAN;
  double course=fix && gps.course.isValid() && gps.course.age()<GPS_FRESH_MS?gps.course.deg():NAN;
  double sats=receiving && gps.satellites.isValid() && gps.satellites.age()<GPS_FRESH_MS?gps.satellites.value():NAN;
  double hdop=fix && gps.hdop.isValid() && gps.hdop.age()<GPS_FRESH_MS?gps.hdop.hdop():NAN;
  const char* gpsStatus=fix?"FIX":(receiving?"NO_FIX":"NO_DATA");
  const char* source;time_t utc=getUTC(source);
  char utcString[32]="NA", istString[32]="NA";
  if(utc){struct tm b;gmtime_r(&utc,&b);strftime(utcString,sizeof utcString,"%Y-%m-%dT%H:%M:%SZ",&b);time_t ist=utc+19800;gmtime_r(&ist,&b);strftime(istString,sizeof istString,"%Y-%m-%d %H:%M:%S IST",&b);}
  const char* co2Status=co2Warm?"WARMING_UP":co2>=0?"OK":co2==-2?"INVALID_RESPONSE":"TIMEOUT";
  const char* dhtStatus=isfinite(temperature)&&isfinite(humidity)?"OK":"READ_FAILED";
  bool connected=WiFi.status()==WL_CONNECTED;
  String j,t;j.reserve(1600);t.reserve(1600);
  j="{\"sample_id\":";j+=String(++sampleId);
  addNumber(j,"uptime_s",millis()/1000,0);
  if(utc){addText(j,"timestamp_utc",utcString);addText(j,"timestamp_ist",istString);}else j+=",\"timestamp_utc\":null,\"timestamp_ist\":null";
  addText(j,"time_source",source);j+=connected?",\"wifi_connected\":true":",\"wifi_connected\":false";
  t="\n====================================\nURBANSAARTHI LIVE DATA\n====================================\n";
  lineText(t,"Timestamp",istString);lineText(t,"Time source",source);line(t,"Uptime",millis()/1000,"s",0);
  lineText(t,"Wi-Fi",connected?"CONNECTED":"OFFLINE");
  t+="\n[DHT11]\n";lineText(t,"Status",dhtStatus);addText(j,"dht_status",dhtStatus);
  line(t,"Temperature",temperature,"C",2);addNumber(j,"temperature_c",temperature,2);
  line(t,"Humidity",humidity,"% RH",2);addNumber(j,"humidity_pct",humidity,2);
  t+="\n[MH-Z19C]\n";lineText(t,"Status",co2Status);addText(j,"co2_status",co2Status);
  line(t,"CO2 concentration",co2>=0?(double)co2:NAN,"ppm",0);addNumber(j,"co2_ppm",co2>=0?(double)co2:NAN,0);
  t+="\n[SPS30]\n";lineText(t,"Status",spsStatus);addText(j,"sps30_status",spsStatus);
  line(t,"Start error",spsStartError,"",0);addNumber(j,"sps30_start_error",spsStartError,0);
  line(t,"Last read error",spsReadError,"",0);addNumber(j,"sps30_read_error",spsReadError,0);
  const char* labels[]={"PM1.0","PM2.5","PM4.0","PM10","NC0.5","NC1.0","NC2.5","NC4.0","NC10","Typical particle size"};
  const char* keys[]={"pm1_ug_m3","pm25_ug_m3","pm4_ug_m3","pm10_ug_m3","nc05_cm3","nc1_cm3","nc25_cm3","nc4_cm3","nc10_cm3","particle_size_um"};
  for(int i=0;i<10;i++){line(t,labels[i],p[i],i<4?"ug/m3":i<9?"#/cm3":"um",2);addNumber(j,keys[i],p[i],2);}
  t+="\n[NEO-6M GPS]\n";lineText(t,"Status",gpsStatus);addText(j,"gps_status",gpsStatus);
  j+=fix?",\"gps_fix\":true":",\"gps_fix\":false";
  line(t,"Latitude",lat,"deg",6);addNumber(j,"latitude",lat,6);
  line(t,"Longitude",lon,"deg",6);addNumber(j,"longitude",lon,6);
  line(t,"Speed",speed,"km/h",2);addNumber(j,"speed_kmh",speed,2);
  line(t,"Altitude",altitude,"m",2);addNumber(j,"altitude_m",altitude,2);
  line(t,"Course",course,"deg",2);addNumber(j,"course_deg",course,2);
  line(t,"Satellites used",sats,"",0);addNumber(j,"satellites_used",sats,0);
  line(t,"HDOP",hdop,"",2);addNumber(j,"hdop",hdop,2);
  line(t,"GPS bytes",gpsBytes,"",0);addNumber(j,"gps_bytes",gpsBytes,0);
  line(t,"Valid checksums",gps.passedChecksum(),"",0);addNumber(j,"gps_valid_checksums",gps.passedChecksum(),0);
  line(t,"Checksum errors",gps.failedChecksum(),"",0);addNumber(j,"gps_checksum_errors",gps.failedChecksum(),0);
  line(t,"Buffer overflows",gpsOverflows,"",0);addNumber(j,"gps_overflows",gpsOverflows,0);
  j+='}';latestJson=j;latestText=t;Serial.print(t);uploadReading(latestJson);
  pollGPS();
}

// Browser display is local HTTP only. Do not expose it to the public internet.
const char PAGE[] PROGMEM=R"HTML(<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>UrbanSaarthi live</title><style>body{font:16px system-ui;background:#f1f5f9;color:#182c3b;margin:24px auto;padding:0 18px;max-width:760px}h1{margin-bottom:4px}small{color:#475569}pre{background:white;border:1px solid #cbd5e1;border-radius:10px;padding:16px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}a{color:#096b72}</style></head><body><h1>UrbanSaarthi</h1><small>NAVKALP | Local live sensor monitor</small><p id="state">Connecting...</p><pre id="data">Waiting for sample...</pre><a href="/api/data">Raw JSON</a><script>async function update(){try{let r=await fetch('/live.txt',{cache:'no-store'});if(!r.ok)throw Error(r.status);document.getElementById('data').textContent=await r.text();document.getElementById('state').textContent='Received '+new Date().toLocaleTimeString();}catch(e){document.getElementById('state').textContent='Connection lost — displayed data may be stale';}setTimeout(update,5000);}update();</script></body></html>)HTML";
bool authorize(){if(web.authenticate(DASH_USER,SETUP_PASSWORD))return true;web.requestAuthentication();return false;}
void configureWeb(){
  web.on("/",HTTP_GET,[](){if(authorize())web.send_P(200,"text/html",PAGE);});
  web.on("/api/data",HTTP_GET,[](){if(authorize()){web.sendHeader("Cache-Control","no-store");web.send(200,"application/json",latestJson);}});
  web.on("/live.txt",HTTP_GET,[](){if(authorize()){web.sendHeader("Cache-Control","no-store");web.send(200,"text/plain",latestText);}});
}
void openPortal(){
  if(!wm.getConfigPortalActive()){
    Serial.println("Opening Wi-Fi setup: connect to UrbanSaarthi-Setup, open 192.168.4.1");
    wm.startConfigPortal(SETUP_SSID,SETUP_PASSWORD);
    portalAt=millis();portalWasOpen=wm.getConfigPortalActive();
  }
}
void networkService(){
  while(Serial.available()){char c=Serial.read();if(c=='w'||c=='W')openPortal();}
  bool pressed=digitalRead(BOOT_PIN)==LOW;
  if(!pressed){bootHeld=false;bootHandled=false;}
  else if(!bootHeld){bootAt=millis();bootHeld=true;}
  else if(!bootHandled && millis()-bootAt>=3000){bootHandled=true;openPortal();}
  if(wm.getConfigPortalActive()){
    if(!portalWasOpen){portalAt=millis();portalWasOpen=true;}
    wm.process();
    if(wm.getConfigPortalActive() && millis()-portalAt>=PORTAL_MS){wm.stopConfigPortal();Serial.println("Wi-Fi setup timed out; sampling continues. Hold BOOT while running to reopen.");}
  }
  bool portal=wm.getConfigPortalActive();
  if(portalWasOpen && !portal){portalWasOpen=false;WiFi.setAutoReconnect(true);}
  bool connected=WiFi.status()==WL_CONNECTED;
  if(connected && !portal){
    if(!webRunning){web.begin();webRunning=true;configTzTime("UTC0","pool.ntp.org","time.nist.gov");Serial.print("Local dashboard: http://");Serial.print(WiFi.localIP());Serial.println(":8080/");}
    web.handleClient();
  }else if(webRunning){web.stop();webRunning=false;}
  pollGPS();
}

void setup(){
  Serial.begin(115200);startedAt=millis();pinMode(BOOT_PIN,INPUT_PULLUP);
  setenv("TZ","UTC0",1);tzset();
  dht.begin();co2Serial.begin(9600,SERIAL_8N1,25,26);
  Serial2.begin(115200,SERIAL_8N1,16,17);sps.begin(Serial2);
  gpsSerial.begin(9600,EspSoftwareSerial::SWSERIAL_8N1,32,-1,false,1024,10240);
  gpsReady=(bool)gpsSerial;
  Serial.println(gpsReady?"GPS UART initialised":"GPS UART failed");
  serviceDelay(2000);startSPS();
  configureWeb();WiFi.mode(WIFI_STA);WiFi.setAutoReconnect(true);
  wm.setDebugOutput(false);wm.setShowPassword(false);wm.setShowInfoErase(false);
  wm.setShowInfoUpdate(false);wm.setConfigPortalBlocking(false);wm.setConnectTimeout(10);wm.setSaveConnectTimeout(10);
  wm.setAPCallback([](WiFiManager*){Serial.println("Wi-Fi setup: UrbanSaarthi-Setup / http://192.168.4.1");});
  wm.autoConnect(SETUP_SSID,SETUP_PASSWORD);
  portalWasOpen=wm.getConfigPortalActive();portalAt=millis();
  lastSample=millis()-SAMPLE_MS;
  Serial.println("Sampling started. CO2 needs 60s warm-up; SPS30 needs 30s after start.");
  Serial.println("Hold BOOT 3 seconds while running or send w to change Wi-Fi.");
}
void loop(){
  pollGPS();
  if(!spsReady && millis()-spsAttempt>=SPS_RETRY_MS)startSPS();
  if(millis()-lastSample>=SAMPLE_MS){lastSample=millis();sampleAll();}
  networkService();delay(1);
}
