// HydroCore — parameter sistem (setpoint, jadwal, kalibrasi) dan validasinya.
#pragma once
#include <stdint.h>

namespace hydro {

static const uint16_t SETTINGS_VERSION = 1;

struct Settings {
  uint16_t version;

  // --- Jadwal mode AUTO (detik). off=0 -> nyala terus, on=0 -> mati terus.
  uint16_t pumpOnSec;
  uint16_t pumpOffSec;
  uint16_t aeratorOnSec;
  uint16_t aeratorOffSec;

  // --- Batas alarm
  float phMin, phMax;
  float ecMin, ecMax;          // mS/cm
  float wtMin, wtMax;          // suhu air °C
  float atMax;                 // suhu udara °C
  float rhMax;                 // kelembapan %RH

  // --- Proteksi level / dry-run (persen)
  float levelWarnPct;          // alarm peringatan
  float levelCutPct;           // pompa diputus (dry-run)
  float levelRestorePct;       // pompa boleh jalan lagi (histeresis)
  bool useFloatSwitch;         // gunakan saklar pelampung sebagai proteksi redundan

  // --- Perilaku
  uint16_t alarmDelaySec;      // kondisi harus bertahan selama ini sebelum alarm aktif/hilang
  uint16_t manualTimeoutMin;   // MANUAL kembali ke AUTO jika tidak ada perintah (0 = tidak pernah)
  uint16_t minSwitchSec;       // jeda minimum sebelum relay boleh ON lagi (anti short-cycle)
  uint16_t telemetrySec;       // interval kirim telemetri

  // --- Kalibrasi sensor
  float phSlope, phOffset;     // pH = slope * V + offset
  float ecK;                   // faktor koreksi EC
  float tdsFactor;             // ppm = EC(uS/cm) * tdsFactor
  float tankEmptyCm;           // jarak ultrasonik saat tandon kosong
  float tankFullCm;            // jarak ultrasonik saat tandon penuh
};

Settings defaultSettings();

// Mengembalikan true jika valid. Jika tidak, *err diisi pesan singkat (statis).
bool validateSettings(const Settings& s, const char** err);

}  // namespace hydro
