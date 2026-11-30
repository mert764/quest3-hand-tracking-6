// main.js — uygulama girişi: sahne, render döngüsü, UI ve modüllerin bağlanması.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GestureEngine, XR_CONFIG, DESKTOP_CONFIG } from './gestures.js';
import { ScaleSystem, Locomotion } from './locomotion.js';
import { XRManager } from './xr-manager.js';
import { XRHandTracker } from './hand-tracking.js';
import { DesktopHandTracker } from './desktop-hands.js';
import { parseCsv, buildSeries, summarize, formatTime, sampleAt } from './data.js';
import { nearestIndex } from './spiral.js';
import { DataChamber, Atmosphere } from './chamber.js';
import { headWorldXZ } from './locomotion.js';

/* ================================================================== */
/* Ayarlar                                                             */
/* ================================================================== */

const params = new URLSearchParams(location.search);
// ?env=sample → ilk ödevdeki 1:70 örnek mimari; varsayılan: EEG verisine bağlı "Time Path" (insan ölçeği 1:1).
const ENV = params.get('env') === 'sample' ? 'sample' : 'chamber';
const ratioParam = Number(params.get('scale'));
// ?scale=N ile oran seçilebilir. Varsayılan: sample → 70, chamber → 1. Oran yalnızca sayfa açılırken seçilir.
const defaultRatio = ENV === 'sample' ? 70 : 1;
const SCALE_RATIO = Number.isFinite(ratioParam) && ratioParam >= 1 && ratioParam <= 1000 ? ratioParam : defaultRatio;
const scaleSystem = new ScaleSystem({ ratio: SCALE_RATIO, humanHeight: 1.7, eyeHeight: 1.6 });

const $ = (id) => document.getElementById(id);
const ui = {
  btnVr: $('btn-vr'),
  btnCamStart: $('btn-cam-start'),
  btnCamStop: $('btn-cam-stop'),
  btnReset: $('btn-reset'),
  message: $('message'),
  preview: $('cam-preview'),
  video: $('cam-video'),
  overlay: $('cam-overlay'),
  consent: $('consent'),
  btnTour: $('btn-tour'),
  csvInput: $('csv-input'),
  dsSelect: $('ds-select'),
  dsInfo: $('ds-info'),
  spark: $('spark'),
  data: { time: $('v-time'), att: $('v-att'), med: $('v-med'), aro: $('v-aro'), valid: $('v-valid') },
  dbg: {
    xr: $('d-xr'), hand: $('d-hand'), activeHand: $('d-active-hand'), pinch: $('d-pinch'),
    walk: $('d-walk'), turn: $('d-turn'), scale: $('d-scale'), eye: $('d-eye'),
    ratios: $('d-ratios'), fps: $('d-fps'),
  },
};

function setMessage(text, level = '') {
  ui.message.textContent = text;
  ui.message.className = level;
}

/* ================================================================== */
/* Renderer, sahne, rig, kamera                                        */
/* ================================================================== */

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfd8e3);
// Sis, kamera görünüm uzayında ölçülür; görünüm uzayı rig ölçeğini de içerdiğinden
// bu değerler "insan ölçeğindeki metre" olarak yorumlanır.
scene.fog = new THREE.Fog(0xcfd8e3, 60, 350);

const hemi = new THREE.HemisphereLight(0xffffff, 0x8a96a6, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(30, 50, 20);
scene.add(sun);

// RIG: kamera ve eller bunun çocuğudur. Tek ve tutarlı ölçek dönüşümü burada: 1/ratio.
const rig = new THREE.Group();
rig.name = 'rig';
scene.add(rig);

// near/far "insan ölçeğinde metre" (kamera yerel birimi); rig ölçeği dünyaya çevirir.
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 600);
camera.rotation.order = 'YXZ';
rig.add(camera);

const locomotion = new Locomotion({ rig, scaleSystem, config: { limitReal: 160 } });
locomotion.setStart({ x: 0, z: 10, yawDeg: 0 }); // gerçek metre cinsinden başlangıç (chamber'da aşağıda üzerine yazılır)
locomotion.setReferenceSpace('desktop');

/* ================================================================== */
/* Ortam: sahne katmanları                                             */
/*   modelRoot (ölçek 1)  : GLB / GLTF mimari modeller buraya (maket birimi)           */
/*     └ sample (1/ratio) : örnek ortam, gerçek metre ile çizilip maket ölçeğine indirilir */
/* ================================================================== */

