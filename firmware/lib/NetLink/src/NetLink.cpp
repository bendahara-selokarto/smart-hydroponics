#include "NetLink.h"

void NetLink::begin(const NetConfig& cfg, MsgHandler handler) {
  cfg_ = cfg;
  wifiBackoff_ = cfg_.wifiRetryMin;
  mqttBackoff_ = cfg_.mqttRetryMin;

  uint64_t mac = ESP.getEfuseMac();
  snprintf(clientId_, sizeof(clientId_), "hydro-%04X%08X", (uint16_t)(mac >> 32), (uint32_t)mac);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(cfg_.ssid, cfg_.pass);
  wifiNext_ = millis() + wifiBackoff_;

  mqtt_.setServer(cfg_.host, cfg_.port);
  mqtt_.setCallback(handler);
  mqtt_.setBufferSize(cfg_.bufferSize);
  mqtt_.setKeepAlive(15);
  mqtt_.setSocketTimeout(3);
}

void NetLink::tryWifi(uint32_t now) {
  if ((int32_t)(now - wifiNext_) < 0) return;
  log_w("WiFi putus, mencoba ulang (backoff %u ms)", wifiBackoff_);
  WiFi.disconnect();
  WiFi.begin(cfg_.ssid, cfg_.pass);
  wifiNext_ = now + wifiBackoff_;
  wifiBackoff_ = min(wifiBackoff_ * 2, cfg_.wifiRetryMax);
}

void NetLink::tryMqtt(uint32_t now) {
  if ((int32_t)(now - mqttNext_) < 0) return;
  snprintf(topicBuf_, sizeof(topicBuf_), "%s/status", cfg_.topicBase);
  bool ok = mqtt_.connect(clientId_, cfg_.user, cfg_.mqttPass, topicBuf_, 1, true, cfg_.lwtPayload);
  if (ok) {
    snprintf(topicBuf_, sizeof(topicBuf_), "%s/cmd", cfg_.topicBase);
    mqtt_.subscribe(topicBuf_, 1);
    mqttBackoff_ = cfg_.mqttRetryMin;
    connectedEvt_ = true;
    reconnects_++;
    log_i("MQTT tersambung sebagai %s", clientId_);
  } else {
    log_w("MQTT gagal (state %d), coba lagi %u ms", mqtt_.state(), mqttBackoff_);
    mqttNext_ = now + mqttBackoff_;
    mqttBackoff_ = min(mqttBackoff_ * 2, cfg_.mqttRetryMax);
  }
}

void NetLink::loop() {
  uint32_t now = millis();
  if (!wifiUp()) {
    tryWifi(now);
    return;
  }
  wifiBackoff_ = cfg_.wifiRetryMin;
  if (!mqtt_.connected()) {
    tryMqtt(now);
    return;
  }
  mqtt_.loop();
}

bool NetLink::publish(const char* suffix, const char* payload, bool retained) {
  if (!mqtt_.connected()) return false;
  snprintf(topicBuf_, sizeof(topicBuf_), "%s/%s", cfg_.topicBase, suffix);
  return mqtt_.publish(topicBuf_, payload, retained);
}

bool NetLink::takeConnectedEvent() {
  bool e = connectedEvt_;
  connectedEvt_ = false;
  return e;
}
