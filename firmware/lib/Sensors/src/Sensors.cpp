#include "Sensors.h"

using namespace hydro;

static const int ADC_SAMPLES = 15;
static const uint8_t MAX_FAILS = 3;  // berapa kali gagal berturut-turut sebelum dianggap rusak

Sensors::Sensors(const SensorPins& p) : p_(p), ow_(p.oneWire), ds_(&ow_), dht_(p.dht, DHT22) {}

void Sensors::begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(p_.phAdc, ADC_11db);
  analogSetPinAttenuation(p_.ecAdc, ADC_11db);
  pinMode(p_.usTrig, OUTPUT);
  digitalWrite(p_.usTrig, LOW);
  pinMode(p_.usEcho, INPUT);
  pinMode(p_.floatSw, INPUT_PULLUP);
  ds_.begin();
  ds_.setResolution(12);
  ds_.setWaitForConversion(false);  // konversi asinkron, tidak memblokir
  dht_.begin();
}

float Sensors::readAdcVolt(uint8_t pin) {
  float v[ADC_SAMPLES];
  for (int i = 0; i < ADC_SAMPLES; i++) {
    v[i] = analogReadMilliVolts(pin) / 1000.0f;  // memakai kalibrasi eFuse ADC
    delayMicroseconds(200);
  }
  return median(v, ADC_SAMPLES);
}

float Sensors::readDistanceCm() {
  float v[3];
  int n = 0;
  for (int i = 0; i < 3; i++) {
    digitalWrite(p_.usTrig, LOW);
    delayMicroseconds(4);
    digitalWrite(p_.usTrig, HIGH);
    delayMicroseconds(20);  // JSN-SR04T butuh pulsa >10 us
    digitalWrite(p_.usTrig, LOW);
    unsigned long us = pulseIn(p_.usEcho, HIGH, 30000UL);  // timeout ~5 m
    if (us > 0) v[n++] = us / 58.0f;
    delay(10);
  }
  return n >= 2 ? median(v, n) : NAN;
}

void Sensors::read(const Settings& s, SensorData& out) {
  // Suhu air (DS18B20): ambil hasil konversi sebelumnya lalu minta konversi baru.
  if (dsRequested_) {
    float t = ds_.getTempCByIndex(0);
    // -127 = terputus; 85 = nilai power-on (belum terkonversi)
    if (t == DEVICE_DISCONNECTED_C || t == 85.0f || t < -10.0f || t > 60.0f) {
      if (++dsFails_ >= MAX_FAILS) waterTemp_ = NAN;
    } else {
      waterTemp_ = t;
      dsFails_ = 0;
    }
  }
  ds_.requestTemperatures();
  dsRequested_ = true;

  // Udara (DHT22): maksimal 0.5 Hz
  uint32_t now = millis();
  if (now - lastDhtMs_ >= 2000) {
    lastDhtMs_ = now;
    float t = dht_.readTemperature();
    float h = dht_.readHumidity();
    if (isnan(t) || isnan(h)) {
      if (++dhtFails_ >= MAX_FAILS) airTemp_ = humidity_ = NAN;
    } else {
      airTemp_ = t;
      humidity_ = h;
      dhtFails_ = 0;
    }
  }

  phVolt_ = readAdcVolt(p_.phAdc);
  ecVolt_ = readAdcVolt(p_.ecAdc);
  distCm_ = readDistanceCm();

  out.waterTemp = waterTemp_;
  out.airTemp = airTemp_;
  out.humidity = humidity_;
  out.ph = phFromVoltage(phVolt_, s);
  out.ec = ecFromVoltage(ecVolt_, waterTemp_, s);
  out.tds = tdsFromEc(out.ec, s);
  out.levelPct = levelFromDistance(distCm_, s);
  out.levelSwitchLow = digitalRead(p_.floatSw) == p_.floatLowLevel;
}