const modelRoot = new THREE.Group();
modelRoot.name = 'model-root';
scene.add(modelRoot);

class GeometryBatch {
  constructor() {
    this.geos = [];
  }

  add(geo, hex) {
    const c = new THREE.Color(hex);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.geos.push(geo);
  }

  box(w, h, d, x, y, z, hex, rotY = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(0, h / 2, 0);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    this.add(g, hex);
  }

  cyl(r, h, x, y, z, hex, seg = 14) {
    const g = new THREE.CylinderGeometry(r, r, h, seg);
    g.translate(0, h / 2, 0);
    g.translate(x, y, z);
    this.add(g, hex);
  }

  sphere(r, x, y, z, hex) {
    const g = new THREE.SphereGeometry(r, 14, 10);
    g.translate(x, y, z);
    this.add(g, hex);
  }

  /** Yere yatan yön oku (-Z yönüne bakar, rotY ile döner). */
  arrow(x, z, rotY, hex, length = 2.4, width = 0.35) {
    const shaft = new THREE.BoxGeometry(width, 0.03, length * 0.6);
    shaft.translate(0, 0.015, -length * 0.3);
    shaft.rotateY(rotY);
    shaft.translate(x, 0.02, z);
    this.add(shaft, hex);

    const tri = new THREE.Shape();
    tri.moveTo(-width * 1.6, 0);
    tri.lineTo(width * 1.6, 0);
    tri.lineTo(0, length * 0.4);
    const head = new THREE.ShapeGeometry(tri);
    head.rotateX(-Math.PI / 2);
    head.translate(0, 0.036, -length * 0.6);
    head.rotateY(rotY);
    head.translate(x, 0.02, z);
    this.add(head, hex);
  }

  /** Duvar; openings: [[başlangıç, bitiş], ...] duvar boyunca metre. Kapı kanadı ve lento eklenir. */
  wall(ax, az, bx, bz, opts = {}) {
    const {
      openings = [], thickness = 0.25, height = 3.2, color = 0xf2efe9,
      doorColor = 0x8a5a3c, doorHeight = 2.1, swing = 1.1,
    } = opts;
    const dx = bx - ax;
    const dz = bz - az;
    const L = Math.hypot(dx, dz);
    const ux = dx / L;
    const uz = dz / L;
    const theta = Math.atan2(-dz, dx);
    const seg = (s, e, base, h) => {
      if (e - s < 1e-6) return;
      const mid = (s + e) / 2;
      this.box(e - s, h, thickness, ax + ux * mid, base, az + uz * mid, color, theta);
    };
    let cursor = 0;
    for (const [from, to] of openings.slice().sort((p, q) => p[0] - q[0])) {
      seg(cursor, from, 0, height);
      seg(from, to, doorHeight, height - doorHeight); // lento
      const wLeaf = to - from - 0.06;
      const leaf = new THREE.BoxGeometry(wLeaf, doorHeight - 0.05, 0.05);
      leaf.translate(wLeaf / 2, (doorHeight - 0.05) / 2, 0);
      leaf.rotateY(theta + swing);
      leaf.translate(ax + ux * (from + 0.03), 0, az + uz * (from + 0.03));
      this.add(leaf, doorColor);
      cursor = to;
    }
    seg(cursor, L, 0, height);
  }

  build() {
    const merged = mergeGeometries(this.geos, false);
    for (const g of this.geos) g.dispose();
    this.geos = [];
    return merged;
  }
}

function labelSprite(text, color) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.beginPath();
  g.arc(64, 64, 58, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.font = 'bold 78px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sprite.scale.set(4, 4, 1);
  return sprite;
}

