// HydroCore — logika kontrol & keselamatan. Seluruh keputusan keselamatan
// (dry-run, timeout manual, debounce alarm) ada di sini dan berjalan
// sepenuhnya lokal di ESP32, tanpa ketergantungan jaringan.
#pragma once
#include <stdint.h>
#include "hydro_types.h"
#include "hydro_settings.h"

namespace hydro {

// Konstanta keselamatan yang sengaja TIDAK bisa diubah lewat jaringan.
static const uint32_t DRY_RUN_TRIP_MS = 2000;      // level rendah harus bertahan 2 s sebelum trip
static const uint32_t DRY_RUN_RESTORE_MS = 10000;  // level normal harus bertahan 10 s sebelum pulih

struct Outputs {
  bool pump = false;
  bool aerator = false;
};

class Controller {
 public:
  void begin(uint32_t nowMs);

  // Mode. Pindah ke MANUAL mempertahankan keadaan output saat itu.
  void setMode(Mode m, uint32_t nowMs);
  Mode mode() const { return mode_; }

  // Perintah manual. Hanya diterima dalam mode MANUAL. Interlock tetap berlaku.
  bool setManual(Output o, bool on, uint32_t nowMs);

  // Dipanggil periodik (mis. 5 Hz) dengan data sensor terbaru.
  void update(uint32_t nowMs, const SensorData& d, const Settings& s);

  Outputs outputs() const { return out_; }       // keadaan relay sebenarnya
  Outputs requested() const { return req_; }     // keinginan jadwal/manual sebelum interlock
  uint32_t alarms() const { return alarms_; }
  bool dryRun() const { return dryRun_; }
  bool pumpInterlocked() const { return dryRun_ || !levelConfirmed_; }

  // true sekali setelah MANUAL kembali otomatis ke AUTO karena timeout.
  bool takeManualTimeoutEvent();

 private:
  void runSchedule(uint32_t nowMs, const Settings& s);
  void runDryRun(uint32_t nowMs, const SensorData& d, const Settings& s);
  void runAlarms(uint32_t nowMs, const SensorData& d, const Settings& s);
  void debounce(uint8_t code, bool cond, uint32_t nowMs, uint32_t delayMs);
  void applyOutput(bool& actual, bool want, uint32_t& lastOffMs, uint32_t nowMs, const Settings& s);

  Mode mode_ = Mode::AUTO;
  Outputs req_, out_;
  uint32_t alarms_ = 0;

  // jadwal
  bool pumpPhaseOn_ = true, aerPhaseOn_ = true;
  uint32_t pumpPhaseStart_ = 0, aerPhaseStart_ = 0;

  // dry-run
  bool dryRun_ = false;
  bool levelConfirmed_ = false;
  bool lowPending_ = false, okPending_ = false;
  uint32_t lowSince_ = 0, okSince_ = 0;

  // anti short-cycle
  uint32_t pumpLastOff_ = 0, aerLastOff_ = 0;

  // manual
  uint32_t lastManualMs_ = 0;
  bool manualTimeoutEvt_ = false;

  // debounce alarm
  uint32_t condSince_[ALM_COUNT] = {0};
  bool condState_[ALM_COUNT] = {false};

  bool started_ = false;
};

}  // namespace hydro
