// Modul Protocol — encode/decode payload JSON MQTT (lihat docs/mqtt-api.md).
// Versi skema payload: field "v". Naikkan jika ada perubahan tidak kompatibel.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include "HydroCore.h"

namespace proto {

static const int SCHEMA_VERSION = 1;

// Gambaran keadaan node yang dibagikan dari task kontrol ke task jaringan.
struct Snapshot {
  hydro::SensorData data;
  hydro::Outputs out;
  hydro::Outputs req;
  hydro::Mode mode = hydro::Mode::AUTO;
  uint32_t alarms = 0;
  bool dryRun = false;
  bool pumpInterlocked = true;
  hydro::Settings settings;
  uint32_t uptimeS = 0;
  float phVolt = NAN, ecVolt = NAN, distCm = NAN;
};

enum class CmdType : uint8_t { SET_MODE, SET_OUTPUT, SET_CONFIG, GET_CONFIG, GET_STATE, GET_RAW, RESET_CONFIG, REBOOT };

struct Command {
  CmdType type;
  char id[40];
  hydro::Mode mode;
  hydro::Output target;
  bool on;
  hydro::Settings settings;  // hasil gabungan (current + perubahan), sudah divalidasi
};

// Parse perintah. `current` dipakai sebagai dasar untuk set_config parsial.
bool parseCommand(const char* payload, size_t len, const hydro::Settings& current, Command& out,
                  const char** err);

// Semua fungsi encode mengembalikan panjang string, 0 jika buffer kurang.
size_t encodeTelemetry(const Snapshot& s, uint32_t seq, uint32_t epoch, char* buf, size_t cap);
size_t encodeState(const Snapshot& s, int rssi, const char* fw, uint32_t epoch, char* buf, size_t cap);
size_t encodeConfig(const hydro::Settings& s, char* buf, size_t cap);
size_t encodeRaw(const Snapshot& s, char* buf, size_t cap);
size_t encodeAlarmEvent(uint8_t code, bool active, float value, uint32_t epoch, char* buf, size_t cap);
size_t encodeInfoEvent(const char* type, const char* msg, uint32_t epoch, char* buf, size_t cap);
size_t encodeAck(const char* id, bool ok, const char* err, char* buf, size_t cap);
size_t encodeStatus(bool online, const char* fw, char* buf, size_t cap);

}  // namespace proto