/** Örnek mimari ortam. Tüm ölçüler GERÇEK METRE; grup 1/ratio ile maket ölçeğine indirilir. */
function buildSampleEnvironment() {
  const root = new THREE.Group();
  root.name = 'sample-architecture';
  const b = new GeometryBatch();

  // --- Bina: 14 x 10 m, 3.2 m yüksekliğinde duvarlar, kapılar ---
  b.box(14, 0.04, 10, 0, 0, -11, 0xe6dccb); // zemin döşemesi
  b.wall(-7, -16, 7, -16); // kuzey (dolu)
  b.wall(7, -16, 7, -6, { openings: [[4, 6]] }); // doğu, kapılı
  b.wall(7, -6, -7, -6, { openings: [[6, 8]] }); // güney, ana kapı (x = 1 … -1)
  b.wall(-7, -6, -7, -16, { openings: [[4, 6]] }); // batı, kapılı
  b.wall(0, -16, 0, -6, { openings: [[6.5, 8.5]], thickness: 0.2 }); // ara bölme
  b.wall(-7, -11, 0, -11, { openings: [[2, 4]], thickness: 0.2 }); // ikinci bölme

  // --- Farklı yüksekliklerde kutular ---
  const heights = [0.4, 0.8, 1.2, 1.7, 2.4, 3.2];
  heights.forEach((h, i) => {
    const t = i / (heights.length - 1);
    const color = new THREE.Color().setHSL(0.58 - 0.5 * t, 0.55, 0.55).getHex();
    b.box(1.4, h, 1.4, -7.5 + i * 3, 0, -1.5, color);
  });

  // --- Ölçek referansları ---
  b.cyl(0.2, 1.35, 3, 0.35, 6, 0xf08a3c); // 1.70 m insan figürü (gövde + kafa)
  b.sphere(0.11, 3, 1.6, 6, 0xf5c6a0);
  b.cyl(0.13, 0.9, 4.2, 0.2, 6, 0xf08a3c); // çocuk (1.1 m)
  b.sphere(0.085, 4.2, 1.0, 6, 0xf5c6a0);
  for (let i = 0; i < 10; i++) b.cyl(0.04, 0.2, -3, i * 0.2, 6, i % 2 ? 0xffffff : 0xd9342b, 10); // 2 m ölçüm direği
  for (let i = 0; i < 6; i++) b.box(2, 0.17 * (i + 1), 0.3, 9, 0, 3.2 - i * 0.3, 0xb9b2a6); // 17 cm basamaklar
  b.box(4.5, 0.9, 1.8, -11, 0.25, 3, 0x4a6fa5); // araç boyutunda kutu
  b.box(2.4, 0.6, 1.7, -11.2, 1.15, 3, 0x3b5a88);

  // --- Yürüyüş şeridi: 5 m aralıklı çizgiler ---
  for (let z = 10; z >= -5; z -= 5) b.box(2.4, 0.02, 0.12, 0, 0.02, z, 0x2d2d2d);
  b.box(0.12, 0.02, 15.5, -1.2, 0.02, 2.25, 0x2d2d2d);
  b.box(0.12, 0.02, 15.5, 1.2, 0.02, 2.25, 0x2d2d2d);

  // --- Yön işaretleri: yer okları ve renkli kuleler (N kırmızı, E yeşil, S mavi, W sarı) ---
  b.arrow(0, 7.5, 0, 0x2fbf71); // kuzeye bakan ok (başlangıç yönü)
  b.arrow(0, 12.5, Math.PI, 0x777777); // güneye bakan ok
  const towers = [
    [0, -30, 0xe5484d], [30, 0, 0x30a46c], [0, 30, 0x3e63dd], [-30, 0, 0xf5d90a],
  ];
  for (const [x, z, color] of towers) b.box(1.2, 8, 1.2, x, 0, z, color);

  const mesh = new THREE.Mesh(
    b.build(),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
  );
  mesh.name = 'architecture';
  root.add(mesh);

  // Zemin ve grid (1 m)
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xdfe5ec, roughness: 1 }),
  );
  root.add(ground);
  const grid = new THREE.GridHelper(200, 200, 0x7d8794, 0xaeb7c4);
  grid.position.y = 0.01;
  root.add(grid);

  // Kardinal etiketler
  for (const [text, x, z, color] of [
    ['N', 0, -30, '#e5484d'], ['E', 30, 0, '#30a46c'], ['S', 0, 30, '#3e63dd'], ['W', -30, 0, '#c9a800'],
  ]) {
    const s = labelSprite(text, color);
    s.position.set(x, 10.5, z);
    root.add(s);
  }

  root.scale.setScalar(scaleSystem.modelFromFullScale); // gerçek metre -> maket
  return root;
}

let sampleEnvironment = null;
if (ENV === 'sample') {
  sampleEnvironment = buildSampleEnvironment();
  modelRoot.add(sampleEnvironment);
}

