// locomotion.js — ölçek sistemi ve hareket.
// THREE'ye bağımlı değildir (rig: position{x,y,z}, rotation{y}, scale{x,y,z} alanları yeterli);
// böylece matematik Node'da test edilebilir.
//
// ÖLÇEK MODELİ (ayrıntı README'de)
//   1) Sahne birimi        : 1 birim = 1 metre, MAKETİN kendi metresi.
//   2) Maket ölçeği        : 1:70 -> 1 gerçek metre = 1/70 sahne birimi.
//   3) Görüntüleyici ölçeği: "rig" (kamera + eller) grubuna TEK bir uniform ölçek (1/70) verilir.
//   4) XR tracking         : baş/el pozları ASLA elle çarpılmaz; WebXR'ın verdiği fiziksel (gerçek metre)
//                            pozlar rig'in içinde kalır, rig ölçeği onları sahneye dönüştürür.
//   Sonuç: fiziksel göz yüksekliği h metre ise sahnedeki göz yüksekliği h/70 olur (zorlanmaz).

export class ScaleSystem {
  constructor({ ratio = 70, humanHeight = 1.7, eyeHeight = 1.6 } = {}) {
    if (!(ratio > 0)) throw new RangeError('ratio > 0 olmalı');
    this.ratio = ratio;
    this.humanHeight = humanHeight; // gerçek metre
    this.eyeHeight = eyeHeight; // gerçek metre (referans; XR'da fiziksel baş yüksekliği kullanılır)
  }

  /** Görüntüleyici (rig) ölçeği ve tam-ölçek -> maket dönüşümü: 1 / ratio */
  get viewerScale() {
    return 1 / this.ratio;
  }

  get modelFromFullScale() {
    return 1 / this.ratio;
  }

  /** Referans göz yüksekliğinin sahne birimindeki karşılığı (≈ 0.02286). */
  get eyeHeightScaled() {
    return this.eyeHeight * this.viewerScale;
  }

  toScene(realMetres) {
    return realMetres * this.viewerScale;
  }

  toReal(sceneUnits) {
    return sceneUnits / this.viewerScale;
  }

  label() {
    return `1:${this.ratio}`;
  }
}

/** Birim kuaterniyon ile (0,0,-1) vektörünü döndürür -> bakış yönü. */
export function forwardFromQuaternion(q) {
  return {
    x: -2 * (q.x * q.z + q.w * q.y),
    y: -2 * (q.y * q.z - q.w * q.x),
    z: -(1 - 2 * (q.x * q.x + q.y * q.y)),
  };
}

/** Baş (rig'e göre yerel konum) -> dünya XZ konumu. rig yalnızca Y ekseninde döner. */
export function headWorldXZ(rigPos, yaw, scale, head) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const lx = head.x * scale;
  const lz = head.z * scale;
  return { x: rigPos.x + lx * c + lz * s, z: rigPos.z - lx * s + lz * c };
}

const DEFAULTS = Object.freeze({
  walkSpeed: 1.6, // m/s, İNSAN ölçeğinde (sahnede bu değer ölçekle küçülür)
  turnSpeedDeg: 70, // derece/sn
  walkAccelTau: 0.08, // yürüyüş hız yükselme zaman sabiti (durma ANINDA)
  turnAccelTau: 0.12, // dönüş yumuşak başlangıç
  turnDecelTau: 0.04, // dönüş yumuşak bitiş
  maxDelta: 0.1, // sn; uzun karelerde sıçramayı önler
  limitReal: 60, // gerçek metre; başlangıçtan en fazla bu kadar uzaklaşılabilir
});

export class Locomotion {
  /**
   * @param {{rig: object, scaleSystem: ScaleSystem, config?: object}} opts
   */
  constructor({ rig, scaleSystem, config = {} }) {
    this.rig = rig;
    this.scaleSystem = scaleSystem;
    this.config = { ...DEFAULTS, ...config };
    this.walkVel = 0; // sahne birimi / sn
    this.turnVel = 0; // rad / sn
    this.lastForward = { x: 0, z: -1 }; // rig'e göre yerel yatay bakış (dikey bakışta yedek)
    this.floorOffset = 0;
    this.start = { x: 0, z: 0, yaw: 0 }; // sahne birimi / radyan
    this.state = { walkSpeedWorld: 0, walkSpeedHuman: 0, turnRateDeg: 0 };
    this.applyViewerScale();
  }

  applyViewerScale() {
    const s = this.scaleSystem.viewerScale;
    this.rig.scale.x = s;
    this.rig.scale.y = s;
    this.rig.scale.z = s;
  }

