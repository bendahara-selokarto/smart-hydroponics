// Smart Hydroponics — firmware node ESP32.
//
// Arsitektur (lihat docs/firmware.md):
//   controlTask (core 1, prioritas tinggi): sensor -> Controller -> relay. Pemilik
//       tunggal relay & settings. TIDAK PERNAH menunggu jaringan.
//   loop()      (core 1, prioritas normal): WiFi/MQTT, publish telemetri/state/event,
//       menerima perintah -> diteruskan lewat antrean ke controlTask.
// Kedua task diawasi task watchdog; bila macet ESP32 reboot dan relay kembali OFF.
#include <Arduino.h>
#include <esp_arduino_version.h>
#include <esp_task_wdt.h>
#include <time.h>

#include "Actuators.h"
#include "HydroCore.h"
#include "NetLink.h"
#include "Protocol.h"
#include "Sensors.h"
#include "SettingsStore.h"
#include "app_config.h"
#include "pins.h"

using namespace hydro;

// ---------------- Objek global ----------------
static Sensors sensors({PIN_PH_ADC, PIN_EC_ADC, PIN_ONEWIRE_WTEMP, PIN_DHT_AIR, PIN_US_TRIG, PIN_US_ECHO,
                        PIN_FLOAT_SWITCH, FLOAT_LOW_LEVEL});
static Relay pumpRelay(PIN_RELAY_PUMP, RELAY_ACTIVE_LEVEL);
static Relay aeratorRelay(PIN_RELAY_AERATOR, RELAY_ACTIVE_LEVEL);
static SettingsStore store;
static NetLink net;

static const char* TOPIC_BASE = TOPIC_ROOT "/" SITE_ID "/" NODE_ID;
static const char* LWT_PAYLOAD = "{\"v\":1,\"online\":false}";

// Data bersama controlTask <-> loop
static SemaphoreHandle_t snapMutex;
static proto::Snapshot snapshot;
static QueueHandle_t cmdQueue;    // proto::Command, loop -> controlTask

struct OutEvent {
  uint8_t kind;  // 0 = alarm, 1 = info
  uint8_t code;
  bool active;
  float value;
  char msg[48];
};
static QueueHandle_t eventQueue;  // OutEvent, controlTask -> loop

static char txBuf[MQTT_BUFFER_SIZE];

static uint32_t epochNow() {
  time_t t = time(nullptr);
  return t > 1700000000 ? (uint32_t)t : 0;  // 0 = jam belum sinkron
}

static proto::Snapshot readSnapshot() {
  proto::Snapshot s;
  xSemaphoreTake(snapMutex, portMAX_DELAY);
  s = snapshot;
  xSemaphoreGive(snapMutex);
  return s;
}

static float alarmValue(uint8_t code, const SensorData& d) {
  switch (code) {
    case ALM_PH_LOW: case ALM_PH_HIGH: return d.ph;
    case ALM_EC_LOW: case ALM_EC_HIGH: return d.ec;
    case ALM_WTEMP_LOW: case ALM_WTEMP_HIGH: return d.waterTemp;
    case ALM_ATEMP_HIGH: return d.airTemp;
    case ALM_HUM_HIGH: return d.humidity;
    case ALM_LEVEL_LOW: case ALM_DRY_RUN: return d.levelPct;
    default: return NAN;
  }
}

static void pushInfo(const char* msg) {
  OutEvent e{};
  e.kind = 1;
  strlcpy(e.msg, msg, sizeof(e.msg));
  xQueueSend(eventQueue, &e, 0);
}