/* ---- EEG verisine bağlı oda: Time Path ---- */
const chamber = new DataChamber();
chamber.root.scale.setScalar(scaleSystem.modelFromFullScale); // gerçek metre → sahne
let atmosphere = null;
let dataset = null; // { name, series, summary }
const datasets = []; // yüklenen tüm kayıtlar (ortak havuz)
let visitorIdx = 0;
let tour = { active: false, t: 0 };
const TOUR_SAMPLES_PER_SEC = 3;
if (ENV === 'chamber') {
  modelRoot.add(chamber.root);
  atmosphere = new Atmosphere(scene, hemi, sun);
}

function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        for (const key of Object.keys(m)) if (m[key] && m[key].isTexture) m[key].dispose();
        m.dispose();
      }
    }
  });
}

/**
 * Modüler model yükleme (.glb / .gltf).
 * @param {string} url
 * @param {{authored?: 'maquette'|'full'|number, position?: number[], rotationY?: number, replaceSample?: boolean}} opts
 *   authored: 'maquette' (varsayılan) -> dosya zaten 1:ratio maket (1 birim = 1 m maket) ise ölçek 1.
 *             'full'    -> dosya gerçek ölçekli (1 birim = 1 m bina) ise 1/ratio uygulanır.
 *             number    -> dosya biriminden maket metresine açık çarpan.
 */
async function loadModel(url, { authored = 'maquette', position = [0, 0, 0], rotationY = 0, replaceSample = false } = {}) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  const k = authored === 'full' ? scaleSystem.modelFromFullScale : typeof authored === 'number' ? authored : 1;
  const obj = gltf.scene;
  obj.scale.setScalar(k);
  obj.position.set(...position);
  obj.rotation.y = rotationY;
  if (replaceSample && sampleEnvironment) {
    modelRoot.remove(sampleEnvironment);
    disposeObject(sampleEnvironment);
    sampleEnvironment = null;
  }
  modelRoot.add(obj);
  return obj;
}

/* ================================================================== */
/* Jest motoru, takipçiler, XR                                         */
/* ================================================================== */

const engine = new GestureEngine(DESKTOP_CONFIG);
const xrHands = new XRHandTracker(renderer, rig);
const desktopHands = new DesktopHandTracker({ video: ui.video, overlay: ui.overlay });

// Masaüstü fare ile bakış (XR dışında). Yaw/pitch kameranın yerel dönüşüdür.
const look = { yaw: 0, pitch: 0 };
function applyDesktopCamera() {
  camera.position.set(0, scaleSystem.eyeHeight, 0); // XR dışında baş takibi yok -> referans göz yüksekliği
  camera.rotation.set(look.pitch, look.yaw, 0);
  camera.scale.set(1, 1, 1);
}
applyDesktopCamera();

let noHandsSince = 0; // XR: el görünmediği süre başlangıcı

const xr = new XRManager({
  renderer,
  camera,
  onMessage: (level, text) => setMessage(text, level),
  onStart: ({ referenceSpaceType, handTrackingEnabled }) => {
    desktopHands.stop(); // XR ile webcam işleyicisi çakışmasın
    ui.preview.hidden = true;
    engine.setConfig(XR_CONFIG);
    locomotion.setReferenceSpace(referenceSpaceType);
    locomotion.reset();
    noHandsSince = performance.now();
    ui.btnVr.textContent = 'Exit VR';
    ui.btnCamStart.disabled = true;
    ui.btnCamStop.disabled = true;
    if (handTrackingEnabled !== false) {
      setMessage('VR session started. Put down the controllers and show your hands.', 'ok');
    }
  },
  onEnd: () => {
    engine.setConfig(DESKTOP_CONFIG);
    locomotion.setReferenceSpace('desktop');
    applyDesktopCamera();
    onResize();
    ui.btnVr.textContent = 'Enter VR';
    ui.btnCamStart.disabled = false;
    ui.btnCamStop.disabled = true;
    setMessage('VR session ended. Returned to desktop mode.', 'ok');
  },
});

/* ================================================================== */
/* UI olayları                                                         */
/* ================================================================== */

function onResize() {
  if (renderer.xr.isPresenting) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);

ui.btnVr.addEventListener('click', async () => {
  ui.btnVr.disabled = true;
  try {
    await xr.enter();
  } catch (err) {
    console.error(err);
    setMessage(`VR error: ${err && err.message ? err.message : err}`, 'error');
  } finally {
    ui.btnVr.disabled = false;
  }
});

