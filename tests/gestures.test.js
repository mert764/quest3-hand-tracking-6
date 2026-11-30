import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GestureEngine,
  XR_CONFIG,
  DESKTOP_CONFIG,
  pinchRatios,
  handSize,
  resolveGesture,
  fromMediaPipe,
  fromWebXRJoints,
} from '../js/gestures.js';

/** Verilen normalize oranlarda sentetik el üretir. Belirtilmeyen parmaklar açık (1.5). */
function makeHand(r = {}, scale = 1) {
  const size = 0.09 * scale;
  const ratios = { index: 1.5, middle: 1.5, ring: 1.5, pinky: 1.5, ...r };
  const thumb = { x: 0.03 * scale, y: 0.05 * scale, z: 0 };
  const tip = (k) => ({ x: thumb.x + ratios[k] * size, y: thumb.y, z: thumb.z });
  return {
    wrist: { x: 0, y: 0, z: 0 },
    middleKnuckle: { x: 0, y: size, z: 0 },
    thumbTip: thumb,
    indexTip: tip('index'),
    middleTip: tip('middle'),
    ringTip: tip('ring'),
    pinkyTip: tip('pinky'),
  };
}

function frames(engine, input, n) {
  let res;
  for (let i = 0; i < n; i++) res = engine.update(input);
  return res;
}

const none = { left: null, right: null };

test('pinch oranları el büyüklüğüne göre normalize edilir (ölçekten bağımsız)', () => {
  const a = pinchRatios(makeHand({ index: 0.2, ring: 0.5, pinky: 0.7 }, 1));
  const b = pinchRatios(makeHand({ index: 0.2, ring: 0.5, pinky: 0.7 }, 1.7));
  for (const f of ['index', 'ring', 'pinky']) assert.ok(Math.abs(a[f] - b[f]) < 1e-9);
  assert.ok(Math.abs(a.index - 0.2) < 1e-9);
  assert.ok(Math.abs(handSize(makeHand({}, 1.7)) - 0.153) < 1e-9);
});

test('başparmak+işaret pinch -> walk (engageFrames sonrası)', () => {
  const e = new GestureEngine(XR_CONFIG);
  const hand = makeHand({ index: 0.1 });
  assert.equal(e.update({ left: null, right: hand }).gesture, null, 'ilk karede henüz başlamaz');
  const r = e.update({ left: null, right: hand });
  assert.equal(r.gesture, 'walk');
  assert.equal(r.hand, 'right');
});

test('serçe -> turnRight, yüzük -> turnLeft', () => {
  const e = new GestureEngine(XR_CONFIG);
  assert.equal(frames(e, { left: makeHand({ pinky: 0.1 }), right: null }, 3).gesture, 'turnRight');
  e.reset();
  assert.equal(frames(e, { left: makeHand({ ring: 0.1 }), right: null }, 3).gesture, 'turnLeft');
});

test('pinch bırakılınca aynı güncellemede hareket durur', () => {
  const e = new GestureEngine(XR_CONFIG);
  assert.equal(frames(e, { left: null, right: makeHand({ index: 0.1 }) }, 3).gesture, 'walk');
  assert.equal(e.update({ left: null, right: makeHand({ index: 0.6 }) }).gesture, null);
});

test('hysteresis: eşikler arasında aktif kalır, dışında bırakır; açıkken eşik arasında başlamaz', () => {
  const e = new GestureEngine(XR_CONFIG);
  // press 0.25 < 0.30 < release 0.38: açık elden bu aralığa gelmek jesti BAŞLATMAZ
  assert.equal(frames(e, { left: null, right: makeHand({ index: 0.3 }) }, 10).gesture, null);

  assert.equal(frames(e, { left: null, right: makeHand({ index: 0.1 }) }, 3).gesture, 'walk');
  // aktifken eşikler arasında kalır
  assert.equal(e.update({ left: null, right: makeHand({ index: 0.3 }) }).gesture, 'walk');
  assert.equal(e.update({ left: null, right: makeHand({ index: 0.37 }) }).gesture, 'walk');
  // release üstü -> biter
  assert.equal(e.update({ left: null, right: makeHand({ index: 0.4 }) }).gesture, null);
});

test('tek karelik titreşim (engageFrames) jest başlatmaz', () => {
  const e = new GestureEngine(XR_CONFIG);
  e.update({ left: null, right: makeHand({ index: 0.1 }) });
  e.update({ left: null, right: makeHand({ index: 0.8 }) });
  assert.equal(e.update({ left: null, right: makeHand({ index: 0.1 }) }).gesture, null);
});

test('belirsizlik: aynı elde iki parmak birbirine çok yakınsa eylem yok', () => {
  const e = new GestureEngine(XR_CONFIG);
  const r = frames(e, { left: makeHand({ ring: 0.2, pinky: 0.21 }), right: null }, 3);
  assert.equal(r.gesture, null);
});

test('belirgin biçimde daha kapalı parmak kazanır', () => {
  const e = new GestureEngine(XR_CONFIG);
  const r = frames(e, { left: makeHand({ ring: 0.1, pinky: 0.22 }), right: null }, 3);
  assert.equal(r.gesture, 'turnLeft');
});

