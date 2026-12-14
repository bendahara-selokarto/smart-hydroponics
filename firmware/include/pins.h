// =====================================================================
//  PETA GPIO — SATU-SATUNYA TEMPAT DEFINISI PIN
// ---------------------------------------------------------------------
//  STATUS: DRAFT — MENUNGGU KONFIRMASI TIM HARDWARE.
//  Sesuai ketentuan proyek, nilai di file ini TIDAK BOLEH diubah tanpa
//  persetujuan tim hardware. Setelah disetujui, catat di docs/firmware.md
//  (bagian "Peta GPIO") beserta tanggal & nama penyetuju.
//
//  Catatan teknis:
//   - Sensor analog WAJIB di ADC1 (GPIO 32–39); ADC2 tidak bisa dipakai saat WiFi aktif.
//   - GPIO 34–39 hanya input, tanpa pull-up internal.
//   - Hindari strapping pin (0, 2, 5, 12, 15) untuk relay agar tidak "klik" saat boot.
// =====================================================================
#pragma once

#define PIN_PH_ADC          34   // modul pH (PH-4502C / sejenis), output analog
#define PIN_EC_ADC          35   // modul EC/TDS analog
#define PIN_ONEWIRE_WTEMP   4    // DS18B20 suhu air (pull-up 4k7 ke 3V3)
#define PIN_DHT_AIR         16   // DHT22 suhu & kelembapan udara
#define PIN_US_TRIG         17   // ultrasonik waterproof (JSN-SR04T) TRIG
#define PIN_US_ECHO         18   // ECHO (gunakan pembagi tegangan jika modul 5 V)
#define PIN_FLOAT_SWITCH    19   // saklar pelampung batas bawah, INPUT_PULLUP
#define PIN_RELAY_PUMP      26   // relay pompa sirkulasi
#define PIN_RELAY_AERATOR   27   // relay aerator
#define PIN_STATUS_LED      2    // LED status onboard

// Level logika relay. Kebanyakan modul relay optocoupler aktif-LOW.
#define RELAY_ACTIVE_LEVEL  LOW
// Saklar pelampung: level saat air DI BAWAH batas aman (kontak terbuka -> pull-up HIGH).
#define FLOAT_LOW_LEVEL     HIGH
