// shell.js — NAVE: veriden "kemerli kabuk" geometrisi üreten SAF matematik (THREE'siz; test edilir).
// Her saniye (örnek) bir kemer halkası üretir; halkalar arasında sürekli bir yüzey (skin) örülür.
//
//   yükseklik (tonoz)   ← attention   h = 1.9 … 4.6 m
//   yarı genişlik       ← meditation  w = 1.5 … 2.7 m
//   yan eğim (lean)     ← arousal     ±0.7 m (tonozun tepesi yana kayar)
//   renk                ← arousal     periwinkle → magenta → amber
//   yüzey saydamlığı    ← meditation  (düşük meditation = daha yoğun/kapalı yüzey)
//   geçersiz örnek      → alçak, soluk "hayalet" halka (değer iddia edilmez)
//
// Koordinatlar gerçek metredir. Yol: spiral.js. Halka düzlemi, yolun teğetine diktir.

import { rightNormal } from './spiral.js';

export const SHELL = Object.freeze({
  K: 26, // halka başına profil noktası
  ribEvery: 12, // data fins, spaced to keep the promenade open
  attention: [1.9, 4.6],
  meditation: [1.5, 2.7],
  lean: 0.7,
  ghost: { h: 1.1, w: 1.5 },
  profilePow: 0.85,
  ribWidth: 0.12,
  edgeWidth: 0.09,
  floorHalf: 1.1,
});

const COOL = [0.36, 0.49, 1.0];
const MID = [0.76, 0.09, 0.47];
const WARM = [1.0, 0.7, 0.42];
const lerp = (a, b, t) => a + (b - a) * t;

/** Renk kontrastını açar: veri aralığı ortada toplandığı için 1.45× genişletilir. */
export const tone = (r) => Math.max(0, Math.min(1, 0.5 + (r - 0.5) * 1.45));

/** 0..1 → periwinkle → magenta → amber */
export function paletteAt(t, out = [0, 0, 0]) {
  const x = Math.max(0, Math.min(1, t));
  const [p, q, u] = x < 0.5 ? [COOL, MID, x * 2] : [MID, WARM, (x - 0.5) * 2];
  out[0] = lerp(p[0], q[0], u);
  out[1] = lerp(p[1], q[1], u);
  out[2] = lerp(p[2], q[2], u);
  return out;
}

export function ringParams(series, i) {
  const a = series.smooth.attention[i];
  const m = series.smooth.meditation[i];
  const r = series.smooth.arousal[i];
  if (!series.valid[i]) return { h: SHELL.ghost.h, w: SHELL.ghost.w, lean: 0, ghost: true, a, m, r };
  return {
    h: lerp(SHELL.attention[0], SHELL.attention[1], a),
    w: lerp(SHELL.meditation[0], SHELL.meditation[1], m),
    lean: (r - 0.5) * 2 * SHELL.lean,
    ghost: false,
    a, m, r,
  };
}

/** Halka profili: phi 0..π (sağ zemin → tepe → sol zemin). lat = yola dik yanal, y = yükseklik. */
export function profilePoint(phi, p) {
  const s = Math.sin(phi);
  return { lat: Math.cos(phi) * p.w + p.lean * Math.pow(s, 1.5), y: p.h * Math.pow(s, SHELL.profilePow) };
}

function ringPoint(sp, i, phi, p) {
  const nr = rightNormal(sp, i);
  const pt = profilePoint(phi, p);
  return [sp.x[i] + nr.x * pt.lat, pt.y, sp.z[i] + nr.z * pt.lat];
}

