import test from 'node:test';
import assert from 'node:assert/strict';
import { ScaleSystem, Locomotion, headWorldXZ, forwardFromQuaternion } from '../js/locomotion.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b} (eps ${eps})`);

const mkRig = () => ({
  position: { x: 0, y: 0, z: 0 },
  rotation: { y: 0 },
  scale: { x: 1, y: 1, z: 1 },
});
const HEAD = { x: 0, y: 1.6, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
const quatAxis = (axis, deg) => {
  const h = (deg * Math.PI) / 360;
  const s = Math.sin(h);
  return { qx: axis === 'x' ? s : 0, qy: axis === 'y' ? s : 0, qz: axis === 'z' ? s : 0, qw: Math.cos(h) };
};
const INSTANT = { walkAccelTau: 0, turnAccelTau: 0, turnDecelTau: 0, walkSpeed: 1.4, turnSpeedDeg: 90 };

function make(config = INSTANT) {
  const rig = mkRig();
  const scaleSystem = new ScaleSystem({ ratio: 70 });
  const loco = new Locomotion({ rig, scaleSystem, config });
  return { rig, loco, scaleSystem };
}

function run(loco, gesture, head, seconds, fps = 60) {
  const dt = 1 / fps;
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) loco.update(dt, gesture, head);
}

test('1:70 ölçek hesabı', () => {
  const s = new ScaleSystem({ ratio: 70, humanHeight: 1.7, eyeHeight: 1.6 });
  near(s.viewerScale, 1 / 70);
  near(s.eyeHeightScaled, 1.6 / 70);
  near(s.eyeHeightScaled, 0.022857, 1e-6);
  near(s.toScene(1.7), 1.7 / 70);
  near(s.toReal(s.toScene(5)), 5);
  assert.equal(s.label(), '1:70');
  assert.throws(() => new ScaleSystem({ ratio: 0 }));
});

test('rig ölçeği uniform 1/70 olarak uygulanır', () => {
  const { rig } = make();
  near(rig.scale.x, 1 / 70);
  near(rig.scale.y, 1 / 70);
  near(rig.scale.z, 1 / 70);
});

test('ileri yürüme: 1.4 m/s insan hızı -> sahnede 1.4/70 birim/sn', () => {
  const { rig, loco } = make();
  run(loco, 'walk', HEAD, 1);
  near(rig.position.z, -1.4 / 70, 1e-9);
  near(rig.position.x, 0, 1e-12);
  near(loco.state.walkSpeedHuman, 1.4, 1e-9);
});

test('hız kare hızından bağımsız (30 / 60 / 144 fps)', () => {
  const out = [30, 60, 144].map((fps) => {
    const { rig, loco } = make();
    run(loco, 'walk', HEAD, 2, fps);
    return rig.position.z;
  });
  near(out[0], out[1], 1e-9);
  near(out[1], out[2], 1e-9);
});

test('yumuşak başlangıç da kare hızından (neredeyse) bağımsız', () => {
  const dist = (fps) => {
    const { rig, loco } = make({ ...INSTANT, walkAccelTau: 0.08 });
    run(loco, 'walk', HEAD, 2, fps);
    return rig.position.z;
  };
  // Hız yükselmesi her fps'de aynı eğriyi izler; konum ayrık integrasyondan dolayı
  // yalnızca küçük bir farkla (< %1) değişir.
  const slow = dist(30);
  const fast = dist(144);
  assert.ok(Math.abs(slow - fast) / Math.abs(fast) < 0.01, `${slow} vs ${fast}`);
});

test('pinch bırakılınca yürüyüş anında durur', () => {
  const { rig, loco } = make({ ...INSTANT, walkAccelTau: 0.08 });
  run(loco, 'walk', HEAD, 0.5);
  const z = rig.position.z;
  assert.ok(loco.walkVel > 0);
  loco.update(1 / 60, null, HEAD);
  assert.equal(loco.walkVel, 0);
  assert.equal(rig.position.z, z);
});

test('dikey bakış yürüyüşü etkilemez (60° yukarı / aşağı)', () => {
  for (const deg of [60, -60, 85]) {
    const { rig, loco } = make();
    run(loco, 'walk', { ...HEAD, ...quatAxis('x', deg) }, 1);
    near(rig.position.z, -1.4 / 70, 1e-9);
    near(rig.position.y, 0, 1e-12);
  }
});

test('tam dikey bakışta yürüyüş son yatay yönü kullanır (NaN yok)', () => {
  const { rig, loco } = make();
  run(loco, 'walk', HEAD, 0.2);
  const z0 = rig.position.z;
  run(loco, 'walk', { ...HEAD, ...quatAxis('x', 90) }, 0.2);
  assert.ok(Number.isFinite(rig.position.z) && Number.isFinite(rig.position.x));
  assert.ok(rig.position.z < z0);
});