function askConsent() {
  return new Promise((resolve) => {
    const dlg = ui.consent;
    if (typeof dlg.showModal !== 'function') {
      resolve(window.confirm('Your webcam image is processed in this browser only. Start the camera?'));
      return;
    }
    dlg.returnValue = '';
    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      resolve(dlg.returnValue === 'allow');
    };
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

ui.btnCamStart.addEventListener('click', async () => {
  if (renderer.xr.isPresenting || desktopHands.status === 'loading' || desktopHands.running) return;
  if (!(await askConsent())) {
    setMessage('Camera access was declined; hand tracking did not start.', 'warn');
    return;
  }
  ui.btnCamStart.disabled = true;
  setMessage('Loading camera and hand model… This may take a few seconds.');
  try {
    await desktopHands.start();
    ui.preview.hidden = false;
    ui.btnCamStop.disabled = false;
    setMessage('Camera is on. Show your hand: thumb + index = walk.', 'ok');
  } catch (err) {
    console.error(err);
    ui.preview.hidden = true;
    ui.btnCamStart.disabled = false;
    setMessage(err.message, 'error');
  }
});

ui.btnCamStop.addEventListener('click', () => {
  desktopHands.stop();
  engine.reset();
  ui.preview.hidden = true;
  ui.btnCamStart.disabled = false;
  ui.btnCamStop.disabled = true;
  setMessage('Camera stopped.');
});

ui.btnReset.addEventListener('click', () => {
  locomotion.reset();
  look.yaw = 0;
  look.pitch = 0;
  if (!renderer.xr.isPresenting) applyDesktopCamera();
  setMessage('Position reset.');
});

// Fare ile bakış
const dom = renderer.domElement;
let dragging = false;
let lastX = 0;
let lastY = 0;
dom.addEventListener('pointerdown', (e) => {
  if (renderer.xr.isPresenting) return;
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  dom.setPointerCapture(e.pointerId);
});
dom.addEventListener('pointermove', (e) => {
  if (!dragging || renderer.xr.isPresenting) return;
  look.yaw -= (e.clientX - lastX) * 0.004;
  look.pitch = Math.max(-1.45, Math.min(1.45, look.pitch - (e.clientY - lastY) * 0.004));
  lastX = e.clientX;
  lastY = e.clientY;
  applyDesktopCamera();
});
const endDrag = () => { dragging = false; };
dom.addEventListener('pointerup', endDrag);
dom.addEventListener('pointercancel', endDrag);

/* ================================================================== */
/* Veri yükleme, rehberli tur, veri paneli                              */
/* ================================================================== */

let beaconIdx = 0;
document.body.dataset.env = ENV;

function carryAlongPath(idx, head, dt) {
  const p = chamber.pointAt(idx);
  const s = scaleSystem.viewerScale;
  let dy = p.yaw - rig.rotation.y;
  while (dy > Math.PI) dy -= 2 * Math.PI;
  while (dy < -Math.PI) dy += 2 * Math.PI;
  rig.rotation.y += dy * (1 - Math.exp(-Math.max(dt, 0) / 0.25));
  const off = headWorldXZ({ x: 0, z: 0 }, rig.rotation.y, s, head); // başın rig'e göre ofseti (XR'da fiziksel konum)
  rig.position.x = p.x * s - off.x;
  rig.position.z = p.z * s - off.z;
}

function startTour() {
  if (!dataset || ENV !== 'chamber') return;
  tour = { active: true, t: visitorIdx };
  locomotion.walkVel = 0;
  locomotion.turnVel = 0;
  ui.btnTour.textContent = 'Stop Tour';
  setMessage('Replay started. Any gesture or movement key will stop the replay.');
}

function stopTour(msg) {
  tour.active = false;
  ui.btnTour.textContent = 'Guided Tour';
  if (msg) setMessage(msg, 'ok');
}

function setDataset(ds) {
  dataset = ds;
  stopTour();
  chamber.setSeries(ds.series);
  if (ENV === 'chamber') {
    locomotion.setStart(chamber.startPose());
    visitorIdx = 0;
    beaconIdx = 0;
    atmosphere.update(ds.series, 0, 0, true);
  }
  const sm = ds.summary;
  ui.dsInfo.textContent = `${ds.series.label} · ${sm.n} samples · ${formatTime(sm.durationS)} · valid${(sm.validRatio * 100).toFixed(1)}`;
  sparkKey = '';
  updateDataPanel();
}

async function addDataset(name, text) {
  const series = buildSeries(parseCsv(text));
  const ds = { name, series, summary: summarize(series) };
  datasets.push(ds);
  const opt = document.createElement('option');
  opt.value = String(datasets.length - 1);
  opt.textContent = `${name} (${series.label})`;
  ui.dsSelect.appendChild(opt);
  ui.dsSelect.value = opt.value;
  setDataset(ds);
  return ds;
}

ui.dsSelect.addEventListener('change', () => {
  const ds = datasets[Number(ui.dsSelect.value)];
  if (ds) setDataset(ds);
});
ui.btnTour.addEventListener('click', () => (tour.active ? stopTour('Replay stopped.') : startTour()));
ui.csvInput.addEventListener('change', async () => {
  const files = Array.from(ui.csvInput.files || []);
  for (const f of files) {
    try {
      await addDataset(f.name, await f.text());
      setMessage(`Loaded: ${f.name} (processed in this browser only; never uploaded).`, 'ok');
    } catch (err) {
      console.error(err);
      setMessage(`${f.name}: ${err.message}`, 'error');
    }
  }
  ui.csvInput.value = '';
});

let sparkKey = '';
function drawSpark() {
  const c = ui.spark;
  if (!c || !dataset) return;
  const key = `${dataset.name}|${visitorIdx}`;
  if (key === sparkKey) return;
  sparkKey = key;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = c.clientWidth || 240;
  const H = c.clientHeight || 56;
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const sr = dataset.series;
  const x = (i) => (i / (sr.n - 1)) * W;
  g.fillStyle = 'rgba(255,255,255,0.12)';
  for (let i = 0; i < sr.n; i++) if (!sr.valid[i]) g.fillRect(x(i), 0, Math.max(1, W / sr.n), H);
  const line = (arr, color) => {
    g.strokeStyle = color;
    g.lineWidth = 1.3;
    g.beginPath();
    for (let i = 0; i < sr.n; i++) {
      const y = H - 3 - arr[i] * (H - 6);
      if (i) g.lineTo(x(i), y); else g.moveTo(x(i), y);
    }
    g.stroke();
  };
  line(sr.smooth.meditation, 'rgba(255,255,255,0.55)');
  line(sr.smooth.attention, '#ff4fa8');
  g.strokeStyle = '#ffd6ee';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x(visitorIdx), 0);
  g.lineTo(x(visitorIdx), H);
  g.stroke();
}

function updateDataPanel() {
  if (!dataset || ENV !== 'chamber') return;
  const sr = dataset.series;
  const i = visitorIdx;
  ui.data.time.textContent = `${formatTime(sr.t[i])} / ${formatTime(sr.t[sr.n - 1])}`;
  ui.data.att.textContent = sr.raw.attention[i].toFixed(1);
  ui.data.med.textContent = sr.raw.meditation[i].toFixed(1);
  ui.data.aro.textContent = sr.raw.arousal[i].toFixed(1);
  ui.data.valid.textContent = sr.valid[i] ? 'valid' : `poor signal (${sr.flag[i]})`;
  drawSpark();
}

// Klavye testi: W = ileri, E = sağa dön, Q = sola dön (en son basılan tuş geçerli)
const KEY_GESTURE = { w: 'walk', e: 'turnRight', q: 'turnLeft' };
const keyStack = [];
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (KEY_GESTURE[k] && !e.repeat && !keyStack.includes(k)) keyStack.push(k);
});
window.addEventListener('keyup', (e) => {
  const i = keyStack.indexOf(e.key.toLowerCase());
  if (i >= 0) keyStack.splice(i, 1);
});
window.addEventListener('blur', () => { keyStack.length = 0; });

