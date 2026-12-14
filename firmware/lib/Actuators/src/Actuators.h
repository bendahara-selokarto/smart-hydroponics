// Modul Actuators — penggerak relay pompa & aerator.
// Saat begin(), pin di-set ke level OFF SEBELUM dijadikan OUTPUT agar relay
// tidak sempat aktif sesaat ketika boot (fail-safe).
#pragma once
#include <Arduino.h>

class Relay {
 public:
  Relay(uint8_t pin, int activeLevel) : pin_(pin), active_(activeLevel) {}
  void begin() {
    digitalWrite(pin_, active_ == HIGH ? LOW : HIGH);
    pinMode(pin_, OUTPUT);
    digitalWrite(pin_, active_ == HIGH ? LOW : HIGH);
    on_ = false;
  }
  void set(bool on) {
    if (on == on_) return;
    digitalWrite(pin_, on ? active_ : (active_ == HIGH ? LOW : HIGH));
    on_ = on;
  }
  bool isOn() const { return on_; }

 private:
  uint8_t pin_;
  int active_;
  bool on_ = false;
};
