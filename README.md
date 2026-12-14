# Smart Hydroponics

Sistem monitoring & kontrol hidroponik berbasis ESP32: firmware dengan kontrol lokal dan fail-safe,
komunikasi MQTT (Mosquitto, JSON), backend + database, dan dashboard web lokal. Dirancang dari
prototipe satu tandon dan siap dikembangkan menjadi greenhouse multi-node.

```
Sensor ─► ESP32 (kontrol + proteksi lokal) ─► relay pompa/aerator
              │ MQTT/JSON (WiFi LAN)
              ▼
         Mosquitto ◄──► Backend Node.js ──► SQLite
                              │ HTTP + SSE
                              ▼
                        Dashboard web
```

## Coba sekarang (tanpa perangkat keras)

```bash
cd backend && npm install
node tools/dev-broker.js                 # terminal 1
npm start                                # terminal 2 → http://localhost:8080
npm run simulate -- --nodes 3 --drain    # terminal 3: node virtual
```

## Fitur

| Kebutuhan | Implementasi |
|---|---|
| Monitoring pH, EC/TDS, suhu air, suhu & kelembapan udara, level tandon | `firmware/lib/Sensors`, dashboard real-time (SSE) |
| Pompa sirkulasi & aerator, mode AUTO/MANUAL | `firmware/lib/HydroCore` (jadwal siklus), kontrol dari dashboard |
| Pengaturan setpoint | 26 parameter, divalidasi di server **dan** node, disimpan di flash ESP32 |
| Proteksi dry-run | Ultrasonik + saklar pelampung redundan, histeresis, berlaku juga di MANUAL |
| Alarm & fail-safe | 15 kode alarm node + NODE_OFFLINE, debounce, watchdog, timeout manual, relay OFF saat boot |
| Grafik histori | Agregasi otomatis 1 jam–7 hari, pita target, tabel, ekspor CSV |
| MQTT + reconnect | Backoff eksponensial di node, Last Will, pesan retained, reconnect backend teruji |
| Tanpa internet | Semua di LAN; dashboard tanpa CDN; kontrol tetap jalan saat server/WiFi mati |
| Multi-node | Topik `hydro/<site>/<node>/…`, pendaftaran node otomatis, tab per node |

## Deliverables

| # | Deliverable | Lokasi |
|---|---|---|
| 1 | Source code firmware | [`firmware/`](firmware/) |
| 2 | Source code backend | [`backend/`](backend/) |
| 3 | Source code frontend | [`frontend/`](frontend/) |
| 4 | Konfigurasi MQTT broker | [`broker/`](broker/) |
| 5 | Struktur database | [`backend/src/schema.sql`](backend/src/schema.sql), [`docs/database.md`](docs/database.md) |
| 6 | Dokumentasi API & MQTT | [`docs/rest-api.md`](docs/rest-api.md), [`docs/mqtt-api.md`](docs/mqtt-api.md) |
| 7 | Diagram arsitektur software | [`docs/arsitektur.md`](docs/arsitektur.md) |
| 8 | Test case & laporan pengujian | [`docs/pengujian.md`](docs/pengujian.md) |
| 9 | Dokumentasi instalasi & penggunaan | [`docs/instalasi.md`](docs/instalasi.md) |
| – | Dokumentasi per modul | [`docs/firmware.md`](docs/firmware.md), [`docs/backend-frontend.md`](docs/backend-frontend.md) |

## Status

- ✅ Firmware terkompilasi untuk ESP32; 24/24 unit test logika kontrol lulus.
- ✅ Backend: 18/18 unit & integrasi end-to-end lulus (termasuk reconnect dan Last Will).
- ⏳ **Peta GPIO masih DRAFT** (`firmware/include/pins.h`) — menunggu persetujuan tim hardware.
- ⏳ Uji perangkat keras HT-01…HT-12 dan uji sistem MT-01…MT-07 belum dijalankan (lihat pengujian.md).

## Ketentuan pengembangan

- Satu fitur = satu branch, gabung lewat pull request; jalankan `npm test` dan `pio test -e native` sebelumnya.
- Perubahan format pesan MQTT → perbarui `docs/mqtt-api.md`, `firmware/lib/Protocol`, dan `backend/src/protocol.js` bersamaan; naikkan `v` bila tidak kompatibel.
- GPIO hanya di `firmware/include/pins.h`, dan hanya diubah dengan persetujuan tim hardware.
- Logika keselamatan hanya di `firmware/lib/HydroCore`, wajib disertai unit test.
- Jangan commit `firmware/include/secrets.h` atau `backend/.env`.

## Lisensi

[MIT](LICENSE). Perangkat lunak ini disediakan "apa adanya" tanpa jaminan. Pengguna bertanggung jawab
memastikan instalasi listrik, pompa, dan proteksi perangkat keras aman sebelum dipakai.
