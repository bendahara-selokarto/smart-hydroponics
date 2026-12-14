// Modul Settings — penyimpanan parameter di NVS (flash) ESP32.
// Data disimpan sebagai blob + versi; jika rusak/tidak valid, default dipakai.
#pragma once
#include "HydroCore.h"

class SettingsStore {
 public:
  // Muat dari NVS. Mengembalikan false jika memakai default.
  bool load(hydro::Settings& out);
  bool save(const hydro::Settings& s);
  void reset();
};
