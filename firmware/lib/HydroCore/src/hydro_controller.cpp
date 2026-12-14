#include "hydro_controller.h"

namespace hydro {

static const char* const ALARM_NAMES[ALM_COUNT] = {
    "PH_LOW",       "PH_HIGH",       "EC_LOW",       "EC_HIGH",       "WTEMP_LOW",
    "WTEMP_HIGH",   "ATEMP_HIGH",    "HUM_HIGH",     "LEVEL_LOW",     "DRY_RUN",
    "SENSOR_PH",    "SENSOR_EC",     "SENSOR_WTEMP", "SENSOR_AIR",    "SENSOR_LEVEL",
};

const char* alarmName(uint8_t code) { return code < ALM_COUNT ? ALARM_NAMES[code] : "UNKNOWN"; }

bool alarmIsCritical(uint8_t code) { return code == ALM_DRY_RUN || code == ALM_SENSOR_LEVEL; }

void Controller::begin(uint32_t nowMs) {
  mode_ = Mode::AUTO;  // selalu mulai di AUTO setelah boot (fail-safe)
  req_ = Outputs{};
  out_ = Outputs{};
  alarms_ = 0;
  pumpPhaseOn_ = aerPhaseOn_ = true;
  pumpPhaseStart_ = aerPhaseStart_ = nowMs;
  dryRun_ = false;
  levelConfirmed_ = false;  // pompa ditahan sampai level air terkonfirmasi aman
  lowPending_ = okPending_ = false;
  pumpLastOff_ = aerLastOff_ = nowMs;
  lastManualMs_ = nowMs;
  manualTimeoutEvt_ = false;
  for (uint8_t i = 0; i < ALM_COUNT; i++) {
    condState_[i] = false;
    condSince_[i] = nowMs;
  }
  started_ = true;
}

void Controller::setMode(Mode m, uint32_t nowMs) {
  if (m == mode_) return;
  mode_ = m;
  if (m == Mode::MANUAL) {
    req_ = out_;  // pertahankan keadaan saat ini, tidak ada lonjakan
    lastManualMs_ = nowMs;
  } else {
    pumpPhaseOn_ = aerPhaseOn_ = true;  // mulai ulang siklus jadwal
    pumpPhaseStart_ = aerPhaseStart_ = nowMs;
  }
}

bool Controller::setManual(Output o, bool on, uint32_t nowMs) {
  if (mode_ != Mode::MANUAL) return false;
  if (o == Output::PUMP) req_.pump = on;
  else req_.aerator = on;
  lastManualMs_ = nowMs;
  return true;
}

bool Controller::takeManualTimeoutEvent() {
  bool e = manualTimeoutEvt_;
  manualTimeoutEvt_ = false;
  return e;
}

static bool schedulePhase(bool& phaseOn, uint32_t& start, uint16_t onSec, uint16_t offSec, uint32_t now) {
  if (onSec == 0) return false;
  if (offSec == 0) return true;
  uint32_t dur = (uint32_t)(phaseOn ? onSec : offSec) * 1000UL;
  if (now - start >= dur) {
    phaseOn = !phaseOn;
    start = now;
  }
  return phaseOn;
}

void Controller::runSchedule(uint32_t nowMs, const Settings& s) {
  req_.pump = schedulePhase(pumpPhaseOn_, pumpPhaseStart_, s.pumpOnSec, s.pumpOffSec, nowMs);
  req_.aerator = schedulePhase(aerPhaseOn_, aerPhaseStart_, s.aeratorOnSec, s.aeratorOffSec, nowMs);
}

void Controller::runDryRun(uint32_t nowMs, const SensorData& d, const Settings& s) {
  const bool swLow = s.useFloatSwitch && d.levelSwitchLow;
  const bool usValid = isValid(d.levelPct);
  bool low, ok;
  if (swLow) {
    low = true;  // saklar pelampung menang: proteksi perangkat keras
    ok = false;
  } else if (usValid) {
    low = d.levelPct < s.levelCutPct;
    ok = d.levelPct >= s.levelRestorePct;
  } else {
    // Sensor ultrasonik rusak: aman hanya jika saklar pelampung aktif dan tidak low.
    low = !s.useFloatSwitch;
    ok = s.useFloatSwitch;
  }

  if (low) {
    if (!lowPending_) { lowPending_ = true; lowSince_ = nowMs; }
  } else {
    lowPending_ = false;
  }
  if (ok) {
    if (!okPending_) { okPending_ = true; okSince_ = nowMs; }
  } else {
    okPending_ = false;
  }

  if (!dryRun_ && lowPending_ && nowMs - lowSince_ >= DRY_RUN_TRIP_MS) dryRun_ = true;
  if (dryRun_ && okPending_ && nowMs - okSince_ >= DRY_RUN_RESTORE_MS) dryRun_ = false;
  if (!levelConfirmed_ && okPending_ && nowMs - okSince_ >= DRY_RUN_TRIP_MS) levelConfirmed_ = true;
}

void Controller::debounce(uint8_t code, bool cond, uint32_t nowMs, uint32_t delayMs) {
  if (cond != condState_[code]) {
    condState_[code] = cond;
    condSince_[code] = nowMs;
  }
  const uint32_t bit = 1UL << code;
  const bool active = alarms_ & bit;
  if (cond != active && nowMs - condSince_[code] >= delayMs) {
    if (cond) alarms_ |= bit;
    else alarms_ &= ~bit;
  }
}

void Controller::runAlarms(uint32_t nowMs, const SensorData& d, const Settings& s) {
  const uint32_t dl = (uint32_t)s.alarmDelaySec * 1000UL;

  const bool phV = isValid(d.ph);
  debounce(ALM_PH_LOW, phV && d.ph < s.phMin, nowMs, dl);
  debounce(ALM_PH_HIGH, phV && d.ph > s.phMax, nowMs, dl);
  debounce(ALM_SENSOR_PH, !phV, nowMs, dl);

  const bool ecV = isValid(d.ec);
  debounce(ALM_EC_LOW, ecV && d.ec < s.ecMin, nowMs, dl);
  debounce(ALM_EC_HIGH, ecV && d.ec > s.ecMax, nowMs, dl);
  debounce(ALM_SENSOR_EC, !ecV, nowMs, dl);

  const bool wtV = isValid(d.waterTemp);
  debounce(ALM_WTEMP_LOW, wtV && d.waterTemp < s.wtMin, nowMs, dl);
  debounce(ALM_WTEMP_HIGH, wtV && d.waterTemp > s.wtMax, nowMs, dl);
  debounce(ALM_SENSOR_WTEMP, !wtV, nowMs, dl);

  const bool atV = isValid(d.airTemp), rhV = isValid(d.humidity);
  debounce(ALM_ATEMP_HIGH, atV && d.airTemp > s.atMax, nowMs, dl);
  debounce(ALM_HUM_HIGH, rhV && d.humidity > s.rhMax, nowMs, dl);
  debounce(ALM_SENSOR_AIR, !atV || !rhV, nowMs, dl);

  const bool lvV = isValid(d.levelPct);
  debounce(ALM_LEVEL_LOW, (lvV && d.levelPct < s.levelWarnPct) || (s.useFloatSwitch && d.levelSwitchLow),
           nowMs, dl);
  debounce(ALM_SENSOR_LEVEL, !lvV, nowMs, dl);

  // DRY_RUN mengikuti status interlock secara langsung (sudah punya debounce sendiri).
  if (dryRun_) alarms_ |= (1UL << ALM_DRY_RUN);
  else alarms_ &= ~(1UL << ALM_DRY_RUN);
}

void Controller::applyOutput(bool& actual, bool want, uint32_t& lastOffMs, uint32_t nowMs, const Settings& s) {
  if (!want) {
    if (actual) {
      actual = false;  // mematikan selalu segera
      lastOffMs = nowMs;
    }
    return;
  }
  if (!actual && nowMs - lastOffMs >= (uint32_t)s.minSwitchSec * 1000UL) actual = true;
}

void Controller::update(uint32_t nowMs, const SensorData& d, const Settings& s) {
  if (!started_) begin(nowMs);

  if (mode_ == Mode::MANUAL && s.manualTimeoutMin > 0 &&
      nowMs - lastManualMs_ >= (uint32_t)s.manualTimeoutMin * 60000UL) {
    setMode(Mode::AUTO, nowMs);
    manualTimeoutEvt_ = true;
  }

  if (mode_ == Mode::AUTO) runSchedule(nowMs, s);

  runDryRun(nowMs, d, s);
  runAlarms(nowMs, d, s);

  const bool pumpAllowed = !dryRun_ && levelConfirmed_;
  applyOutput(out_.pump, req_.pump && pumpAllowed, pumpLastOff_, nowMs, s);
  applyOutput(out_.aerator, req_.aerator, aerLastOff_, nowMs, s);
}

}  // namespace hydro
