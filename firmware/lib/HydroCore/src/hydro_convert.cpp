#include "hydro_convert.h"

namespace hydro {

float phFromVoltage(float volt, const Settings& s) {
  if (!isValid(volt) || volt < 0.05f || volt > 3.25f) return NAN;  // rail = probe lepas
  float ph = s.phSlope * volt + s.phOffset;
  if (ph < 0.0f || ph > 14.0f) return NAN;
  return ph;
}

float ecFromVoltage(float volt, float waterTempC, const Settings& s) {
  if (!isValid(volt) || volt < 0.0f || volt > 3.0f) return NAN;
  float t = isValid(waterTempC) ? waterTempC : 25.0f;
  float comp = volt / (1.0f + 0.02f * (t - 25.0f));
  // Kurva modul Gravity analog TDS/EC (uS/cm), dikalikan faktor kalibrasi.
  float us = (133.42f * comp * comp * comp - 255.86f * comp * comp + 857.39f * comp) * s.ecK;
  if (us < 0.0f) us = 0.0f;
  return us / 1000.0f;
}

float tdsFromEc(float ecMsCm, const Settings& s) {
  if (!isValid(ecMsCm)) return NAN;
  return ecMsCm * 1000.0f * s.tdsFactor;
}

float levelFromDistance(float distCm, const Settings& s) {
  if (!isValid(distCm) || distCm <= 0.0f) return NAN;
  // Toleransi: 5 cm di atas "penuh" (riak air), 20 cm di bawah "kosong".
  if (distCm < s.tankFullCm - 5.0f || distCm > s.tankEmptyCm + 20.0f) return NAN;
  float pct = (s.tankEmptyCm - distCm) / (s.tankEmptyCm - s.tankFullCm) * 100.0f;
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return pct;
}

float median(float* v, int n) {
  if (n <= 0) return NAN;
  for (int i = 1; i < n; i++) {  // insertion sort, n kecil
    float x = v[i];
    int j = i - 1;
    while (j >= 0 && v[j] > x) { v[j + 1] = v[j]; j--; }
    v[j + 1] = x;
  }
  return (n & 1) ? v[n / 2] : 0.5f * (v[n / 2 - 1] + v[n / 2]);
}

}  // namespace hydro