test('yürüyüş baş yönüne göre: 90° sola bakınca -X', () => {
  const { rig, loco } = make();
  run(loco, 'walk', { ...HEAD, ...quatAxis('y', 90) }, 1);
  near(rig.position.x, -1.4 / 70, 1e-9);
  near(rig.position.z, 0, 1e-9);
});

test('sağa dönüş: rig yaw negatif, 90° sonra yürüyüş +X yönünde', () => {
  const { rig, loco } = make();
  run(loco, 'turnRight', HEAD, 1);
  near(rig.rotation.y, -Math.PI / 2, 1e-9);
  run(loco, 'walk', HEAD, 1);
  near(rig.position.x, 1.4 / 70, 1e-9);
  near(rig.position.z, 0, 1e-9);
});

test('sola dönüş: rig yaw pozitif', () => {
  const { rig, loco } = make();
  run(loco, 'turnLeft', HEAD, 0.5);
  near(rig.rotation.y, Math.PI / 4, 1e-9);
});

test('dönüş başın dünya konumunu korur (kafa etrafında döner)', () => {
  const { rig, loco, scaleSystem } = make();
  const head = { x: 0.3, y: 1.6, z: -0.2, qx: 0, qy: 0, qz: 0, qw: 1 };
  rig.position.x = 0.1;
  rig.position.z = -0.05;
  const s = scaleSystem.viewerScale;
  const before = headWorldXZ(rig.position, rig.rotation.y, s, head);
  run(loco, 'turnRight', head, 1.3);
  const after = headWorldXZ(rig.position, rig.rotation.y, s, head);
  near(after.x, before.x, 1e-12);
  near(after.z, before.z, 1e-12);
  assert.ok(Math.abs(rig.rotation.y) > 1);
});

test('dönüş yumuşak başlar ve bırakınca kısa sürede biter', () => {
  const { loco } = make({ ...INSTANT, turnAccelTau: 0.12, turnDecelTau: 0.04 });
  loco.update(1 / 60, 'turnRight', HEAD);
  assert.ok(Math.abs(loco.turnVel) > 0 && Math.abs(loco.turnVel) < (90 * Math.PI) / 180, 'ilk karede tam hıza çıkmaz');
  run(loco, 'turnRight', HEAD, 1);
  near(Math.abs(loco.turnVel), (90 * Math.PI) / 180, 1e-3);
  run(loco, null, HEAD, 0.6);
  assert.equal(loco.turnVel, 0);
});

test('çok uzun kare (sekme arka planda) sıçrama yapmaz: dt 0.1 ile sınırlı', () => {
  const { rig, loco } = make();
  loco.update(5, 'walk', HEAD);
  near(rig.position.z, -(1.4 / 70) * 0.1, 1e-9);
});

test('local referans alanı yedeği göz yüksekliğini ölçekli ekler; local-floor eklemez', () => {
  const a = make();
  a.loco.setReferenceSpace('local');
  near(a.rig.position.y, 1.6 / 70, 1e-12);
  a.loco.setReferenceSpace('local-floor');
  near(a.rig.position.y, 0, 1e-12);
});

test('reset başlangıç pozuna döner; setStart gerçek metreyi sahne birimine çevirir', () => {
  const { rig, loco } = make();
  loco.setStart({ x: 0, z: 10, yawDeg: 0 });
  near(rig.position.z, 10 / 70, 1e-12);
  run(loco, 'walk', HEAD, 1);
  run(loco, 'turnLeft', HEAD, 1);
  loco.reset();
  near(rig.position.z, 10 / 70, 1e-12);
  near(rig.position.x, 0, 1e-12);
  near(rig.rotation.y, 0, 1e-12);
});

test('hareket sınırı: başlangıçtan limitReal metreden fazla uzaklaşılmaz', () => {
  const { rig, loco, scaleSystem } = make({ ...INSTANT, walkSpeed: 50, limitReal: 3 });
  run(loco, 'walk', HEAD, 5);
  const d = Math.hypot(rig.position.x, rig.position.z);
  near(d, scaleSystem.toScene(3), 1e-9);
});

test('forwardFromQuaternion: birim kuaterniyon -Z; +90° Y -> -X', () => {
  const f = forwardFromQuaternion({ x: 0, y: 0, z: 0, w: 1 });
  near(f.x, 0);
  near(f.z, -1);
  const q = quatAxis('y', 90);
  const g = forwardFromQuaternion({ x: q.qx, y: q.qy, z: q.qz, w: q.qw });
  near(g.x, -1, 1e-12);
  near(g.z, 0, 1e-12);
});
