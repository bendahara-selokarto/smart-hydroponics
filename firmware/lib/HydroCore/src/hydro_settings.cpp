#include "hydro_settings.h"
#include <math.h>

namespace hydro {

Settings defaultSettings() {
  Settings s{};
  s.version = SETTINGS_VERSION;
  s.pumpOnSec = 900;      // 15 menit nyala
  s.pumpOffSec = 900;     // 15 menit mati
  s.aeratorOnSec = 1;     // on>0 dan off=0 -> aerator nyala terus
  s.aeratorOffSec = 0;
  s.phMin = 5.5f;  s.phMax = 6.5f;
  s.ecMin = 1.2f;  s.ecMax = 2.4f;
  s.wtMin = 18.0f; s.wtMax = 28.0f;
  s.atMax = 35.0f;
  s.rhMax = 90.0f;
  s.levelWarnPct = 30.0f;
  s.levelCutPct = 15.0f;
  s.levelRestorePct = 25.0f;
  s.useFloatSwitch = true;
  s.alarmDelaySec = 10;
  s.manualTimeoutMin = 60;
  s.minSwitchSec = 5;
  s.telemetrySec = 5;
  s.phSlope = -5.70f;     // tipikal modul PH-4502C, WAJIB dikalibrasi
  s.phOffset = 21.34f;
  s.ecK = 1.0f;
  s.tdsFactor = 0.5f;
  s.tankEmptyCm = 50.0f;
  s.tankFullCm = 10.0f;
  return s;
}

static bool fin(float v) { return !isnan(v) && !isinf(v); }

#define CHECK(cond, msg) do { if (!(cond)) { if (err) *err = msg; return false; } } while (0)

bool validateSettings(const Settings& s, const char** err) {
  CHECK(s.version == SETTINGS_VERSION, "version");
  CHECK(s.pumpOnSec <= 43200 && s.pumpOffSec <= 43200, "pump schedule range");
  CHECK(s.aeratorOnSec <= 43200 && s.aeratorOffSec <= 43200, "aerator schedule range");
  CHECK(fin(s.phMin) && fin(s.phMax) && s.phMin >= 0 && s.phMax <= 14 && s.phMin < s.phMax, "ph range");
  CHECK(fin(s.ecMin) && fin(s.ecMax) && s.ecMin >= 0 && s.ecMax <= 10 && s.ecMin < s.ecMax, "ec range");
  CHECK(fin(s.wtMin) && fin(s.wtMax) && s.wtMin >= 0 && s.wtMax <= 50 && s.wtMin < s.wtMax, "water temp range");
  CHECK(fin(s.atMax) && s.atMax > 0 && s.atMax <= 60, "air temp range");
  CHECK(fin(s.rhMax) && s.rhMax > 0 && s.rhMax <= 100, "humidity range");
  CHECK(fin(s.levelCutPct) && fin(s.levelRestorePct) && fin(s.levelWarnPct), "level nan");
  CHECK(s.levelCutPct >= 5 && s.levelCutPct < s.levelRestorePct && s.levelRestorePct <= 95, "level cut/restore");
  CHECK(s.levelWarnPct >= s.levelCutPct && s.levelWarnPct <= 100, "level warn");
  CHECK(s.alarmDelaySec <= 3600, "alarm delay");
  CHECK(s.manualTimeoutMin <= 1440, "manual timeout");
  CHECK(s.minSwitchSec <= 600, "min switch");
  CHECK(s.telemetrySec >= 1 && s.telemetrySec <= 3600, "telemetry interval");
  CHECK(fin(s.phSlope) && s.phSlope != 0 && fin(s.phOffset), "ph calibration");
  CHECK(fin(s.ecK) && s.ecK > 0 && s.ecK < 10, "ec calibration");
  CHECK(fin(s.tdsFactor) && s.tdsFactor > 0 && s.tdsFactor <= 1, "tds factor");
  CHECK(fin(s.tankEmptyCm) && fin(s.tankFullCm) && s.tankFullCm >= 2 && s.tankEmptyCm > s.tankFullCm + 5 &&
            s.tankEmptyCm <= 400,
        "tank geometry");
  if (err) *err = nullptr;
  return true;
}

}  // namespace hydro
