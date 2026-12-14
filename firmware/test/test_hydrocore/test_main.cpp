// Unit test HydroCore (logika kontrol & keselamatan).
// Jalankan: `pio test -e native` atau `bash test/host/run_tests.sh` (g++).
#include <string.h>
#include <unity.h>
#include "HydroCore.h"

using namespace hydro;

static Settings S;
static Controller C;
static uint32_t now;

static SensorData goodData() {
  SensorData d;
  d.ph = 6.0f; d.ec = 1.8f; d.tds = 900; d.waterTemp = 24; d.airTemp = 28; d.humidity = 70;
  d.levelPct = 80; d.levelSwitchLow = false;
  return d;
}

// Jalankan controller dari now sampai now+ms dengan langkah 200 ms.
static void runFor(uint32_t ms, const SensorData& d) {
  uint32_t end = now + ms;
  while (now < end) { now += 200; C.update(now, d, S); }
}

void setUp() {
  S = defaultSettings();
  S.pumpOnSec = 60; S.pumpOffSec = 60; S.minSwitchSec = 5; S.alarmDelaySec = 10;
  now = 1000;
  C = Controller();
  C.begin(now);
}
void tearDown() {}

// ---------- Settings ----------
void test_default_settings_valid() {
  const char* err = "x";
  TEST_ASSERT_TRUE(validateSettings(defaultSettings(), &err));
  TEST_ASSERT_TRUE(err == nullptr);
}

void test_settings_reject_bad_level_hysteresis() {
  Settings s = defaultSettings();
  s.levelCutPct = 30; s.levelRestorePct = 20;
  const char* err = nullptr;
  TEST_ASSERT_FALSE(validateSettings(s, &err));
  TEST_ASSERT_TRUE(err != nullptr);
}

void test_settings_reject_ph_inverted() {
  Settings s = defaultSettings();
  s.phMin = 7; s.phMax = 6;
  TEST_ASSERT_FALSE(validateSettings(s, nullptr));
}

void test_settings_reject_nan() {
  Settings s = defaultSettings();
  s.ecMax = NAN;
  TEST_ASSERT_FALSE(validateSettings(s, nullptr));
}

// ---------- Konversi ----------
void test_level_conversion() {
  Settings s = defaultSettings();  // kosong 50 cm, penuh 10 cm
  TEST_ASSERT_FLOAT_WITHIN(0.01, 100.0, levelFromDistance(10, s));
  TEST_ASSERT_FLOAT_WITHIN(0.01, 0.0, levelFromDistance(50, s));
  TEST_ASSERT_FLOAT_WITHIN(0.01, 50.0, levelFromDistance(30, s));
  TEST_ASSERT_TRUE(isnan(levelFromDistance(0, s)));
  TEST_ASSERT_TRUE(isnan(levelFromDistance(200, s)));
}

void test_ph_conversion_and_fault() {
  Settings s = defaultSettings();
  s.phSlope = -5.7f; s.phOffset = 21.34f;
  TEST_ASSERT_FLOAT_WITHIN(0.05, 7.0, phFromVoltage(2.516f, s));
  TEST_ASSERT_TRUE(isnan(phFromVoltage(0.0f, s)));   // probe lepas
  TEST_ASSERT_TRUE(isnan(phFromVoltage(3.3f, s)));
}

void test_ec_temperature_compensation() {
  Settings s = defaultSettings();
  float ec25 = ecFromVoltage(1.0f, 25.0f, s);
  float ec30 = ecFromVoltage(1.0f, 30.0f, s);
  TEST_ASSERT_TRUE(ec25 > 0.5f && ec25 < 1.0f);
  TEST_ASSERT_TRUE(ec30 < ec25);  // air lebih hangat -> nilai kompensasi lebih rendah
  TEST_ASSERT_FLOAT_WITHIN(0.5, 367.5, tdsFromEc(0.735f, s));
}

void test_median() {
  float v[5] = {5, 1, 100, 3, 2};
  TEST_ASSERT_FLOAT_WITHIN(0.001, 3.0, median(v, 5));
}