// ================= TASK KONTROL =================
static void controlTask(void*) {
  esp_task_wdt_add(nullptr);

  Settings settings;
  if (!store.load(settings)) pushInfo("settings default dipakai");

  Controller ctl;
  SensorData data;
  uint32_t prevAlarms = 0;
  uint32_t lastSensorMs = 0;
  TickType_t wake = xTaskGetTickCount();
  ctl.begin(millis());

  for (;;) {
    uint32_t now = millis();

    // 1) Baca sensor
    if (now - lastSensorMs >= SENSOR_PERIOD_MS) {
      lastSensorMs = now;
      sensors.read(settings, data);
    }

    // 2) Proses perintah dari jaringan (non-blocking)
    proto::Command cmd;
    while (xQueueReceive(cmdQueue, &cmd, 0) == pdTRUE) {
      switch (cmd.type) {
        case proto::CmdType::SET_MODE: ctl.setMode(cmd.mode, now); break;
        case proto::CmdType::SET_OUTPUT: ctl.setManual(cmd.target, cmd.on, now); break;
        case proto::CmdType::SET_CONFIG:
          settings = cmd.settings;
          if (!store.save(settings)) pushInfo("gagal simpan settings ke NVS");
          break;
        case proto::CmdType::RESET_CONFIG:
          store.reset();
          settings = defaultSettings();
          break;
        default: break;
      }
    }

    // 3) Logika kontrol & keselamatan, lalu terapkan ke relay
    ctl.update(now, data, settings);
    Outputs o = ctl.outputs();
    pumpRelay.set(o.pump);
    aeratorRelay.set(o.aerator);

    // 4) Deteksi perubahan alarm -> event
    uint32_t al = ctl.alarms();
    uint32_t diff = al ^ prevAlarms;
    for (uint8_t i = 0; diff && i < ALM_COUNT; i++) {
      if (!(diff & (1UL << i))) continue;
      OutEvent e{};
      e.kind = 0;
      e.code = i;
      e.active = al & (1UL << i);
      e.value = alarmValue(i, data);
      xQueueSend(eventQueue, &e, 0);
    }
    prevAlarms = al;
    if (ctl.takeManualTimeoutEvent()) pushInfo("manual timeout, kembali ke AUTO");

    // 5) Publikasikan snapshot ke task jaringan
    xSemaphoreTake(snapMutex, portMAX_DELAY);
    snapshot.data = data;
    snapshot.out = o;
    snapshot.req = ctl.requested();
    snapshot.mode = ctl.mode();
    snapshot.alarms = al;
    snapshot.dryRun = ctl.dryRun();
    snapshot.pumpInterlocked = ctl.pumpInterlocked();
    snapshot.settings = settings;
    snapshot.uptimeS = now / 1000;
    snapshot.phVolt = sensors.lastPhVolt();
    snapshot.ecVolt = sensors.lastEcVolt();
    snapshot.distCm = sensors.lastDistanceCm();
    xSemaphoreGive(snapMutex);

    // LED: kedip cepat = ada alarm kritis, nyala = normal
    bool critical = al & ((1UL << ALM_DRY_RUN) | (1UL << ALM_SENSOR_LEVEL));
    digitalWrite(PIN_STATUS_LED, critical ? ((now / 250) & 1) : HIGH);

    esp_task_wdt_reset();
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(CONTROL_PERIOD_MS));
  }
}

// ================= JARINGAN =================
static void sendAck(const char* id, bool ok, const char* err) {
  if (proto::encodeAck(id, ok, err, txBuf, sizeof(txBuf))) net.publish("ack", txBuf);
}

static void publishConfig(const Settings& s) {
  if (proto::encodeConfig(s, txBuf, sizeof(txBuf))) net.publish("config", txBuf, true);
}

static volatile bool stateDirty = true;
static volatile bool rebootRequested = false;

static void onMqttMessage(const char* topic, const uint8_t* payload, unsigned int len) {
  proto::Snapshot snap = readSnapshot();
  proto::Command cmd;
  const char* err = nullptr;
  if (!proto::parseCommand((const char*)payload, len, snap.settings, cmd, &err)) {
    sendAck(cmd.id, false, err);
    return;
  }
  switch (cmd.type) {
    case proto::CmdType::GET_CONFIG:
      publishConfig(snap.settings);
      sendAck(cmd.id, true, nullptr);
      return;
    case proto::CmdType::GET_STATE:
      stateDirty = true;
      sendAck(cmd.id, true, nullptr);
      return;
    case proto::CmdType::GET_RAW:
      if (proto::encodeRaw(snap, txBuf, sizeof(txBuf))) net.publish("event", txBuf);
      sendAck(cmd.id, true, nullptr);
      return;
    case proto::CmdType::REBOOT:
      sendAck(cmd.id, true, nullptr);
      rebootRequested = true;
      return;
    case proto::CmdType::SET_OUTPUT:
      if (snap.mode != Mode::MANUAL) {
        sendAck(cmd.id, false, "not in MANUAL mode");
        return;
      }
      if (cmd.target == Output::PUMP && cmd.on && snap.pumpInterlocked) {
        // Tetap diteruskan (keinginan tersimpan), tapi beri tahu pompa ditahan interlock.
        xQueueSend(cmdQueue, &cmd, 0);
        stateDirty = true;
        sendAck(cmd.id, true, "pump interlocked (dry-run)");
        return;
      }
      break;
    default: break;
  }
  if (xQueueSend(cmdQueue, &cmd, pdMS_TO_TICKS(100)) != pdTRUE) {
    sendAck(cmd.id, false, "busy");
    return;
  }
  if (cmd.type == proto::CmdType::SET_CONFIG) publishConfig(cmd.settings);
  if (cmd.type == proto::CmdType::RESET_CONFIG) publishConfig(defaultSettings());
  stateDirty = true;
  sendAck(cmd.id, true, nullptr);
}

