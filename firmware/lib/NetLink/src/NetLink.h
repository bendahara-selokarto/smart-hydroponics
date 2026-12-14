// Modul NetLink — koneksi WiFi + MQTT dengan reconnect otomatis (exponential backoff).
// Seluruh fungsi non-blocking kecuali MQTT connect (dibatasi socket timeout 3 s).
// Gangguan jaringan TIDAK memengaruhi kontrol: kontrol berjalan di task terpisah.
#pragma once
#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>

struct NetConfig {
  const char* ssid;
  const char* pass;
  const char* host;
  uint16_t port;
  const char* user;
  const char* mqttPass;
  const char* topicBase;   // contoh: "hydro/gh1/tandon-01"
  const char* lwtPayload;  // payload retained saat node putus (topik <base>/status)
  uint32_t wifiRetryMin, wifiRetryMax, mqttRetryMin, mqttRetryMax;
  uint16_t bufferSize;
};

class NetLink {
 public:
  typedef void (*MsgHandler)(const char* topic, const uint8_t* payload, unsigned int len);

  void begin(const NetConfig& cfg, MsgHandler handler);
  void loop();

  bool wifiUp() const { return WiFi.status() == WL_CONNECTED; }
  bool mqttUp() { return mqtt_.connected(); }
  int rssi() const { return wifiUp() ? WiFi.RSSI() : 0; }
  uint32_t reconnects() const { return reconnects_; }

  // suffix: "telemetry", "state", ... -> "<topicBase>/<suffix>"
  bool publish(const char* suffix, const char* payload, bool retained = false);

  // true sekali setiap kali MQTT baru (ulang) tersambung.
  bool takeConnectedEvent();

 private:
  void tryWifi(uint32_t now);
  void tryMqtt(uint32_t now);

  NetConfig cfg_{};
  WiFiClient net_;
  PubSubClient mqtt_{net_};
  char clientId_[48] = {0};
  char topicBuf_[128] = {0};
  uint32_t wifiNext_ = 0, mqttNext_ = 0, wifiBackoff_ = 0, mqttBackoff_ = 0;
  bool connectedEvt_ = false;
  uint32_t reconnects_ = 0;
};
