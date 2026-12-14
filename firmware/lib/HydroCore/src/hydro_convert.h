// HydroCore — konversi nilai mentah sensor ke besaran fisik (murni, bisa diuji di PC).
#pragma once
#include "hydro_settings.h"
#include "hydro_types.h"

namespace hydro {

// Tegangan modul pH (V) -> pH. NAN jika di luar rentang wajar (probe lepas / rusak).
float phFromVoltage(float volt, const Settings& s);

// Tegangan modul EC/TDS (V) + suhu air -> EC mS/cm terkompensasi 25 °C.
// Suhu NAN -> dianggap 25 °C. Hasil NAN jika tegangan tidak wajar.
float ecFromVoltage(float volt, float waterTempC, const Settings& s);

// EC mS/cm -> TDS ppm.
float tdsFromEc(float ecMsCm, const Settings& s);

// Jarak ultrasonik (cm) -> level persen (0..100). NAN jika di luar rentang wajar.
float levelFromDistance(float distCm, const Settings& s);

// Median dari n sampel (array diubah urutannya). n <= 32.
float median(float* v, int n);

}  // namespace hydro