static NetConfig netConfig() {
  NetConfig c{};
  c.ssid = WIFI_SSID;
  c.pass = WIFI_PASS;
  c.host = MQTT_HOST;
  c.port = MQTT_PORT;
  c.user = MQTT_USER;
  c.mqttPass = MQTT_PASS;
  c.topicBase = TOPIC_BASE;
  c.lwtPayload = LWT_PAYLOAD;
  c.wifiRetryMin = WIFI_RETRY_MIN_MS;
  c.wifiRetryMax = WIFI_RETRY_MAX_MS;
  c.mqttRetryMin = MQTT_RETRY_MIN_MS;
  c.mqttRetryMax = MQTT_RETRY_MAX_MS;
  c.bufferSize = MQTT_BUFFER_SIZE;
  return c;
}

void setup() {
  // Relay OFF sedini mungkin.
  pumpRelay.begin();
  aeratorRelay.begin();
  pinMode(PIN_STATUS_LED, OUTPUT);

  Serial.begin(115200);
  Serial.printf("\nSmart Hydroponics node %s fw %s\n", TOPIC_BASE, FW_VERSION);

#if ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t wdt = {WDT_TIMEOUT_S * 1000, 0, true};
  esp_task_wdt_reconfigure(&wdt);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(nullptr);  // loopTask

  snapMutex = xSemaphoreCreateMutex();
  cmdQueue = xQueueCreate(8, sizeof(proto::Command));
  eventQueue = xQueueCreate(32, sizeof(OutEvent));
  snapshot.settings = defaultSettings();

  sensors.begin();
  xTaskCreatePinnedToCore(controlTask, "control", 8192, nullptr, 3, nullptr, 1);

  // Jam: NTP opsional (server lokal diutamakan). Tanpa NTP, server memakai waktu terima.
  configTime(0, 0, MQTT_HOST, "pool.ntp.org");
  net.begin(netConfig(), onMqttMessage);
}

void loop() {
  static uint32_t seq = 0, lastTelemetry = 0, lastState = 0;
  static proto::Snapshot prev;

  net.loop();
  uint32_t now = millis();
  proto::Snapshot snap = readSnapshot();

  if (net.takeConnectedEvent()) {
    if (proto::encodeStatus(true, FW_VERSION, txBuf, sizeof(txBuf))) net.publish("status", txBuf, true);
    publishConfig(snap.settings);
    stateDirty = true;
  }

  if (net.mqttUp()) {
    // Telemetri periodik
    if (now - lastTelemetry >= (uint32_t)snap.settings.telemetrySec * 1000UL) {
      lastTelemetry = now;
      if (proto::encodeTelemetry(snap, ++seq, epochNow(), txBuf, sizeof(txBuf))) net.publish("telemetry", txBuf);
    }

    // State saat berubah atau heartbeat
    bool changed = snap.mode != prev.mode || snap.out.pump != prev.out.pump ||
                   snap.out.aerator != prev.out.aerator || snap.alarms != prev.alarms ||
                   snap.dryRun != prev.dryRun || snap.req.pump != prev.req.pump ||
                   snap.req.aerator != prev.req.aerator;
    if (changed || stateDirty || now - lastState >= STATE_HEARTBEAT_MS) {
      if (proto::encodeState(snap, net.rssi(), FW_VERSION, epochNow(), txBuf, sizeof(txBuf)) &&
          net.publish("state", txBuf, true)) {
        lastState = now;
        stateDirty = false;
        prev = snap;
      }
    }

    // Kirim event yang tertunda
    OutEvent e;
    while (xQueuePeek(eventQueue, &e, 0) == pdTRUE) {
      size_t n = e.kind == 0 ? proto::encodeAlarmEvent(e.code, e.active, e.value, epochNow(), txBuf, sizeof(txBuf))
                             : proto::encodeInfoEvent("info", e.msg, epochNow(), txBuf, sizeof(txBuf));
      if (n && !net.publish("event", txBuf)) break;  // gagal kirim -> coba lagi nanti
      xQueueReceive(eventQueue, &e, 0);
    }
  }

  if (rebootRequested) {
    delay(300);
    ESP.restart();
  }

  esp_task_wdt_reset();
  delay(10);
}