  /** Başlangıç noktası: gerçek metre (x, z) ve derece (yaw). */
  setStart({ x = 0, z = 0, yawDeg = 0 } = {}) {
    this.start = {
      x: this.scaleSystem.toScene(x),
      z: this.scaleSystem.toScene(z),
      yaw: (yawDeg * Math.PI) / 180,
    };
    this.reset();
  }

  /**
   * 'local-floor' / 'bounded-floor': zemin y=0 -> rig.y = 0, göz yüksekliği DOĞRUDAN fiziksel baştan gelir.
   * 'local' (yedek): başlangıç baş konumu y≈0 olduğundan referans göz yüksekliği kadar yukarı taşınır.
   * 'desktop': kamera yerel konumu zaten (0, eyeHeight, 0).
   */
  setReferenceSpace(type) {
    this.floorOffset = type === 'local' ? this.scaleSystem.eyeHeightScaled : 0;
    this.rig.position.y = this.floorOffset;
  }

  reset() {
    this.rig.position.x = this.start.x;
    this.rig.position.z = this.start.z;
    this.rig.position.y = this.floorOffset;
    this.rig.rotation.y = this.start.yaw;
    this.walkVel = 0;
    this.turnVel = 0;
    this.state.walkSpeedWorld = 0;
    this.state.walkSpeedHuman = 0;
    this.state.turnRateDeg = 0;
  }

  /**
   * @param {number} dt saniye
   * @param {string|null} gesture 'walk' | 'turnRight' | 'turnLeft' | null
   * @param {{x:number,y:number,z:number,qx:number,qy:number,qz:number,qw:number}} head
   *        rig'e göre YEREL baş konumu ve yönelimi (WebXR'dan olduğu gibi; ölçeklenmemiş)
   */
  update(dt, gesture, head) {
    const cfg = this.config;
    const rig = this.rig;
    const scale = this.scaleSystem.viewerScale;
    dt = Math.min(Math.max(dt, 0), cfg.maxDelta);

    const k = (tau) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

    /* ---- Dönüş: başın dünya konumu sabit kalacak şekilde (kafa etrafında) ---- */
    const turnMax = (cfg.turnSpeedDeg * Math.PI) / 180;
    let turnTarget = 0;
    if (gesture === 'turnRight') turnTarget = -turnMax; // sağa dönüş = Y ekseninde negatif
    else if (gesture === 'turnLeft') turnTarget = turnMax;

    const turning = turnTarget !== 0;
    this.turnVel += (turnTarget - this.turnVel) * k(turning ? cfg.turnAccelTau : cfg.turnDecelTau);
    if (!turning && Math.abs(this.turnVel) < 1e-4) this.turnVel = 0;

    const dYaw = this.turnVel * dt;
    if (dYaw !== 0) {
      const before = headWorldXZ(rig.position, rig.rotation.y, scale, head);
      rig.rotation.y += dYaw;
      const after = headWorldXZ(rig.position, rig.rotation.y, scale, head);
      rig.position.x += before.x - after.x;
      rig.position.z += before.z - after.z;
    }

    /* ---- Yürüme: yalnızca yatay bakış yönü; dikey bakış etkilemez ---- */
    const walkTarget = gesture === 'walk' ? cfg.walkSpeed * scale : 0;
    if (walkTarget === 0) this.walkVel = 0; // bırakınca ANINDA dur
    else this.walkVel += (walkTarget - this.walkVel) * k(cfg.walkAccelTau);

    if (this.walkVel !== 0) {
      const q = { x: head.qx, y: head.qy, z: head.qz, w: head.qw };
      const f = forwardFromQuaternion(q);
      let fx = f.x;
      let fz = f.z;
      const len = Math.hypot(fx, fz);
      if (len > 1e-3) {
        fx /= len;
        fz /= len;
        this.lastForward.x = fx;
        this.lastForward.z = fz;
      } else {
        fx = this.lastForward.x;
        fz = this.lastForward.z;
      }
      const yaw = rig.rotation.y;
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const wx = fx * c + fz * s;
      const wz = -fx * s + fz * c;
      rig.position.x += wx * this.walkVel * dt;
      rig.position.z += wz * this.walkVel * dt;

      const limit = this.scaleSystem.toScene(cfg.limitReal);
      const ox = rig.position.x - this.start.x;
      const oz = rig.position.z - this.start.z;
      const d = Math.hypot(ox, oz);
      if (d > limit) {
        rig.position.x = this.start.x + (ox / d) * limit;
        rig.position.z = this.start.z + (oz / d) * limit;
      }
    }

    this.state.walkSpeedWorld = this.walkVel;
    this.state.walkSpeedHuman = this.walkVel / scale;
    this.state.turnRateDeg = (this.turnVel * 180) / Math.PI;
    return this.state;
  }
}
