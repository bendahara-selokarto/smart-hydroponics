// Unit test lapisan database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';

test('UT-D01 telemetri tersimpan dan teragregasi per bucket', () => {
  const db = openDb(':memory:');
  db.touchNode('gh1/a', 'gh1', 'a');
  const t0 = 1_700_000_010_000; // kelipatan 30 s agar bucket sejajar
  for (let i = 0; i < 12; i++) db.insertTelemetry('gh1/a', t0 + i * 5000, { ph: 6 + (i % 2) * 0.2, ec: 1.5, wt: null, pump: true });
  const pts = db.telemetryHistory('gh1/a', t0, t0 + 60000, 30);
  assert.equal(pts.length, 2);
  assert.equal(pts[0].n, 6);
  assert.ok(Math.abs(pts[0].ph - 6.1) < 1e-9);
  assert.equal(pts[0].wt, null); // sensor invalid tetap null
  assert.equal(db.getNode('gh1/a').latest.ts, t0 + 55000);
  db.close();
});

test('UT-D02 siklus hidup alarm: raise idempoten, clear, ack', () => {
  const db = openDb(':memory:');
  db.touchNode('gh1/a', 'gh1', 'a');
  const a = db.raiseAlarm('gh1/a', 'PH_HIGH', 'warning', 7.1, 1000);
  assert.ok(a.id);
  assert.equal(db.raiseAlarm('gh1/a', 'PH_HIGH', 'warning', 7.2, 2000), null); // sudah terbuka
  assert.equal(db.listAlarms({ active: true }).length, 1);
  const acked = db.ackAlarm(a.id, 'budi', 3000);
  assert.equal(acked.acked_by, 'budi');
  const cleared = db.clearAlarm('gh1/a', 'PH_HIGH', 4000);
  assert.equal(cleared.cleared_at, 4000);
  assert.equal(db.listAlarms({ active: true }).length, 0);
  assert.ok(db.raiseAlarm('gh1/a', 'PH_HIGH', 'warning', 7.3, 5000)); // kejadian baru
  db.close();
});

test('UT-D03 retensi menghapus data lama saja', () => {
  const db = openDb(':memory:');
  db.touchNode('gh1/a', 'gh1', 'a');
  db.insertTelemetry('gh1/a', 1000, { ph: 6 });
  db.insertTelemetry('gh1/a', 9000, { ph: 6 });
  const r = db.purgeOlderThan(5000);
  assert.equal(r.telemetry, 1);
  assert.equal(db.telemetryRaw('gh1/a', 0, 1e13).length, 1);
  db.close();
});

test('UT-D04 node retained tidak dianggap terlihat; stale check menangkap last_seen NULL', () => {
  const db = openDb(':memory:');
  db.touchNode('gh1/a', 'gh1', 'a', false);
  assert.equal(db.getNode('gh1/a').lastSeen, null);
  db.setOnline('gh1/a', true);
  assert.deepEqual(db.staleNodes(Date.now()), ['gh1/a']);
  db.close();
});