/** Sürekli yüzey: n halka × K nokta, RGBA vertex rengi. */
export function buildSkin(series, sp) {
  const { K } = SHELL;
  const n = series.n;
  const pos = new Float32Array(n * K * 3);
  const col = new Float32Array(n * K * 4);
  const rgb = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const p = ringParams(series, i);
    if (p.ghost) { rgb[0] = 0.62; rgb[1] = 0.62; rgb[2] = 0.7; } else paletteAt(tone(p.r), rgb);
    for (let k = 0; k < K; k++) {
      const phi = (k / (K - 1)) * Math.PI;
      const P = ringPoint(sp, i, phi, p);
      const o = (i * K + k) * 3;
      pos[o] = P[0]; pos[o + 1] = P[1]; pos[o + 2] = P[2];
      const edge = 1 - Math.pow(Math.sin(phi), 2); // 1 zeminde, 0 tepede
      const bright = 0.55 + 0.45 * edge;
      const alpha = p.ghost
        ? 0.1 * (0.4 + 0.6 * edge)
        : (0.05 + 0.24 * (1 - p.m)) * (0.3 + 0.7 * edge) + 0.035;
      const c = (i * K + k) * 4;
      col[c] = rgb[0] * bright; col[c + 1] = rgb[1] * bright; col[c + 2] = rgb[2] * bright; col[c + 3] = alpha;
    }
  }
  const idx = new Uint32Array((n - 1) * (K - 1) * 6);
  let q = 0;
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < K - 1; k++) {
      const a = i * K + k, b = a + 1, c = (i + 1) * K + k, d = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b;
      idx[q++] = b; idx[q++] = c; idx[q++] = d;
    }
  }
  return { pos, col, idx, rings: n, K };
}

/** İnce, parlak kemer kaburgaları (şerit). */
export function buildRibs(series, sp) {
  // Open, vertical data fins replace the old repeated arch profile. Each fin is
  // a freestanding screen beside the promenade, so the visitor remains in an atrium.
  const { ribEvery } = SHELL;
  const ids = [];
  for (let i = 0; i < series.n; i += ribEvery) ids.push(i);
  if (ids[ids.length - 1] !== series.n - 1) ids.push(series.n - 1);
  const pos = new Float32Array(ids.length * 4 * 3);
  const col = new Float32Array(ids.length * 4 * 4);
  const idx = new Uint32Array(ids.length * 6);
  const rgb = [0, 0, 0];
  ids.forEach((i, r) => {
    const p = ringParams(series, i);
    const nr = rightNormal(sp, i);
    const side = r % 2 === 0 ? 1 : -1;
    const offset = p.w + 0.55 + (p.m * 0.9);
    const half = 0.75 + p.m * 0.65;
    const h = 2.5 + p.a * 3.0;
    const cx = sp.x[i] + nr.x * side * offset;
    const cz = sp.z[i] + nr.z * side * offset;
    const tx = sp.tx[i], tz = sp.tz[i];
    const corners = [
      [cx - tx * half, 0.03, cz - tz * half],
      [cx + tx * half, 0.03, cz + tz * half],
      [cx - tx * half + nr.x * side * p.lean * 0.25, h, cz - tz * half + nr.z * side * p.lean * 0.25],
      [cx + tx * half + nr.x * side * p.lean * 0.25, h, cz + tz * half + nr.z * side * p.lean * 0.25],
    ];
    if (p.ghost) { rgb[0] = 0.68; rgb[1] = 0.72; rgb[2] = 0.84; }
    else paletteAt(tone(p.r), rgb);
    corners.forEach((v, k) => {
      const o = (r * 4 + k) * 3;
      pos[o] = v[0]; pos[o + 1] = v[1]; pos[o + 2] = v[2];
      const c = (r * 4 + k) * 4;
      col[c] = rgb[0]; col[c + 1] = rgb[1]; col[c + 2] = rgb[2];
      col[c + 3] = p.ghost ? 0.08 : (k < 2 ? 0.14 : 0.52 + p.m * 0.16);
    });
    const v = r * 4, q = r * 6;
    idx[q] = v; idx[q + 1] = v + 1; idx[q + 2] = v + 2;
    idx[q + 3] = v + 1; idx[q + 4] = v + 3; idx[q + 5] = v + 2;
  });
  return { pos, col, idx, count: ids.length, ids };
}