// ---------- Kontrol AUTO ----------
void test_boot_starts_auto_pump_off_until_level_confirmed() {
  SensorData d = goodData();
  C.update(now += 200, d, S);
  TEST_ASSERT_TRUE(C.mode() == Mode::AUTO);
  TEST_ASSERT_FALSE(C.outputs().pump);  // belum terkonfirmasi & minSwitch
  runFor(6000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
  TEST_ASSERT_TRUE(C.outputs().aerator);
}

void test_auto_pump_cycle() {
  SensorData d = goodData();
  runFor(6000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
  runFor(60000, d);  // fase ON 60 s habis
  TEST_ASSERT_FALSE(C.outputs().pump);
  runFor(60000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
}

void test_pump_continuous_when_off_zero() {
  S.pumpOffSec = 0;
  SensorData d = goodData();
  runFor(300000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
}

// ---------- Dry-run ----------
void test_dry_run_trips_on_low_level() {
  SensorData d = goodData();
  S.pumpOffSec = 0;
  runFor(6000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
  d.levelPct = 10;  // di bawah levelCutPct 15
  runFor(1000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);  // belum lewat DRY_RUN_TRIP_MS
  runFor(1600, d);
  TEST_ASSERT_TRUE(C.dryRun());
  TEST_ASSERT_FALSE(C.outputs().pump);
  TEST_ASSERT_TRUE(C.outputs().aerator);  // aerator tidak terpengaruh
  TEST_ASSERT_TRUE(C.alarms() & (1UL << ALM_DRY_RUN));
}

void test_dry_run_trips_on_float_switch_even_if_ultrasonic_ok() {
  SensorData d = goodData();
  S.pumpOffSec = 0;
  runFor(6000, d);
  d.levelSwitchLow = true;  // ultrasonik masih 80%
  runFor(2400, d);
  TEST_ASSERT_TRUE(C.dryRun());
  TEST_ASSERT_FALSE(C.outputs().pump);
}

void test_dry_run_hysteresis_and_restore_delay() {
  SensorData d = goodData();
  S.pumpOffSec = 0;
  runFor(6000, d);
  d.levelPct = 10;
  runFor(3000, d);
  TEST_ASSERT_TRUE(C.dryRun());
  d.levelPct = 20;  // di antara cut (15) dan restore (25): tetap trip
  runFor(30000, d);
  TEST_ASSERT_TRUE(C.dryRun());
  d.levelPct = 30;
  runFor(5000, d);
  TEST_ASSERT_TRUE(C.dryRun());  // belum 10 s
  runFor(6000, d);
  TEST_ASSERT_FALSE(C.dryRun());
  runFor(6000, d);  // minSwitch
  TEST_ASSERT_TRUE(C.outputs().pump);
}

void test_level_sensor_fault_without_float_switch_is_failsafe() {
  S.useFloatSwitch = false;
  S.pumpOffSec = 0;
  SensorData d = goodData();
  runFor(6000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
  d.levelPct = NAN;
  runFor(3000, d);
  TEST_ASSERT_FALSE(C.outputs().pump);
}

void test_level_sensor_fault_with_float_switch_keeps_running() {
  S.pumpOffSec = 0;
  SensorData d = goodData();
  runFor(6000, d);
  d.levelPct = NAN;
  runFor(15000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
  TEST_ASSERT_TRUE(C.alarms() & (1UL << ALM_SENSOR_LEVEL));
}

// ---------- MANUAL ----------
void test_manual_rejected_in_auto() {
  TEST_ASSERT_FALSE(C.setManual(Output::PUMP, true, now));
}

void test_manual_control_and_interlock() {
  SensorData d = goodData();
  runFor(6000, d);
  C.setMode(Mode::MANUAL, now);
  TEST_ASSERT_TRUE(C.setManual(Output::PUMP, false, now));
  runFor(1000, d);
  TEST_ASSERT_FALSE(C.outputs().pump);
  TEST_ASSERT_TRUE(C.setManual(Output::PUMP, true, now));
  runFor(6000, d);
  TEST_ASSERT_TRUE(C.outputs().pump);
  d.levelPct = 5;  // interlock dry-run tetap berlaku di MANUAL
  runFor(3000, d);
  TEST_ASSERT_FALSE(C.outputs().pump);
  TEST_ASSERT_TRUE(C.requested().pump);
}

void test_manual_timeout_reverts_to_auto() {
  S.manualTimeoutMin = 1;
  SensorData d = goodData();
  C.setMode(Mode::MANUAL, now);
  runFor(59000, d);
  TEST_ASSERT_TRUE(C.mode() == Mode::MANUAL);
  runFor(2000, d);
  TEST_ASSERT_TRUE(C.mode() == Mode::AUTO);
  TEST_ASSERT_TRUE(C.takeManualTimeoutEvent());
  TEST_ASSERT_FALSE(C.takeManualTimeoutEvent());
}

void test_anti_short_cycle() {
  SensorData d = goodData();
  runFor(6000, d);
  C.setMode(Mode::MANUAL, now);
  C.setManual(Output::AERATOR, false, now);
  runFor(200, d);
  TEST_ASSERT_FALSE(C.outputs().aerator);
  C.setManual(Output::AERATOR, true, now);
  runFor(2000, d);
  TEST_ASSERT_FALSE(C.outputs().aerator);  // masih dalam minSwitchSec
  runFor(3200, d);
  TEST_ASSERT_TRUE(C.outputs().aerator);
}

// ---------- Alarm ----------
void test_alarm_debounce() {
  SensorData d = goodData();
  d.ph = 7.5f;
  runFor(5000, d);
  TEST_ASSERT_FALSE(C.alarms() & (1UL << ALM_PH_HIGH));
  runFor(6000, d);
  TEST_ASSERT_TRUE(C.alarms() & (1UL << ALM_PH_HIGH));
  d.ph = 6.0f;
  runFor(5000, d);
  TEST_ASSERT_TRUE(C.alarms() & (1UL << ALM_PH_HIGH));  // masih ditahan
  runFor(6000, d);
  TEST_ASSERT_FALSE(C.alarms() & (1UL << ALM_PH_HIGH));
}

void test_sensor_fault_alarm() {
  SensorData d = goodData();
  d.waterTemp = NAN;
  runFor(11000, d);
  TEST_ASSERT_TRUE(C.alarms() & (1UL << ALM_SENSOR_WTEMP));
  TEST_ASSERT_FALSE(C.alarms() & (1UL << ALM_WTEMP_HIGH));
}

void test_millis_wraparound() {
  now = 0xFFFFFFFFUL - 3000;
  C = Controller();
  C.begin(now);
  S.pumpOffSec = 0;
  SensorData d = goodData();
  for (int i = 0; i < 60; i++) { now += 200; C.update(now, d, S); }  // melewati overflow
  TEST_ASSERT_TRUE(C.outputs().pump);
}

void test_alarm_names() {
  TEST_ASSERT_EQUAL_STRING("DRY_RUN", alarmName(ALM_DRY_RUN));
  TEST_ASSERT_EQUAL_STRING("SENSOR_LEVEL", alarmName(ALM_SENSOR_LEVEL));
  TEST_ASSERT_TRUE(alarmIsCritical(ALM_DRY_RUN));
}

int main(int, char**) {
  UNITY_BEGIN();
  RUN_TEST(test_default_settings_valid);
  RUN_TEST(test_settings_reject_bad_level_hysteresis);
  RUN_TEST(test_settings_reject_ph_inverted);
  RUN_TEST(test_settings_reject_nan);
  RUN_TEST(test_level_conversion);
  RUN_TEST(test_ph_conversion_and_fault);
  RUN_TEST(test_ec_temperature_compensation);
  RUN_TEST(test_median);
  RUN_TEST(test_boot_starts_auto_pump_off_until_level_confirmed);
  RUN_TEST(test_auto_pump_cycle);
  RUN_TEST(test_pump_continuous_when_off_zero);
  RUN_TEST(test_dry_run_trips_on_low_level);
  RUN_TEST(test_dry_run_trips_on_float_switch_even_if_ultrasonic_ok);
  RUN_TEST(test_dry_run_hysteresis_and_restore_delay);
  RUN_TEST(test_level_sensor_fault_without_float_switch_is_failsafe);
  RUN_TEST(test_level_sensor_fault_with_float_switch_keeps_running);
  RUN_TEST(test_manual_rejected_in_auto);
  RUN_TEST(test_manual_control_and_interlock);
  RUN_TEST(test_manual_timeout_reverts_to_auto);
  RUN_TEST(test_anti_short_cycle);
  RUN_TEST(test_alarm_debounce);
  RUN_TEST(test_sensor_fault_alarm);
  RUN_TEST(test_millis_wraparound);
  RUN_TEST(test_alarm_names);
  return UNITY_END();
}
