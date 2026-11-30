// data.js — EEG-türevi CSV okuma, temizleme, normalleştirme ve özetleme.
// DOM/THREE'ye bağımlı DEĞİLDİR (Node'da test edilir). analysis.html ve sahne aynı kodu kullanır.
//
// Beklenen sütunlar: elapsed_s, attention, meditation, calm, arousal (+ opsiyonel valid, signal_flag, participant_label)
// NOT: attention / meditation / calm / arousal, kulaklığın ürettiği 0–100 arası TÜRETİLMİŞ (ve büyük olasılıkla
// tescilli algoritmalı) göstergelerdir. Ham EEG, duygu veya anı içeriği DEĞİLDİR.

export const SIGNALS = Object.freeze(['attention', 'meditation', 'calm', 'arousal']);

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function parseCsv(text) {
  const lines = String(text).replace(/^﻿/, '').trim().split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 3) throw new Error('CSV çok kısa (en az başlık + 2 satır gerekir).');

  const sep = [',', ';', '\t']
    .map((s) => ({ s, n: lines[0].split(s).length }))
    .sort((a, b) => b.n - a.n)[0].s;
  const headers = lines[0].split(sep).map((h) => h.trim().toLowerCase());
  const missing = SIGNALS.filter((s) => headers.indexOf(s) < 0);
  if (missing.length) throw new Error(`CSV'de eksik sütun(lar): ${missing.join(', ')}`);

  const ix = (name) => headers.indexOf(name);
  const iT = ix('elapsed_s');
  const iValid = ix('valid');
  const iFlag = ix('signal_flag');
  const iLabel = ix('participant_label');

  const rows = [];
  for (let k = 1; k < lines.length; k++) {
    const f = lines[k].split(sep);
    const row = { t: iT >= 0 ? Number(f[iT]) : k - 1, flag: iFlag >= 0 ? (f[iFlag] || '').trim() : 'good' };
    row.label = iLabel >= 0 ? (f[iLabel] || '').trim() : '';
    let finite = Number.isFinite(row.t);
    for (const s of SIGNALS) {
      const v = Number(f[ix(s)]);
      row[s] = v;
      if (!Number.isFinite(v)) finite = false;
    }
    const flagged = iValid >= 0 ? Number(f[iValid]) !== 1 : row.flag === 'poor';
    row.valid = finite && !flagged;
    rows.push(row);
  }
  return rows;
}

/** Geçersiz örneklerin yerine komşu geçerli örnekler arasında doğrusal ara değer (geometri sürekliliği için). */
export function fillInvalid(values, valid) {
  const n = values.length;
  const out = new Float64Array(n);
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) if (valid[i]) { if (first < 0) first = i; last = i; }
  if (first < 0) throw new Error('Hiç geçerli örnek yok.');
  for (let i = 0; i < n; i++) {
    if (valid[i]) { out[i] = values[i]; continue; }
    if (i < first) { out[i] = values[first]; continue; }
    if (i > last) { out[i] = values[last]; continue; }
    let a = i - 1;
    while (!valid[a]) a--;
    let b = i + 1;
    while (!valid[b]) b++;
    out[i] = values[a] + ((values[b] - values[a]) * (i - a)) / (b - a);
  }
  return out;
}

/** Ortalanmış hareketli ortalama (pencere tek sayı; kenarlarda pencere kısalır). */
export function movingAverage(values, width = 5) {
  const n = values.length;
  const h = Math.floor(width / 2);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(n - 1, i + h); j++) { s += values[j]; c++; }
    out[i] = s / c;
  }
  return out;
}

/**
 * Satırlardan çizim/mekân serisi üretir.
 *  raw    : kayıttaki değerler (olduğu gibi)
 *  norm   : 0–1; min–max, YALNIZCA geçerli örneklerden hesaplanır; geçersizler ara değerle doldurulur
 *  smooth : norm üzerinde hareketli ortalama (mekânsal davranışı sürer)
 */