/** Kabuğun zemin hattında iki "LED" çizgisi + merkezde yumuşak yürüme şeridi. */
export function buildFloorLines(series, sp) {
  const n = series.n;
  const { edgeWidth, floorHalf } = SHELL;
  // şerit sayısı: sol kenar, sağ kenar, merkez (3 genişlik köşesi)
  const lanes = [
    { side: 'edgeR', verts: 2 },
    { side: 'edgeL', verts: 2 },
    { side: 'center', verts: 3 },
  ];
  const total = n * (2 + 2 + 3);
  const pos = new Float32Array(total * 3);
  const col = new Float32Array(total * 4);
  const idx = [];
  const rgb = [0, 0, 0];
  let v = 0;
  const base = {};
  for (const lane of lanes) {
    base[lane.side] = v;
    for (let i = 0; i < n; i++) {
      const p = ringParams(series, i);
      if (p.ghost) { rgb[0] = 0.62; rgb[1] = 0.62; rgb[2] = 0.7; } else paletteAt(tone(p.r), rgb);
      const nr = rightNormal(sp, i);
      let latC = 0;
      if (lane.side === 'edgeR') latC = p.w;
      if (lane.side === 'edgeL') latC = -p.w;
      const put = (lat, alpha, lift) => {
        const o = v * 3;
        pos[o] = sp.x[i] + nr.x * lat; pos[o + 1] = lift; pos[o + 2] = sp.z[i] + nr.z * lat;
        const c = v * 4;
        col[c] = rgb[0]; col[c + 1] = rgb[1]; col[c + 2] = rgb[2]; col[c + 3] = alpha;
        v++;
      };
      if (lane.verts === 2) {
        put(latC - edgeWidth / 2, p.ghost ? 0.15 : 0.85, 0.02);
        put(latC + edgeWidth / 2, p.ghost ? 0.15 : 0.85, 0.02);
      } else {
        put(-floorHalf, 0.1, 0.015);
        put(0, 0.0, 0.015);
        put(floorHalf, 0.1, 0.015);
      }
    }
    const stride = lane.verts;
    for (let i = 0; i < n - 1; i++) {
      const a = base[lane.side] + i * stride;
      const b = a + stride;
      for (let s = 0; s < stride - 1; s++) {
        idx.push(a + s, b + s, a + s + 1, a + s + 1, b + s, b + s + 1);
      }
    }
  }
  return { pos, col, idx: Uint32Array.from(idx) };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "Koku molekülleri": kabuğun içinde sabit tohumlu parçacıklar (aynı veri → aynı bulut). */
export function particleSeeds(series, sp, count = 2400, seed = 7) {
  const rng = mulberry32(seed);
  const base = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const alpha = new Float32Array(count);
  const color = new Float32Array(count * 3);
  const rgb = [0, 0, 0];
  for (let k = 0; k < count; k++) {
    const i = Math.floor(rng() * series.n);
    const p = ringParams(series, i);
    const nr = rightNormal(sp, i);
    const lat = (rng() * 2 - 1) * p.w * 0.88;
    const y = 0.25 + rng() * Math.max(0.3, p.h * 0.88 - 0.25);
    base[k * 3] = sp.x[i] + nr.x * lat;
    base[k * 3 + 1] = y;
    base[k * 3 + 2] = sp.z[i] + nr.z * lat;
    phase[k] = rng() * Math.PI * 2;
    alpha[k] = p.ghost ? 0.12 : 0.22 + 0.7 * p.a; // dikkat yüksek → molekül parlak
    paletteAt(tone(p.r), rgb);
    color[k * 3] = rgb[0] * 0.5 + 0.5; color[k * 3 + 1] = rgb[1] * 0.5 + 0.5; color[k * 3 + 2] = rgb[2] * 0.5 + 0.5;
  }
  return { count, base, phase, alpha, color };
}
