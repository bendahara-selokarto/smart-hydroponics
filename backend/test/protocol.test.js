// Unit test kontrak protokol sisi server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTopic, buildCommand, validateConfigPatch, resolveTs } from '../src/protocol.js';
import { pickBucketSec } from '../src/api.js';

test('UT-B01 parseTopic menerima topik valid dan menolak yang tidak valid', () => {
  assert.deepEqual(parseTopic('hydro/gh1/tandon-01/telemetry', 'hydro'), {
    site: 'gh1', node: 'tandon-01', kind: 'telemetry', nodeId: 'gh1/tandon-01',
  });
  assert.equal(parseTopic('hydro/gh1/tandon-01/cmd', 'hydro'), null); // cmd bukan pesan dari node
  assert.equal(parseTopic('other/gh1/n/telemetry', 'hydro'), null);
  assert.equal(parseTopic('hydro/gh1/n/x/telemetry', 'hydro'), null);
  assert.equal(parseTopic('hydro/g h/n/telemetry', 'hydro'), null);
});

test('UT-B02 buildCommand memvalidasi perintah', () => {
  assert.deepEqual(buildCommand({ cmd: 'set_mode', mode: 'MANUAL' }).cmd, { cmd: 'set_mode', mode: 'MANUAL' });
  assert.ok(buildCommand({ cmd: 'set_mode', mode: 'manual' }).error);
  assert.ok(buildCommand({ cmd: 'set_output', target: 'pump', on: 'yes' }).error);
  assert.ok(buildCommand({ cmd: 'set_output', target: 'heater', on: true }).error);
  assert.ok(buildCommand({ cmd: 'rm -rf' }).error);
  assert.deepEqual(buildCommand({ cmd: 'reboot', extra: 1 }).cmd, { cmd: 'reboot' });
});

test('UT-B03 validateConfigPatch: tipe, rentang, dan relasi antar field', () => {
  assert.equal(validateConfigPatch({ phMin: 5.8 }), null);
  assert.match(validateConfigPatch({ phMin: 'x' }), /number/);
  assert.match(validateConfigPatch({ pumpOnSec: 1.5 }), /integer/);
  assert.match(validateConfigPatch({ phMax: 20 }), /within/);
  assert.match(validateConfigPatch({ hacker: 1 }), /unknown/);
  assert.match(validateConfigPatch({ phMin: 7 }, { phMin: 5.5, phMax: 6.5 }), /phMin must be < phMax/);
  assert.match(validateConfigPatch({ levelRestorePct: 10 }, { levelCutPct: 15 }), /levelCutPct/);
  assert.match(validateConfigPatch({}), /empty/);
});

test('UT-B04 resolveTs memakai waktu server bila jam node belum sinkron', () => {
  const now = 1_765_000_000_000;
  assert.equal(resolveTs(0, now), now);
  assert.equal(resolveTs(now / 1000 - 10, now), now - 10000);
  assert.equal(resolveTs(now / 1000 + 5 * 86400, now), now); // meleset jauh
});

test('UT-B05 pickBucketSec membatasi jumlah titik grafik', () => {
  assert.equal(pickBucketSec(0, 3600e3, 5), 30);      // 1 jam -> 120 titik
  assert.equal(pickBucketSec(0, 60e3 * 30, 5), 5);     // 30 menit -> data mentah
  assert.ok(7 * 86400 / pickBucketSec(0, 7 * 86400e3, 5) <= 600);
});