/* ================================================================== */
/* Debug paneli                                                        */
/* ================================================================== */

const GESTURE_LABEL = {
  walk: 'Thumb + index (walk)',
  turnRight: 'Thumb + little finger (right)',
  turnLeft: 'Thumb + ring finger (left)',
};
const HAND_LABEL = { left: 'left', right: 'right' };
const fmt2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : '–');
const ratioText = (r) => (r ? `${fmt2(r.index)}/${fmt2(r.ring)}/${fmt2(r.pinky)}` : '–');

ui.dbg.scale.textContent = `${scaleSystem.label()} (×${scaleSystem.viewerScale.toFixed(5)})`;

let lastDebug = 0;
let fpsFrames = 0;
let fpsStart = 0;
let fps = 0;

function updateDebug(now, result, source, head, presenting) {
  const d = ui.dbg;
  if (presenting) {
    const { hands, controllers } = xr.inputCounts();
    d.xr.textContent = `immersive-vr (${xr.referenceSpaceType})`;
    const ht = xr.handTrackingEnabled === false ? 'unavailable' : hands > 0 ? 'active' : 'waiting';
    d.hand.textContent = `WebXR ${ht} · el:${hands} kontrolcü:${controllers} · L${result.tracked.left ? '✓' : '✗'} R${result.tracked.right ? '✓' : '✗'}`;
  } else {
    d.xr.textContent = xr.supported ? 'Desktop (VR ready)' : 'Desktop (no immersive VR)';
    const st = { off: 'camera off', loading: 'loading', running: 'MediaPipe active', error: 'error' }[desktopHands.status];
    d.hand.textContent = `${st} · L${result.tracked.left ? '✓' : '✗'} R${result.tracked.right ? '✓' : '✗'}`;
  }
  d.activeHand.textContent = source === 'keyboard' ? 'keyboard' : result.hand ? HAND_LABEL[result.hand] : '–';
  d.pinch.textContent = source === 'keyboard' ? `keyboard (${keyStack[keyStack.length - 1] || ''})` : GESTURE_LABEL[result.gesture] || '–';
  const st = locomotion.state;
  d.walk.textContent = `${st.walkSpeedHuman.toFixed(2)} m/s · ${st.walkSpeedWorld.toFixed(5)} b/s`;
  d.turn.textContent = `${st.turnRateDeg.toFixed(0)} °/s`;
  const sceneEye = rig.position.y + head.y * scaleSystem.viewerScale;
  d.eye.textContent = `${head.y.toFixed(2)} m → ${sceneEye.toFixed(5)} b`;
  d.ratios.textContent = `L ${ratioText(result.ratios.left)} · R ${ratioText(result.ratios.right)}`;
  d.ratios.title = 'Index / ring / little finger: normalized distance to thumb (smaller = pinch)';
  d.fps.textContent = String(fps);
}

