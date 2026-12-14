// Konfigurasi build firmware. Kredensial jaringan TIDAK disimpan di sini:
// salin include/secrets.example.h menjadi include/secrets.h (diabaikan git).
#pragma once

#define FW_VERSION "1.0.0"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#warning "include/secrets.h tidak ditemukan - memakai secrets.example.h"
#include "secrets.example.h"
#endif

// Identitas node (multi-node): topik = <TOPIC_ROOT>/<SITE_ID>/<NODE_ID>/...
#ifndef SITE_ID
#define SITE_ID "gh1"
#endif
#ifndef NODE_ID
#define NODE_ID "tandon-01"
#endif
#define TOPIC_ROOT "hydro"

// Penjadwalan task
#define CONTROL_PERIOD_MS     200    // loop kontrol 5 Hz
#define SENSOR_PERIOD_MS      1000   // baca sensor 1 Hz (DHT22 dibaca tiap 2 s)
#define STATE_HEARTBEAT_MS    30000  // kirim state meski tidak berubah
#define WDT_TIMEOUT_S         10     // task watchdog

// Reconnect (exponential backoff)
#define WIFI_RETRY_MIN_MS     2000
#define WIFI_RETRY_MAX_MS     60000
#define MQTT_RETRY_MIN_MS     2000
#define MQTT_RETRY_MAX_MS     30000
#define MQTT_BUFFER_SIZE      1536
