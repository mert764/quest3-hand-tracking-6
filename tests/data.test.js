import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, buildSeries, summarize, fillInvalid, movingAverage, sampleAt, formatTime } from '../js/data.js';
import { buildSpiral, nearestIndex, pointAt, rightNormal } from '../js/spiral.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const csv = readFileSync(new URL('../data/student_a.csv', import.meta.url), 'utf8');

test('gerçek veri seti ayrıştırılır: 561 satır, 502 geçerli, 11 poor', () => {
  const rows = parseCsv(csv);
  assert.equal(rows.length, 561);
  const s = buildSeries(rows);
  const sum = summarize(s);
  assert.equal(sum.validCount, 502);
  assert.equal(sum.invalidCount, 59);
  assert.equal(sum.poorCount, 11);
  assert.equal(sum.durationS, 560);
  near(sum.stats.attention.mean, 49.1, 0.05);
  near(sum.stats.meditation.mean, 51.0, 0.05);
  near(sum.corr.calm.arousal, -0.934, 0.005);
  near(sum.corr.attention.attention, 1, 1e-9);
});

test('normalizasyon yalnızca geçerli örneklerden; 0–1 aralığında; geçersiz sınır dışı yaratmaz', () => {
  const s = buildSeries(parseCsv(csv));
  for (const sig of ['attention', 'meditation', 'calm', 'arousal']) {
    let lo = 1, hi = 0;
    for (let i = 0; i < s.n; i++) { lo = Math.min(lo, s.norm[sig][i]); hi = Math.max(hi, s.norm[sig][i]); }
    assert.ok(lo >= 0 && hi <= 1);
    assert.ok(hi > 0.99, 'maksimum ~1');
  }
  assert.equal(s.range.attention[1], 93.1);
  assert.equal(s.range.attention[0], 6.3);
});

test('fillInvalid: ara değer ve kenarlar', () => {
  const out = fillInvalid([5, 0, 0, 11, 0], [1, 0, 0, 1, 0]);
  assert.deepEqual(Array.from(out), [5, 7, 9, 11, 11]);
  assert.throws(() => fillInvalid([1, 2], [0, 0]));
});

test('movingAverage: sabit seri sabit kalır, tek tepe yayılır', () => {
  assert.deepEqual(Array.from(movingAverage([2, 2, 2, 2], 3)), [2, 2, 2, 2]);
  const r = movingAverage([0, 0, 9, 0, 0], 3);
  near(r[2], 3);
  near(r[1], 3);
});

test('geçersiz sütun / kısa dosya anlaşılır hata verir', () => {
  assert.throws(() => parseCsv('a,b\n1,2'), /kısa/);
  assert.throws(() => parseCsv('elapsed_s,attention\n0,1\n1,2\n2,3'), /eksik sütun/);
});

test('ayraç (; ve tab) ve valid sütunsuz dosya', () => {
  const rows = parseCsv('attention;meditation;calm;arousal;signal_flag\n10;20;30;40;good\n11;21;31;41;poor\n12;22;32;42;good');
  assert.equal(rows.length, 3);
  assert.equal(rows[1].valid, false);
  assert.equal(rows[0].valid, true);
});

test('sampleAt: fraksiyonel indeks doğrusal', () => {
  const s = buildSeries(parseCsv(csv), { smoothWidth: 1 });
  const a = s.smooth.attention;
  near(sampleAt(s, 'attention', 10.5), (a[10] + a[11]) / 2);
  near(sampleAt(s, 'attention', -5), a[0]);
  near(sampleAt(s, 'attention', 9999), a[s.n - 1]);
});

test('özet: attention tepeleri ve geçersiz bölgeler', () => {
  const sum = summarize(buildSeries(parseCsv(csv)));
  assert.ok(sum.attentionPeaks.includes(34) || sum.attentionPeaks.includes(35));
  assert.ok(sum.attentionPeaks.includes(366) || sum.attentionPeaks.includes(365));
  assert.ok(sum.invalidRuns.length > 10);
  assert.equal(sum.thirds.length, 3);
  assert.ok(sum.thirds[0].meditation > sum.thirds[2].meditation, 'meditation kayıt boyunca düşer');
});

test('formatTime', () => {
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(125.4), '02:05');
});

test('spiral: komşu örnek arası ≈ ds, kollar çakışmaz, yaw yürüme yönüyle uyumlu', () => {
  const sp = buildSpiral(561, { r0: 5, b: 1, ds: 0.45 });
  for (let i = 0; i < 560; i += 7) {
    const d = Math.hypot(sp.x[i + 1] - sp.x[i], sp.z[i + 1] - sp.z[i]);
    near(d, 0.45, 0.01);
  }
  // iki sarım arası mesafe 2πb ≈ 6.28 m (> koridor + duvarlar)
  assert.ok(2 * Math.PI * sp.b > 5);
  // yaw: ileri vektör (−sin yaw, −cos yaw) teğetle aynı
  for (const i of [0, 100, 400]) {
    near(-Math.sin(sp.yaw[i]), sp.tx[i], 1e-9);
    near(-Math.cos(sp.yaw[i]), sp.tz[i], 1e-9);
  }
  // sağ normal, ileri × yukarı
  const n = rightNormal(sp, 50);
  near(n.x * sp.tx[50] + n.z * sp.tz[50], 0, 1e-12);
});

test('nearestIndex ve pointAt', () => {
  const sp = buildSpiral(561);
  const hit = nearestIndex(sp, sp.x[123] + 0.05, sp.z[123] - 0.05);
  assert.equal(hit.index, 123);
  const hint = nearestIndex(sp, sp.x[123], sp.z[123], 120, 20);
  assert.equal(hint.index, 123);
  const p = pointAt(sp, 10.5);
  near(p.x, (sp.x[10] + sp.x[11]) / 2, 1e-9);
  const q = pointAt(sp, 99999);
  near(q.x, sp.x[560]);
});
