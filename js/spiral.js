// spiral.js — "Zaman Spirali" yol geometrisi (saf matematik, THREE'siz; test edilir).
// Örnek i (1 sn), yol üzerinde i * ds metre uzaklıktadır. Arşimet spirali: r = r0 + b·θ.
// Koordinatlar GERÇEK METRE'dir (x, z). yaw, rig.rotation.y ile aynı konvansiyondadır:
//   yaw = 0 → bakış −Z; ileri vektör = (−sin yaw, −cos yaw).

export function buildSpiral(n, { r0 = 5, b = 1, ds = 0.45 } = {}) {
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  const yaw = new Float64Array(n);
  let th = 0;
  for (let i = 0; i < n; i++) {
    const r = r0 + b * th;
    x[i] = r * Math.cos(th);
    z[i] = r * Math.sin(th);
    // dP/dθ
    let dx = b * Math.cos(th) - r * Math.sin(th);
    let dz = b * Math.sin(th) + r * Math.cos(th);
    const len = Math.hypot(dx, dz);
    dx /= len;
    dz /= len;
    tx[i] = dx;
    tz[i] = dz;
    yaw[i] = Math.atan2(-dx, -dz);
    // yay uzunluğu ds kadar ilerle (orta nokta yöntemi)
    const thMid = th + ds / (2 * Math.hypot(r, b));
    const rMid = r0 + b * thMid;
    th += ds / Math.hypot(rMid, b);
  }
  return { n, x, z, tx, tz, yaw, ds, r0, b };
}

/** Yolun sağ yan vektörü (yürüme yönüne bakan kişinin sağı): (−tz, tx). */
export function rightNormal(sp, i) {
  return { x: -sp.tz[i], z: sp.tx[i] };
}

/** (x, z) noktasına en yakın örnek indeksi. `hint` ve `window` verilirse yalnızca o civarda arar (hızlı + kararlı). */
export function nearestIndex(sp, x, z, hint = -1, window = 0) {
  let from = 0;
  let to = sp.n - 1;
  if (hint >= 0 && window > 0) {
    from = Math.max(0, hint - window);
    to = Math.min(sp.n - 1, hint + window);
  }
  let best = from;
  let bd = Infinity;
  for (let i = from; i <= to; i++) {
    const d = (sp.x[i] - x) ** 2 + (sp.z[i] - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bd) };
}

/** Fraksiyonel indekste konum ve yaw (en kısa açı farkıyla). */
export function pointAt(sp, idx) {
  const i = Math.max(0, Math.min(sp.n - 1, idx));
  const i0 = Math.floor(i);
  const i1 = Math.min(sp.n - 1, i0 + 1);
  const f = i - i0;
  let dy = sp.yaw[i1] - sp.yaw[i0];
  while (dy > Math.PI) dy -= 2 * Math.PI;
  while (dy < -Math.PI) dy += 2 * Math.PI;
  return {
    x: sp.x[i0] + (sp.x[i1] - sp.x[i0]) * f,
    z: sp.z[i0] + (sp.z[i1] - sp.z[i0]) * f,
    yaw: sp.yaw[i0] + dy * f,
  };
}

/**
 * Yılankavi (serpantin) yol: düz sıralar + geniş yarım daire dönüşler. Sıralar arası `gap` metre açık alan kalır.
 * buildSpiral ile AYNI çıktı biçimi (x, z, tx, tz, yaw, ds) → shell/chamber/main değişmeden çalışır.
 * Yol, sınırlayıcı kutusunun merkezi orijine gelecek şekilde ortalanır.
 */
export function buildMeander(n, { rowLen = 44, gap = 16, ds = 0.45 } = {}) {
  const R = gap / 2;
  const turnLen = Math.PI * R;
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  const yaw = new Float64Array(n);
  const half = rowLen / 2;
  for (let i = 0; i < n; i++) {
    let s = i * ds;
    let row = 0;
    while (s > rowLen + turnLen) { s -= rowLen + turnLen; row++; }
    const dir = row % 2 === 0 ? 1 : -1; // çift sıralar +x, tek sıralar −x
    const z0 = row * gap;
    let px, pz, dx, dz;
    if (s <= rowLen) {
      px = -dir * half + dir * s; pz = z0; dx = dir; dz = 0;
    } else {
      const a = (s - rowLen) / R; // 0..π
      const cx = dir * half;
      // merkez (cx, z0+R); +x sırasında φ: −π/2 → π/2 artar, −x sırasında −π/2 → −3π/2 azalır
      const phi = -Math.PI / 2 + dir * a;
      px = cx + R * Math.cos(phi); pz = z0 + R + R * Math.sin(phi);
      dx = dir * -Math.sin(phi); dz = dir * Math.cos(phi);
    }
    x[i] = px; z[i] = pz; tx[i] = dx; tz[i] = dz;
    yaw[i] = Math.atan2(-dx, -dz);
  }
  // sınırlayıcı kutu merkezini orijine al
  let x0 = Infinity, x1 = -Infinity, z0m = Infinity, z1m = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]); z0m = Math.min(z0m, z[i]); z1m = Math.max(z1m, z[i]); }
  const cx = (x0 + x1) / 2, cz = (z0m + z1m) / 2;
  for (let i = 0; i < n; i++) { x[i] -= cx; z[i] -= cz; }
  return { n, x, z, tx, tz, yaw, ds, rowLen, gap };
}
