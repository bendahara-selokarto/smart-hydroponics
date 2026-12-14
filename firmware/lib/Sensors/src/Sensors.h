// Modul Sensors — membaca semua sensor dan mengubahnya ke besaran fisik.
// Pin diberikan oleh pemanggil (dari include/pins.h), modul ini tidak menyimpan peta GPIO.
#pragma once
#include <Arduino.h>
#include <DHT.h>
#include <DallasTemperature.h>
#include <OneWire.h>
#include "HydroCore.h"

struct SensorPins {
  uint8_t phAdc, ecAdc, oneWire, dht, usTrig, usEcho, floatSw;
  int floatLowLevel;  // level digital saat air di bawah batas
};

class Sensors {
 public:
  explicit Sensors(const SensorPins& p);
  void begin();
  // Non-blocking kecuali ultrasonik (maks ~30 ms). Panggil ~1 Hz.
  void read(const hydro::Settings& s, hydro::SensorData& out);

  // Nilai mentah terakhir untuk kalibrasi (dikirim lewat perintah "get_raw").
  float lastPhVolt() const { return phVolt_; }
  float lastEcVolt() const { return ecVolt_; }
  float lastDistanceCm() const { return distCm_; }

 private:
  float readAdcVolt(uint8_t pin);
  float readDistanceCm();

  SensorPins p_;
  OneWire ow_;
  DallasTemperature ds_;
  DHT dht_;
  uint32_t lastDhtMs_ = 0;
  bool dsRequested_ = false;
  float waterTemp_ = NAN, airTemp_ = NAN, humidity_ = NAN;
  float phVolt_ = NAN, ecVolt_ = NAN, distCm_ = NAN;
  uint8_t dhtFails_ = 0, dsFails_ = 0;
};