/* ================================================================== */
/* Ana döngü (masaüstü ve VR için tek: renderer.setAnimationLoop)       */
/* ================================================================== */

const head = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
const _mid = new THREE.Vector3();

function readHead(presenting) {
  let pos = camera.position;
  let quat = camera.quaternion;
  if (presenting) {
    const xrCam = renderer.xr.getCamera();
    const eyes = xrCam.cameras;
    if (eyes && eyes.length >= 2) {
      // Baş merkezi = iki göz kamerasının orta noktası (rig'e göre, fiziksel metre)
      _mid.copy(eyes[0].position).add(eyes[1].position).multiplyScalar(0.5);
      pos = _mid;
      quat = xrCam.quaternion;
    } else if (eyes && eyes.length === 1) {
      pos = eyes[0].position;
      quat = xrCam.quaternion;
    }
  }
  head.x = pos.x; head.y = pos.y; head.z = pos.z;
  head.qx = quat.x; head.qy = quat.y; head.qz = quat.z; head.qw = quat.w;
  return head;
}

let lastTime = 0;
renderer.setAnimationLoop((time) => {
  const dt = lastTime ? (time - lastTime) / 1000 : 0;
  lastTime = time;
  const presenting = renderer.xr.isPresenting;

  // 1) El verisi -> ortak jest motoru
  let input;
  if (presenting) {
    input = xrHands.sample();
  } else {
    desktopHands.update();
    input = desktopHands.getHands();
  }
  const result = engine.update(input);

  // 2) Klavye (yalnızca masaüstü ve el jesti yokken)
  let gesture = result.gesture;
  let source = 'el';
  if (!presenting && !gesture && keyStack.length) {
    gesture = KEY_GESTURE[keyStack[keyStack.length - 1]];
    source = 'keyboard';
  }

  // 3) Hareket (rehberli turda ziyaretçi yol boyunca taşınır; herhangi bir jest turu iptal eder)
  const h = readHead(presenting);
  if (tour.active && gesture) stopTour();
  if (tour.active && dataset) {
    tour.t += dt * TOUR_SAMPLES_PER_SEC;
    if (tour.t >= dataset.series.n - 1) { tour.t = dataset.series.n - 1; stopTour('Replay complete.'); }
    carryAlongPath(tour.t, h, dt);
  } else {
    locomotion.update(dt, gesture, h);
  }

  // 3b) Veri: ziyaretçinin durduğu yer = kaydın saniyesi; beacon = orijinal kaydın gerçek zamanlı akışı
  let hudData = '';
  if (dataset && ENV === 'chamber') {
    const s = scaleSystem.viewerScale;
    const hw = headWorldXZ(rig.position, rig.rotation.y, s, h);
    visitorIdx = nearestIndex(chamber.spiral, hw.x / s, hw.z / s).index;
    atmosphere.update(dataset.series, visitorIdx, dt);
    beaconIdx = (beaconIdx + dt) % dataset.series.n;
    chamber.setBeacon(beaconIdx);
    chamber.update(dt);
    const sr = dataset.series;
    hudData = `${formatTime(sr.t[visitorIdx])} · A ${Math.round(sr.raw.attention[visitorIdx])} · M ${Math.round(sr.raw.meditation[visitorIdx])}${sr.valid[visitorIdx] ? '' : ' · poor signal'}`;
  }

  // 4) Geri bildirim
  if (presenting) {
    xrHands.updateVisuals(result);
    if (result.anyTracked) noHandsSince = 0;
    else if (!noHandsSince) noHandsSince = time;
    let warning = '';
    if (xr.handTrackingEnabled === false) warning = 'Hand tracking unavailable';
    else if (noHandsSince && time - noHandsSince > 3000) warning = 'Show your hands';
    xr.hud.update({ gesture, left: result.tracked.left, right: result.tracked.right, warning, dataText: hudData });
  } else {
    desktopHands.setHighlight(result.pinched);
  }

  renderer.render(scene, camera);

  // 5) FPS ve debug (DOM güncellemesi seyrekleştirilir)
  fpsFrames++;
  if (time - fpsStart >= 500) {
    fps = Math.round((fpsFrames * 1000) / (time - fpsStart));
    fpsFrames = 0;
    fpsStart = time;
  }
  if (time - lastDebug >= 250) {
    lastDebug = time;
    updateDebug(time, result, source, h, presenting);
    updateDataPanel();
  }
});

