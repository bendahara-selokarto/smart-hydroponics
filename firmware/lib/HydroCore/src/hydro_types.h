// HydroCore — tipe data inti Smart Hydroponics.
// Modul ini TIDAK bergantung pada Arduino agar bisa diuji di PC (native).
#pragma once
#include <stdint.h>
#include <math.h>

namespace hydro {

enum class Mode : uint8_t { AUTO = 0, MANUAL = 1 };

enum class Output : uint8_t { PUMP = 0, AERATOR = 1 };

// Hasil pembacaan sensor. Nilai NAN berarti sensor tidak valid / rusak / tidak terpasang.
struct SensorData {
  float ph = NAN;
  float ec = NAN;         // mS/cm, sudah dikompensasi ke 25 °C
  float tds = NAN;        // ppm
  float waterTemp = NAN;  // °C
  float airTemp = NAN;    // °C
  float humidity = NAN;   // %RH
  float levelPct = NAN;   // 0..100 % (sensor ultrasonik)
  bool levelSwitchLow = false;  // saklar pelampung: true = air di bawah batas aman
};

// Kode alarm. Nilai enum = posisi bit pada bitmask alarm.
enum AlarmCode : uint8_t {
  ALM_PH_LOW = 0,
  ALM_PH_HIGH,
  ALM_EC_LOW,
  ALM_EC_HIGH,
  ALM_WTEMP_LOW,
  ALM_WTEMP_HIGH,
  ALM_ATEMP_HIGH,
  ALM_HUM_HIGH,
  ALM_LEVEL_LOW,      // peringatan: level di bawah levelWarnPct
  ALM_DRY_RUN,        // kritis: pompa diputus karena air kurang
  ALM_SENSOR_PH,
  ALM_SENSOR_EC,
  ALM_SENSOR_WTEMP,
  ALM_SENSOR_AIR,
  ALM_SENSOR_LEVEL,
  ALM_COUNT
};

const char* alarmName(uint8_t code);
bool alarmIsCritical(uint8_t code);

inline bool isValid(float v) { return !isnan(v); }

}  // namespace hydro