export function buildSeries(rows, { smoothWidth = 5 } = {}) {
  const n = rows.length;
  const valid = new Uint8Array(n);
  for (let i = 0; i < n; i++) valid[i] = rows[i].valid ? 1 : 0;

  const series = {
    n,
    label: rows[0] && rows[0].label ? rows[0].label : 'participant',
    t: Float64Array.from(rows, (r) => r.t),
    valid,
    flag: rows.map((r) => r.flag),
    raw: {},
    norm: {},
    smooth: {},
    range: {},
    smoothWidth,
  };

  for (const s of SIGNALS) {
    const raw = Float64Array.from(rows, (r) => r[s]);
    series.raw[s] = raw;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      if (valid[i] && Number.isFinite(raw[i])) { lo = Math.min(lo, raw[i]); hi = Math.max(hi, raw[i]); }
    }
    if (!Number.isFinite(lo)) throw new Error('Hiç geçerli örnek yok.');
    series.range[s] = [lo, hi];
    const filled = fillInvalid(raw, valid);
    const norm = new Float64Array(n);
    for (let i = 0; i < n; i++) norm[i] = hi > lo ? clamp01((filled[i] - lo) / (hi - lo)) : 0.5;
    series.norm[s] = norm;
    series.smooth[s] = movingAverage(norm, smoothWidth);
  }
  return series;
}

/** Fraksiyonel indekste (doğrusal ara değerli) smooth değeri. */
export function sampleAt(series, signal, idx) {
  const a = series.smooth[signal];
  const i = Math.max(0, Math.min(series.n - 1, idx));
  const i0 = Math.floor(i);
  const i1 = Math.min(series.n - 1, i0 + 1);
  return a[i0] + (a[i1] - a[i0]) * (i - i0);
}

function pearson(x, y, mask) {
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < x.length; i++) if (mask[i]) { n++; sx += x[i]; sy += y[i]; }
  if (n < 3) return NaN;
  const mx = sx / n;
  const my = sy / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < x.length; i++) {
    if (!mask[i]) continue;
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
}

/** Betimleyici özet: yalnızca GEÇERLİ örneklerden. */
export function summarize(series) {
  const { n, valid } = series;
  const validCount = valid.reduce((a, b) => a + b, 0);
  const stats = {};
  for (const s of SIGNALS) {
    const v = [];
    for (let i = 0; i < n; i++) if (valid[i]) v.push(series.raw[s][i]);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    stats[s] = { mean, sd, min: Math.min(...v), max: Math.max(...v) };
  }
  const corr = {};
  for (const a of SIGNALS) {
    corr[a] = {};
    for (const b of SIGNALS) corr[a][b] = pearson(series.raw[a], series.raw[b], valid);
  }

  const thirds = [0, 1, 2].map((k) => {
    const from = Math.floor((n * k) / 3);
    const to = Math.floor((n * (k + 1)) / 3);
    const out = { from, to };
    for (const s of SIGNALS) {
      let sum = 0, c = 0;
      for (let i = from; i < to; i++) if (valid[i]) { sum += series.raw[s][i]; c++; }
      out[s] = c ? sum / c : NaN;
    }
    return out;
  });

  // Geçersiz (valid=0) ardışık bölgeler
  const invalidRuns = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const bad = i < n && !valid[i];
    if (bad && start < 0) start = i;
    if (!bad && start >= 0) { invalidRuns.push([start, i - 1]); start = -1; }
  }
  const poorCount = series.flag.filter((f) => f === 'poor').length;

  // Yerel attention tepeleri (±4 sn içinde en yüksek, eşik üstü) — yalnızca geçerli örnekler
  const peaks = [];
  const att = series.raw.attention;
  for (let i = 0; i < n; i++) {
    if (!valid[i] || att[i] < 75) continue;
    let isMax = true;
    for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) if (valid[j] && att[j] > att[i]) { isMax = false; break; }
    if (isMax && (!peaks.length || i - peaks[peaks.length - 1] > 4)) peaks.push(i);
  }

  return {
    n,
    validCount,
    invalidCount: n - validCount,
    validRatio: validCount / n,
    poorCount,
    durationS: series.t[n - 1] - series.t[0],
    stats,
    corr,
    thirds,
    invalidRuns,
    attentionPeaks: peaks,
  };
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