/* ================================================================== */
/* Başlangıç ve temizlik                                               */
/* ================================================================== */

(async function init() {
  const ok = await xr.checkSupport();
  ui.btnVr.disabled = !ok;
  if (!ok) {
    ui.btnVr.title = 'This browser or device does not support immersive VR';
    setMessage('VR is unavailable on this device. Use Start camera in desktop mode.', 'warn');
  } else {
    setMessage('VR is ready. Select Enter VR in Quest Browser, or use Start camera on desktop.');
  }

  // Varsayılan veri seti (kimliksizleştirilmiş kopya). ?data=data/baska.csv ile başka bir dosya verilebilir.
  if (ENV === 'chamber') {
    try {
      const url = params.get('data') || 'data/student_a.csv';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      await addDataset(url.split('/').pop(), await res.text());
    } catch (err) {
      console.error(err);
      setMessage(`Could not load data: ${err.message}. Select a file with Load data.`, 'error');
    }
  }

  // İsteğe bağlı model: ?model=assets/models/ornek.glb&authored=full|maquette
  const modelUrl = params.get('model');
  if (modelUrl) {
    try {
      const authored = params.get('authored') === 'full' ? 'full' : 'maquette';
      await loadModel(modelUrl, { authored, replaceSample: params.get('replace') === '1' });
      setMessage(`Model loaded: ${modelUrl}`, 'ok');
    } catch (err) {
      console.error(err);
      setMessage(`Could not load model: ${err && err.message ? err.message : err}`, 'error');
    }
  }
})();

function dispose() {
  renderer.setAnimationLoop(null);
  desktopHands.stop();
  xrHands.dispose();
  xr.dispose();
  window.removeEventListener('resize', onResize);
  chamber.dispose();
  disposeObject(scene);
  renderer.dispose();
}
window.addEventListener('pagehide', dispose, { once: true });

// Konsoldan kullanım: webxrApp.loadModel('assets/models/model.glb', { authored: 'full' })
window.webxrApp = { loadModel, scaleSystem, locomotion, engine, scene, renderer, chamber, datasets, dispose };
