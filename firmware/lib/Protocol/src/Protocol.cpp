#include "Protocol.h"
#include <ArduinoJson.h>
#include <string.h>

using namespace hydro;

namespace proto {

// ---- Tabel field konfigurasi: nama JSON <-> member Settings ----
struct FloatField { const char* key; float Settings::*m; };
struct U16Field { const char* key; uint16_t Settings::*m; };

static const FloatField FLOAT_FIELDS[] = {
    {"phMin", &Settings::phMin},           {"phMax", &Settings::phMax},
    {"ecMin", &Settings::ecMin},           {"ecMax", &Settings::ecMax},
    {"wtMin", &Settings::wtMin},           {"wtMax", &Settings::wtMax},
    {"atMax", &Settings::atMax},           {"rhMax", &Settings::rhMax},
    {"levelWarnPct", &Settings::levelWarnPct}, {"levelCutPct", &Settings::levelCutPct},
    {"levelRestorePct", &Settings::levelRestorePct},
    {"phSlope", &Settings::phSlope},       {"phOffset", &Settings::phOffset},
    {"ecK", &Settings::ecK},               {"tdsFactor", &Settings::tdsFactor},
    {"tankEmptyCm", &Settings::tankEmptyCm}, {"tankFullCm", &Settings::tankFullCm},
};
static const U16Field U16_FIELDS[] = {
    {"pumpOnSec", &Settings::pumpOnSec},       {"pumpOffSec", &Settings::pumpOffSec},
    {"aeratorOnSec", &Settings::aeratorOnSec}, {"aeratorOffSec", &Settings::aeratorOffSec},
    {"alarmDelaySec", &Settings::alarmDelaySec}, {"manualTimeoutMin", &Settings::manualTimeoutMin},
    {"minSwitchSec", &Settings::minSwitchSec}, {"telemetrySec", &Settings::telemetrySec},
};

static void putNum(JsonObject o, const char* k, float v, int decimals) {
  if (isnan(v)) {
    o[k] = nullptr;  // sensor tidak valid -> null
  } else {
    float p = 1;
    for (int i = 0; i < decimals; i++) p *= 10;
    o[k] = roundf(v * p) / p;
  }
}

static size_t finish(JsonDocument& doc, char* buf, size_t cap) {
  if (doc.overflowed()) return 0;
  size_t need = measureJson(doc);
  if (need + 1 > cap) return 0;
  return serializeJson(doc, buf, cap);
}

static void putAlarms(JsonObject o, uint32_t mask) {
  JsonArray a = o["alarms"].to<JsonArray>();
  for (uint8_t i = 0; i < ALM_COUNT; i++)
    if (mask & (1UL << i)) a.add(alarmName(i));
}

bool parseCommand(const char* payload, size_t len, const Settings& current, Command& out, const char** err) {
  memset(&out, 0, sizeof(out));
  JsonDocument doc;
  if (deserializeJson(doc, payload, len)) { *err = "invalid json"; return false; }
  strlcpy(out.id, doc["id"] | "", sizeof(out.id));
  const char* cmd = doc["cmd"] | "";

  if (!strcmp(cmd, "set_mode")) {
    const char* m = doc["mode"] | "";
    if (!strcmp(m, "AUTO")) out.mode = Mode::AUTO;
    else if (!strcmp(m, "MANUAL")) out.mode = Mode::MANUAL;
    else { *err = "mode must be AUTO|MANUAL"; return false; }
    out.type = CmdType::SET_MODE;
    return true;
  }
  if (!strcmp(cmd, "set_output")) {
    const char* t = doc["target"] | "";
    if (!strcmp(t, "pump")) out.target = Output::PUMP;
    else if (!strcmp(t, "aerator")) out.target = Output::AERATOR;
    else { *err = "target must be pump|aerator"; return false; }
    if (!doc["on"].is<bool>()) { *err = "on must be boolean"; return false; }
    out.on = doc["on"];
    out.type = CmdType::SET_OUTPUT;
    return true;
  }
  if (!strcmp(cmd, "set_config")) {
    JsonObject c = doc["config"];
    if (c.isNull()) { *err = "config object required"; return false; }
    Settings s = current;
    for (const auto& f : FLOAT_FIELDS) {
      JsonVariant v = c[f.key];
      if (v.isNull()) continue;
      if (!v.is<float>()) { *err = "config value must be number"; return false; }
      s.*(f.m) = v.as<float>();
    }
    for (const auto& f : U16_FIELDS) {
      JsonVariant v = c[f.key];
      if (v.isNull()) continue;
      if (!v.is<long>() || v.as<long>() < 0 || v.as<long>() > 65535) { *err = "config value must be uint16"; return false; }
      s.*(f.m) = (uint16_t)v.as<long>();
    }
    if (!c["useFloatSwitch"].isNull()) {
      if (!c["useFloatSwitch"].is<bool>()) { *err = "useFloatSwitch must be boolean"; return false; }
      s.useFloatSwitch = c["useFloatSwitch"];
    }
    const char* verr = nullptr;
    if (!validateSettings(s, &verr)) { *err = verr; return false; }
    out.settings = s;
    out.type = CmdType::SET_CONFIG;
    return true;
  }
  if (!strcmp(cmd, "get_config")) { out.type = CmdType::GET_CONFIG; return true; }
  if (!strcmp(cmd, "get_state")) { out.type = CmdType::GET_STATE; return true; }
  if (!strcmp(cmd, "get_raw")) { out.type = CmdType::GET_RAW; return true; }
  if (!strcmp(cmd, "reset_config")) { out.type = CmdType::RESET_CONFIG; return true; }
  if (!strcmp(cmd, "reboot")) { out.type = CmdType::REBOOT; return true; }
  *err = "unknown cmd";
  return false;
}

size_t encodeTelemetry(const Snapshot& s, uint32_t seq, uint32_t epoch, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["ts"] = epoch;  // 0 jika jam belum sinkron NTP -> server memakai waktu terima
  o["seq"] = seq;
  o["up"] = s.uptimeS;
  putNum(o, "ph", s.data.ph, 2);
  putNum(o, "ec", s.data.ec, 3);
  putNum(o, "tds", s.data.tds, 0);
  putNum(o, "wt", s.data.waterTemp, 1);
  putNum(o, "at", s.data.airTemp, 1);
  putNum(o, "rh", s.data.humidity, 1);
  putNum(o, "lvl", s.data.levelPct, 1);
  o["lvl_low"] = s.data.levelSwitchLow;
  o["pump"] = s.out.pump;
  o["aer"] = s.out.aerator;
  return finish(doc, buf, cap);
}

size_t encodeState(const Snapshot& s, int rssi, const char* fw, uint32_t epoch, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["ts"] = epoch;
  o["mode"] = s.mode == Mode::AUTO ? "AUTO" : "MANUAL";
  o["pump"] = s.out.pump;
  o["aer"] = s.out.aerator;
  o["pump_req"] = s.req.pump;
  o["aer_req"] = s.req.aerator;
  o["dry_run"] = s.dryRun;
  o["interlock"] = s.pumpInterlocked;
  putAlarms(o, s.alarms);
  o["rssi"] = rssi;
  o["fw"] = fw;
  o["up"] = s.uptimeS;
  return finish(doc, buf, cap);
}

size_t encodeConfig(const Settings& s, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  for (const auto& f : FLOAT_FIELDS) o[f.key] = s.*(f.m);
  for (const auto& f : U16_FIELDS) o[f.key] = s.*(f.m);
  o["useFloatSwitch"] = s.useFloatSwitch;
  return finish(doc, buf, cap);
}

size_t encodeRaw(const Snapshot& s, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["type"] = "raw";
  putNum(o, "ph_v", s.phVolt, 3);
  putNum(o, "ec_v", s.ecVolt, 3);
  putNum(o, "dist_cm", s.distCm, 1);
  return finish(doc, buf, cap);
}

size_t encodeAlarmEvent(uint8_t code, bool active, float value, uint32_t epoch, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["ts"] = epoch;
  o["type"] = "alarm";
  o["code"] = alarmName(code);
  o["severity"] = alarmIsCritical(code) ? "critical" : "warning";
  o["active"] = active;
  putNum(o, "value", value, 2);
  return finish(doc, buf, cap);
}

size_t encodeInfoEvent(const char* type, const char* msg, uint32_t epoch, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["ts"] = epoch;
  o["type"] = type;
  o["msg"] = msg;
  return finish(doc, buf, cap);
}

size_t encodeAck(const char* id, bool ok, const char* err, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["id"] = id;
  o["ok"] = ok;
  if (err) o["err"] = err;
  else o["err"] = nullptr;
  return finish(doc, buf, cap);
}

size_t encodeStatus(bool online, const char* fw, char* buf, size_t cap) {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  o["v"] = SCHEMA_VERSION;
  o["online"] = online;
  if (fw) o["fw"] = fw;
  return finish(doc, buf, cap);
}

}  // namespace proto
