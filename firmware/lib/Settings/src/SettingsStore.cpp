#include "SettingsStore.h"
#include <Preferences.h>

static const char* NS = "hydro";
static const char* KEY = "settings";

bool SettingsStore::load(hydro::Settings& out) {
  Preferences p;
  hydro::Settings s;
  bool ok = false;
  if (p.begin(NS, true)) {
    ok = p.getBytesLength(KEY) == sizeof(s) && p.getBytes(KEY, &s, sizeof(s)) == sizeof(s) &&
         hydro::validateSettings(s, nullptr);
    p.end();
  }
  out = ok ? s : hydro::defaultSettings();
  return ok;
}

bool SettingsStore::save(const hydro::Settings& s) {
  if (!hydro::validateSettings(s, nullptr)) return false;
  Preferences p;
  if (!p.begin(NS, false)) return false;
  bool ok = p.putBytes(KEY, &s, sizeof(s)) == sizeof(s);
  p.end();
  return ok;
}

void SettingsStore::reset() {
  Preferences p;
  if (p.begin(NS, false)) {
    p.clear();
    p.end();
  }
}
