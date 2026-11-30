// chamber.js — NAVE: 560 saniyelik EEG-türevi kaydın yürünebilir, ışıklı kemerli kabuk karşılığı.
//
// MAPPING (arayüzde ve README'de de yazılıdır; min–max + 5 sn hareketli ortalama sonrası):
//   Yol üzerindeki konum  ← zaman (0.45 m / sn): durduğun yer = kaydın o saniyesi
//   Tonoz yüksekliği      ← attention   (1.9 – 4.6 m)
//   Tonoz genişliği       ← meditation  (1.5 – 2.7 m yarı genişlik); yüzey saydamlığı da (düşük meditation = daha kapalı)
//   Tonoz eğimi + renk    ← arousal     (±0.7 m yana yatar; periwinkle → magenta → amber). calm, arousal'ın aynası → ayrı kodlanmaz
//   valid = 0             → alçak, soluk "hayalet" halka (değer iddia edilmez)
//   Koku molekülleri      → parlaklık ← kendi bulunduğu saniyedeki attention
//   Atmosfer (ziyaretçinin saniyesi): sis mesafesi ← attention, sis tonu ← arousal
//   Işık küresi           → kaydın gerçek zamanlı akışı (1 sn = 1 sn)

import * as THREE from 'three';
import { SIGNALS, sampleAt, formatTime } from './data.js';
import { buildMeander, pointAt, rightNormal } from './spiral.js';
import { SHELL, buildSkin, buildRibs, buildFloorLines, particleSeeds, tone, paletteAt } from './shell.js';

export const MAPPING = Object.freeze({ ds: 0.45, path: { rowLen: 44, gap: 16 }, particles: 2400 });

// Kapalı, yarı saydam kabuk (tünel hissi) varsayılan olarak KAPALI; ?skin=1 ile geri gelir.
const SHOW_SKIN = false; // The open pavilion has no tunnel mode.

const FOG_COLD = new THREE.Color('#0a1022');
const FOG_WARM = new THREE.Color('#2a0b25');

function softSprite(size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function labelTexture(text) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(255,120,200,0.9)';
  g.shadowBlur = 14;
  g.fillStyle = '#ffffff';
  g.font = '300 46px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 50);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const glowMaterial = (extra = {}) =>
  new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    ...extra,
  });

function meshFrom({ pos, col, idx }, material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return mesh;
}