test('aktif jest korunur (switchMargin) ama belirgin fark varsa değişir', () => {
  const e = new GestureEngine(XR_CONFIG);
  assert.equal(frames(e, { left: makeHand({ index: 0.2 }), right: null }, 3).gesture, 'walk');
  // yüzük 0.15: fark 0.05 < 0.08 -> walk korunur
  assert.equal(frames(e, { left: makeHand({ index: 0.2, ring: 0.15 }), right: null }, 3).gesture, 'walk');
  // yüzük 0.05: fark 0.15 >= 0.08 -> turnLeft
  assert.equal(frames(e, { left: makeHand({ index: 0.2, ring: 0.05 }), right: null }, 3).gesture, 'turnLeft');
});

test('orta parmak pinch engelleyicidir (yanlış ileri yürümeyi önler)', () => {
  const e = new GestureEngine(XR_CONFIG);
  const r = frames(e, { left: makeHand({ index: 0.2, middle: 0.1 }), right: null }, 3);
  assert.equal(r.gesture, null);
  const r2 = frames(new GestureEngine(XR_CONFIG), { left: makeHand({ index: 0.2, middle: 0.6 }), right: null }, 3);
  assert.equal(r2.gesture, 'walk');
});

test('el kaybolunca tüm hareketler durur; diğer el etkilenmez', () => {
  const e = new GestureEngine(XR_CONFIG);
  const both = { left: makeHand({ index: 0.2 }), right: makeHand({ index: 0.2 }) };
  assert.equal(frames(e, both, 3).gesture, 'walk');
  const r = e.update(none);
  assert.equal(r.gesture, null);
  assert.equal(r.anyTracked, false);

  frames(e, both, 3);
  const r2 = e.update({ left: null, right: both.right });
  assert.equal(r2.tracked.left, false);
  assert.equal(r2.tracked.right, true);
});

test('iki el: farklı jestlerde en kapalı pinch kazanır; tek el yine çalışır', () => {
  const e = new GestureEngine(XR_CONFIG);
  const r = frames(e, { left: makeHand({ index: 0.2 }), right: makeHand({ pinky: 0.1 }) }, 3);
  assert.equal(r.gesture, 'turnRight');
  assert.equal(r.hand, 'right');

  const e2 = new GestureEngine(XR_CONFIG);
  assert.equal(frames(e2, { left: makeHand({ index: 0.2 }), right: null }, 3).gesture, 'walk');
});

test('geçersiz / makul olmayan el verisi yok sayılır', () => {
  const e = new GestureEngine(XR_CONFIG);
  assert.equal(frames(e, { left: makeHand({ index: 0.1 }, 6), right: null }, 3).gesture, null, 'dev el');
  const bad = makeHand({ index: 0.1 });
  bad.indexTip.x = NaN;
  assert.equal(frames(e, { left: bad, right: null }, 3).gesture, null, 'NaN eklem');
});

test('setConfig durumu sıfırlar; masaüstü eşikleri daha geniştir', () => {
  const e = new GestureEngine(XR_CONFIG);
  frames(e, { left: makeHand({ index: 0.1 }), right: null }, 3);
  e.setConfig(DESKTOP_CONFIG);
  assert.equal(e.result.gesture, null);
  // 0.28: XR'da (press .25) başlamaz, masaüstünde (press .30) başlar
  assert.equal(frames(new GestureEngine(XR_CONFIG), { left: makeHand({ index: 0.28 }), right: null }, 3).gesture, null);
  assert.equal(frames(new GestureEngine(DESKTOP_CONFIG), { left: makeHand({ index: 0.28 }), right: null }, 3).gesture, 'walk');
});

test('resolveGesture: boş aday listesi -> null', () => {
  assert.equal(resolveGesture([], null, XR_CONFIG), null);
});

test('adaptörler: MediaPipe indeksleri ve WebXR eklem adları', () => {
  const lm = Array.from({ length: 21 }, (_, i) => ({ x: i, y: 0, z: 0 }));
  const j = fromMediaPipe(lm);
  assert.equal(j.wrist.x, 0);
  assert.equal(j.thumbTip.x, 4);
  assert.equal(j.indexTip.x, 8);
  assert.equal(j.middleKnuckle.x, 9);
  assert.equal(j.middleTip.x, 12);
  assert.equal(j.ringTip.x, 16);
  assert.equal(j.pinkyTip.x, 20);
  assert.equal(fromMediaPipe([]), null);

  const mk = (x) => ({ visible: true, position: { x, y: 0, z: 0 } });
  const joints = {
    'wrist': mk(0),
    'middle-finger-phalanx-proximal': mk(1),
    'thumb-tip': mk(2),
    'index-finger-tip': mk(3),
    'middle-finger-tip': mk(4),
    'ring-finger-tip': mk(5),
    'pinky-finger-tip': mk(6),
  };
  const xr = fromWebXRJoints(joints);
  assert.equal(xr.pinkyTip.x, 6);
  joints['index-finger-tip'].visible = false;
  assert.equal(fromWebXRJoints(joints), null);
  assert.equal(fromWebXRJoints(null), null);
});
