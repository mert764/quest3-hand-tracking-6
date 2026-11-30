import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, buildSeries } from '../js/data.js';
import { buildSpiral, rightNormal } from '../js/spiral.js';
import { SHELL, paletteAt, ringParams, profilePoint, buildSkin, buildRibs, buildFloorLines, particleSeeds } from '../js/shell.js';

const series = buildSeries(parseCsv(readFileSync(new URL('../data/student_a.csv', import.meta.url), 'utf8')));
const sp = buildSpiral(series.n, { r0: 6, b: 1.3, ds: 0.45 });
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} ≈ ${b}`);

test('palet uç ve orta noktaları', () => {
  assert.deepEqual(paletteAt(0).map((v) => +v.toFixed(2)), [0.36, 0.49, 1]);
  assert.deepEqual(paletteAt(0.5).map((v) => +v.toFixed(2)), [0.76, 0.09, 0.47]);
  assert.deepEqual(paletteAt(1).map((v) => +v.toFixed(2)), [1, 0.7, 0.42]);
  assert.deepEqual(paletteAt(5), paletteAt(1));
});

test('halka parametreleri aralıklarda; geçersiz örnek hayalet', () => {
  let ghosts = 0;
  for (let i = 0; i < series.n; i++) {
    const p = ringParams(series, i);
    if (p.ghost) {
      ghosts++;
      assert.equal(p.h, SHELL.ghost.h);
      continue;
    }
    assert.ok(p.h >= SHELL.attention[0] - 1e-9 && p.h <= SHELL.attention[1] + 1e-9);
    assert.ok(p.w >= SHELL.meditation[0] - 1e-9 && p.w <= SHELL.meditation[1] + 1e-9);
    assert.ok(Math.abs(p.lean) <= SHELL.lean + 1e-9);
  }
  assert.equal(ghosts, 59);
});

test('profil: uçlar zeminde (y=0, ±w), tepe yüksekliği h', () => {
  const p = { h: 3, w: 2, lean: 0 };
  const a = profilePoint(0, p), b = profilePoint(Math.PI, p), t = profilePoint(Math.PI / 2, p);
  near(a.lat, 2); near(a.y, 0, 1e-12);
  near(b.lat, -2); near(b.y, 0, 1e-12);
  near(t.y, 3); near(t.lat, 0, 1e-12);
  assert.ok(profilePoint(Math.PI / 2, { h: 3, w: 2, lean: 0.5 }).lat > 0.49, 'pozitif lean tepeyi sağa iter');
});

test('skin: boyutlar, geçerli indeksler, alfa 0–1, zemin noktaları y≈0, tepe yüksekliği', () => {
  const sk = buildSkin(series, sp);
  assert.equal(sk.pos.length, series.n * SHELL.K * 3);
  assert.equal(sk.col.length, series.n * SHELL.K * 4);
  const maxIdx = series.n * SHELL.K - 1;
  for (const v of sk.idx) assert.ok(v <= maxIdx);
  for (let c = 3; c < sk.col.length; c += 4) assert.ok(sk.col[c] >= 0 && sk.col[c] <= 0.4);
  for (const v of sk.pos) assert.ok(Number.isFinite(v));
  // ilk halkanın ilk noktası zeminde
  near(sk.pos[1], 0, 1e-9);
  // orta nokta (k = (K-1)/2 değil çift K için yaklaşık tepe) yüksekliği, ring parametresine yakın
  const i = 100, p = ringParams(series, i);
  let top = 0;
  for (let k = 0; k < SHELL.K; k++) top = Math.max(top, sk.pos[(i * SHELL.K + k) * 3 + 1]);
  assert.ok(top <= p.h + 1e-6 && top > p.h * 0.97, `${top} vs ${p.h}`);
});

test('skin: komşu halkalar arası sıçrama makul (yüzey sürekli)', () => {
  const sk = buildSkin(series, sp);
  let worst = 0;
  for (let i = 0; i < series.n - 1; i++) {
    if (!series.valid[i] || !series.valid[i + 1]) continue; // hayalet geçişleri bilinçli ani
    for (let k = 0; k < SHELL.K; k++) {
      const a = (i * SHELL.K + k) * 3, b = ((i + 1) * SHELL.K + k) * 3;
      worst = Math.max(worst, Math.hypot(sk.pos[a] - sk.pos[b], sk.pos[a + 1] - sk.pos[b + 1], sk.pos[a + 2] - sk.pos[b + 2]));
    }
  }
  assert.ok(worst < 1.6, `en büyük halka-arası mesafe ${worst}`);
});

test('kaburgalar, zemin çizgileri, parçacıklar: boyut ve geçerlilik', () => {
  const ribs = buildRibs(series, sp);
  assert.equal(ribs.count, Math.ceil((series.n - 1) / SHELL.ribEvery) + 1);
  for (const v of ribs.idx) assert.ok(v < ribs.pos.length / 3);
  const fl = buildFloorLines(series, sp);
  for (const v of fl.idx) assert.ok(v < fl.pos.length / 3);
  const pa = particleSeeds(series, sp, 500);
  assert.equal(pa.base.length, 1500);
  for (const v of pa.alpha) assert.ok(v > 0 && v <= 1);
  const again = particleSeeds(series, sp, 500);
  assert.deepEqual(Array.from(pa.base.slice(0, 30)), Array.from(again.base.slice(0, 30)), 'aynı tohum aynı bulut');
});

test('komşu kollar çakışmaz: iki sarım arası mesafe > en geniş kabuk + lean', () => {
  const turn = 2 * Math.PI * 1.3;
  assert.ok(turn > 2 * (SHELL.meditation[1] + SHELL.lean) + 1);
  const n = rightNormal(sp, 10);
  near(Math.hypot(n.x, n.z), 1, 1e-9);
});

test('yılankavi yol: adım ≈ ds, süreklilik, yaw teğetle uyumlu, sıralar kabuk genişliğinden çok açık', async () => {
  const { buildMeander } = await import('../js/spiral.js');
  const mp = buildMeander(series.n, { rowLen: 44, gap: 16, ds: 0.45 });
  let maxStep = 0, minStep = Infinity;
  for (let i = 0; i < series.n - 1; i++) {
    const d = Math.hypot(mp.x[i + 1] - mp.x[i], mp.z[i + 1] - mp.z[i]);
    maxStep = Math.max(maxStep, d); minStep = Math.min(minStep, d);
  }
  assert.ok(maxStep < 0.4501 && minStep > 0.44, `adım ${minStep}..${maxStep}`);
  for (const i of [0, 90, 150, 300, 500]) {
    near(-Math.sin(mp.yaw[i]), mp.tx[i], 1e-9);
    near(-Math.cos(mp.yaw[i]), mp.tz[i], 1e-9);
    near(Math.hypot(mp.tx[i], mp.tz[i]), 1, 1e-9);
  }
  // başka bir sıradaki hiçbir nokta, ilk 10 noktanın 16 m'den fazla yakınına gelmez (kollar çakışmaz)
  const closeFar = (a, b) => Math.hypot(mp.x[a] - mp.x[b], mp.z[a] - mp.z[b]);
  let minOther = Infinity;
  for (let i = 0; i < 90; i++) for (let j = 250; j < series.n; j++) minOther = Math.min(minOther, closeFar(i, j));
  assert.ok(minOther > 2 * (SHELL.meditation[1] + SHELL.lean) + 3, `komşu sıra mesafesi ${minOther}`);
});