export class DataChamber {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'nave';
    this.series = null;
    this.spiral = null;
    this._disposables = [];
    this._textures = [];
    this.beacon = null;
    this.particles = null;
    this._time = 0;
  }

  /** Seriyi mekâna dönüştürür (varsa öncekini temizler). Koordinatlar gerçek metredir. */
  setSeries(series) {
    this.clear();
    this.series = series;
    const n = series.n;
    const sp = (this.spiral = buildMeander(n, { rowLen: MAPPING.path.rowLen, gap: MAPPING.path.gap, ds: MAPPING.ds }));
    const root = this.root;
    const track = (o) => { this._disposables.push(o); return o; };

    /* ---- zemin: koyu, merkezde hafif parıltı ---- */
    const gc = document.createElement('canvas');
    gc.width = gc.height = 256;
    const gg = gc.getContext('2d');
    const gr = gg.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'rgba(70,40,110,0.55)');
    gr.addColorStop(0.55, 'rgba(30,20,60,0.35)');
    gr.addColorStop(1, 'rgba(10,8,22,0)');
    gg.fillStyle = gr;
    gg.fillRect(0, 0, 256, 256);
    const gtex = new THREE.CanvasTexture(gc);
    this._textures.push(gtex);
    const ground = track(new THREE.Mesh(
      new THREE.CircleGeometry(90, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: gtex, transparent: true, depthWrite: false, fog: false }),
    ));
    ground.position.y = -0.01;
    root.add(ground);

    /* ---- kabuk: (isteğe bağlı) yüzey + kaburgalar + zemin LED çizgileri ---- */
    const skin = track(meshFrom(buildSkin(series, sp), glowMaterial()));
    skin.name = 'skin';
    const ribs = track(meshFrom(buildRibs(series, sp), glowMaterial()));
    ribs.name = 'ribs';
    const floor = track(meshFrom(buildFloorLines(series, sp), glowMaterial()));
    floor.name = 'floor-lines';
    skin.visible = SHOW_SKIN;
    root.add(skin, ribs, floor);

    /* ---- monumental thresholds: three open rooms along the recording ---- */
    for (const i of [Math.floor(n / 3), Math.floor((n * 2) / 3)]) {
      const p = pointAt(sp, i);
      const nr = rightNormal(sp, i);
      const h = 5.4 + series.smooth.attention[i] * 2.2;
      const half = 4.8 + series.smooth.meditation[i] * 1.8;
      const rgb = paletteAt(tone(series.smooth.arousal[i]));
      const color = new THREE.Color(rgb[0], rgb[1], rgb[2]);
      const yaw = Math.atan2(-nr.z, nr.x);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.58, depthWrite: false, blending: THREE.AdditiveBlending });
      const pieces = [
        { w: 0.22, h, d: 0.32, x: p.x - nr.x * half, z: p.z - nr.z * half, y: h / 2 },
        { w: 0.22, h, d: 0.32, x: p.x + nr.x * half, z: p.z + nr.z * half, y: h / 2 },
        { w: half * 2 + 0.22, h: 0.24, d: 0.36, x: p.x, z: p.z, y: h },
      ];
      for (const part of pieces) {
        const beam = track(new THREE.Mesh(new THREE.BoxGeometry(part.w, part.h, part.d), mat.clone()));
        beam.position.set(part.x, part.y, part.z);
        beam.rotation.y = yaw;
        root.add(beam);
      }
    }

    /* ---- koku molekülleri ---- */
    const seeds = particleSeeds(series, sp, MAPPING.particles);
    const pPos = new Float32Array(seeds.count * 3);
    pPos.set(seeds.base);
    const pCol = new Float32Array(seeds.count * 4);
    for (let k = 0; k < seeds.count; k++) {
      pCol[k * 4] = seeds.color[k * 3]; pCol[k * 4 + 1] = seeds.color[k * 3 + 1]; pCol[k * 4 + 2] = seeds.color[k * 3 + 2];
      pCol[k * 4 + 3] = seeds.alpha[k];
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
    pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 4));
    const sprite = softSprite(64);
    this._textures.push(sprite);
    const points = track(new THREE.Points(
      pGeo,
      new THREE.PointsMaterial({
        size: 0.09, sizeAttenuation: true, map: sprite, vertexColors: true, transparent: true,
        depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    ));
    points.frustumCulled = false;
    root.add(points);
    this.particles = { points, seeds, pos: pPos };

    /* ---- dakika halkaları + etiketler ---- */
    const minutes = Math.floor((n - 1) / 60) + 1;
    const ringGeo = new THREE.RingGeometry(0.5, 0.57, 56).rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff8fd0, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const rings = track(new THREE.InstancedMesh(ringGeo, ringMat, minutes));
    rings.frustumCulled = false;
    const m4 = new THREE.Matrix4();
    for (let k = 0; k < minutes; k++) {
      const i = Math.min(n - 1, k * 60);
      m4.makeTranslation(sp.x[i], 0.03, sp.z[i]);
      rings.setMatrixAt(k, m4);
      const tex = labelTexture(`${k}:00`);
      this._textures.push(tex);
      const nr = rightNormal(sp, i);
      const label = track(new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      })));
      label.scale.set(0.9, 0.34, 1);
      label.position.set(sp.x[i] + nr.x * 0.95, 0.55, sp.z[i] + nr.z * 0.95);
      root.add(label);
    }
    rings.instanceMatrix.needsUpdate = true;
    root.add(rings);

    /* ---- Işık küresi: kaydın gerçek zamanlı akışı ---- */
    const orbTex = softSprite(128);
    this._textures.push(orbTex);
    const orb = track(new THREE.Sprite(new THREE.SpriteMaterial({
      map: orbTex, color: 0xffd6ee, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })));
    orb.scale.set(1.1, 1.1, 1);
    const shaftGeo = new THREE.CylinderGeometry(0.015, 0.015, 4.2, 8);
    shaftGeo.translate(0, 2.1, 0);
    const shaft = new THREE.Mesh(shaftGeo, new THREE.MeshBasicMaterial({
      color: 0xffb0dc, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this._disposables.push(shaft);
    this.beacon = new THREE.Group();
    orb.position.y = 1.5;
    this.beacon.add(orb, shaft);
    root.add(this.beacon);
    this.setBeacon(0);
    return this;
  }

  setBeacon(idx) {
    if (!this.beacon || !this.spiral) return;
    const p = pointAt(this.spiral, idx);
    this.beacon.position.set(p.x, 0, p.z);
  }

  /** Her kare: molekül bulutu hafifçe nefes alır/süzülür. */
  update(dt) {
    if (!this.particles) return;
    this._time += Math.min(dt, 0.1);
    const t = this._time;
    const { seeds, pos, points } = this.particles;
    const { base, phase, count } = seeds;
    for (let k = 0; k < count; k++) {
      const ph = phase[k];
      const o = k * 3;
      pos[o] = base[o] + Math.sin(t * 0.23 + ph) * 0.12;
      pos[o + 1] = base[o + 1] + Math.sin(t * 0.37 + ph * 1.7) * 0.18;
      pos[o + 2] = base[o + 2] + Math.cos(t * 0.19 + ph) * 0.12;
    }
    points.geometry.attributes.position.needsUpdate = true;
  }

  /** Başlangıç duruşu: yolun başı, yürüme yönüne bakar. { x, z, yawDeg } (gerçek metre). */
  startPose() {
    const p = pointAt(this.spiral, 0);
    return { x: p.x, z: p.z, yawDeg: (p.yaw * 180) / Math.PI };
  }

  pointAt(idx) {
    return pointAt(this.spiral, idx);
  }

  clear() {
    for (const o of this._disposables) {
      if (o.parent) o.parent.remove(o);
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
      if (o.isInstancedMesh) o.dispose();
    }
    this._disposables = [];
    for (const t of this._textures) t.dispose();
    this._textures = [];
    if (this.beacon && this.beacon.parent) this.beacon.parent.remove(this.beacon);
    this.beacon = null;
    this.particles = null;
  }

  dispose() {
    this.clear();
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}

/* ------------------------------------------------------------------ */
/* Atmosfer: ziyaretçinin (veya replay'in) saniyesindeki veriyle sis    */
/* ------------------------------------------------------------------ */

export class Atmosphere {
  constructor(scene, hemi, sun) {
    this.scene = scene;
    this.cur = { att: 0.5, med: 0.5, aro: 0.5 };
    this.color = new THREE.Color().copy(FOG_COLD);
    scene.background = new THREE.Color().copy(FOG_COLD);
    scene.fog = new THREE.Fog(this.color.getHex(), 1.5, 60);
    // Eller (MeshStandard) karanlık ortamda görünsün diye sabit, yumuşak aydınlatma.
    hemi.intensity = 1.2;
    hemi.color.set(0xcdbdff);
    hemi.groundColor.set(0x2a1840);
    sun.intensity = 0.6;
    sun.color.set(0xffd8ee);
  }

  /** @param {object} series  @param {number} idx fraksiyonel indeks  @param {number} dt saniye  @param {boolean} snap anında geç */
  update(series, idx, dt, snap = false) {
    const k = snap ? 1 : 1 - Math.exp(-Math.max(0, dt) / 0.7);
    const t = {
      att: sampleAt(series, 'attention', idx),
      med: sampleAt(series, 'meditation', idx),
      aro: sampleAt(series, 'arousal', idx),
    };
    for (const key of ['att', 'med', 'aro']) this.cur[key] += (t[key] - this.cur[key]) * k;

    this.color.copy(FOG_COLD).lerp(FOG_WARM, tone(this.cur.aro));
    this.scene.background.copy(this.color);
    this.scene.fog.color.copy(this.color);
    this.scene.fog.near = 1.5;
    this.scene.fog.far = 14 + 56 * this.cur.att; // dikkat yüksek → uzağı net görürsün
    return this.cur;
  }
}

export { SIGNALS, formatTime, SHELL };
