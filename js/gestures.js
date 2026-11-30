// gestures.js — ortak jest motoru.
// DOM veya THREE'ye bağımlı DEĞİLDİR; yalnızca {x,y,z} noktalarıyla çalışır.
// Hem WebXR (Quest 3) hem de MediaPipe (masaüstü webcam) verisi aynı motora girer.
//
// Jest eşlemesi:
//   başparmak + işaret  -> 'walk'      (ileri)
//   başparmak + serçe   -> 'turnRight' (sağa dön)
//   başparmak + yüzük   -> 'turnLeft'  (sola dön)
//   (başparmak + orta   -> engelleyici; hiçbir eylem yok, yanlış tetiklemeyi önler)

export const GESTURES = Object.freeze({
  WALK: 'walk',
  TURN_RIGHT: 'turnRight',
  TURN_LEFT: 'turnLeft',
});

export const FINGERS = Object.freeze(['index', 'middle', 'ring', 'pinky']);

export const FINGER_TO_GESTURE = Object.freeze({
  index: GESTURES.WALK,
  middle: null, // engelleyici parmak
  ring: GESTURES.TURN_LEFT,
  pinky: GESTURES.TURN_RIGHT,
});

export const HAND_KEYS = Object.freeze(['left', 'right']);

/**
 * Eşikler "el büyüklüğüne" oranlıdır (bilek -> orta parmak eklemi mesafesi).
 * ratio = |başparmak ucu - parmak ucu| / elBüyüklüğü
 *  - pressRatio   : altına inince pinch BAŞLAR
 *  - releaseRatio : üstüne çıkınca pinch BİTER (hysteresis: press < release)
 */
export const XR_CONFIG = Object.freeze({
  pressRatio: 0.25,
  releaseRatio: 0.38,
  engageFrames: 2, // pinch'in başlaması için ardışık kare sayısı (titreşim filtresi)
  switchMargin: 0.08, // aktif jestten başkasına geçmek için gereken oran farkı
  ambiguityEps: 0.03, // aynı elde iki aday bu kadar yakınsa belirsiz -> eylem yok
  minHandSize: 0.04, // metre; makul olmayan el ölçülerini yok say
  maxHandSize: 0.2,
});

// Webcam + MediaPipe daha gürültülü olduğundan eşikler biraz daha geniş.
export const DESKTOP_CONFIG = Object.freeze({
  ...XR_CONFIG,
  pressRatio: 0.3,
  releaseRatio: 0.45,
});

/* ------------------------------------------------------------------ */
/* Geometri                                                            */
/* ------------------------------------------------------------------ */

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

const JOINT_KEYS = ['wrist', 'middleKnuckle', 'thumbTip', 'indexTip', 'middleTip', 'ringTip', 'pinkyTip'];

export function isValidHand(j) {
  if (!j) return false;
  for (const k of JOINT_KEYS) {
    const p = j[k];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return false;
  }
  return true;
}

/** El büyüklüğü: bilek ile orta parmak eklemi (MCP) arasındaki mesafe. */
export function handSize(j) {
  return dist(j.wrist, j.middleKnuckle);
}

/** Her parmak için normalize pinch oranı. */
export function pinchRatios(j, size = handSize(j)) {
  return {
    index: dist(j.thumbTip, j.indexTip) / size,
    middle: dist(j.thumbTip, j.middleTip) / size,
    ring: dist(j.thumbTip, j.ringTip) / size,
    pinky: dist(j.thumbTip, j.pinkyTip) / size,
  };
}

/* ------------------------------------------------------------------ */
/* Veri adaptörleri                                                    */
/* ------------------------------------------------------------------ */

// MediaPipe Hand Landmarker indeksleri
const MP_INDEX = {
  wrist: 0,
  thumbTip: 4,
  middleKnuckle: 9,
  indexTip: 8,
  middleTip: 12,
  ringTip: 16,
  pinkyTip: 20,
};

/** MediaPipe worldLandmarks (metre cinsinden, elin merkezine göre) -> ortak biçim. */
export function fromMediaPipe(landmarks) {
  if (!landmarks || landmarks.length < 21) return null;
  const out = {};
  for (const key in MP_INDEX) out[key] = landmarks[MP_INDEX[key]];
  return out;
}

// WebXR Hand Input eklem adları
export const XR_JOINT_NAMES = Object.freeze({
  wrist: 'wrist',
  middleKnuckle: 'middle-finger-phalanx-proximal', // MCP eklemi
  thumbTip: 'thumb-tip',
  indexTip: 'index-finger-tip',
  middleTip: 'middle-finger-tip',
  ringTip: 'ring-finger-tip',
  pinkyTip: 'pinky-finger-tip',
});

/**
 * WebXR eklemleri (three.js `hand.joints` nesnesi: { 'wrist': Object3D, ... }) -> ortak biçim.
 * Herhangi bir eklem yoksa / görünmezse null döner (el takip edilmiyor sayılır).
 */
export function fromWebXRJoints(joints) {
  if (!joints) return null;
  const out = {};
  for (const key in XR_JOINT_NAMES) {
    const joint = joints[XR_JOINT_NAMES[key]];
    if (!joint || joint.visible === false || !joint.position) return null;
    out[key] = joint.position;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Öncelik / çakışma çözümü                                            */
/* ------------------------------------------------------------------ */

/**
 * Aktif pinch adayları arasından TEK bir kazanan seçer.
 * Öncelik sırası:
 *  1) Zaten aktif olan jest korunur (fark < switchMargin ise başka jeste geçilmez).
 *  2) Aksi halde en küçük normalize mesafe (en kapalı pinch) kazanır.
 *  3) Aynı elde iki aday birbirine ambiguityEps'ten yakınsa belirsizdir -> eylem yok.
 *  4) Kazanan "orta parmak" ise (engelleyici) -> eylem yok.
 */
export function resolveGesture(candidates, current, config) {
  if (!candidates.length) return null;
  const sorted = candidates.slice().sort((a, b) => a.ratio - b.ratio);
  let best = sorted[0];

  const cur = current
    ? candidates.find((c) => c.hand === current.hand && c.finger === current.finger)
    : undefined;

  if (cur && best !== cur && cur.ratio - best.ratio < config.switchMargin) best = cur;

  if (best !== cur) {
    const rival = sorted.find(
      (c) => c !== best && c.hand === best.hand && c.ratio - best.ratio < config.ambiguityEps,
    );
    if (rival) return null;
  }

  if (best.gesture === null) return null;
  return best;
}

/* ------------------------------------------------------------------ */
/* Motor                                                               */
/* ------------------------------------------------------------------ */

function newHandState() {
  return {
    tracked: false,
    size: 0,
    ratios: { index: NaN, middle: NaN, ring: NaN, pinky: NaN },
    pinched: { index: false, middle: false, ring: false, pinky: false },
    counts: { index: 0, middle: 0, ring: 0, pinky: 0 },
  };
}

function clearHandState(st) {
  st.tracked = false;
  st.size = 0;
  for (const f of FINGERS) {
    st.ratios[f] = NaN;
    st.pinched[f] = false;
    st.counts[f] = 0;
  }
}

export class GestureEngine {
  constructor(config = XR_CONFIG) {
    this.config = { ...config };
    this.reset();
  }

  setConfig(config) {
    this.config = { ...config };
    this.reset();
  }

  reset() {
    this.hands = { left: newHandState(), right: newHandState() };
    this.current = null;
    this.result = {
      gesture: null,
      hand: null,
      finger: null,
      anyTracked: false,
      tracked: { left: false, right: false },
      ratios: { left: null, right: null },
      pinched: {
        left: { ...this.hands.left.pinched },
        right: { ...this.hands.right.pinched },
      },
    };
  }

  /**
   * @param {{left: object|null, right: object|null}} input  ortak biçimde eklemler
   * @returns sonuç: { gesture, hand, finger, anyTracked, tracked, ratios, pinched }
   * Bir el yoksa / geçersizse o elin tüm pinch durumu anında sıfırlanır
   * (el kameradan çıkınca hareket durur).
   */
  update(input) {
    const cfg = this.config;
    const candidates = [];

    for (const key of HAND_KEYS) {
      const st = this.hands[key];
      const joints = input ? input[key] : null;

      if (!isValidHand(joints)) {
        clearHandState(st);
        continue;
      }
      const size = handSize(joints);
      if (!(size >= cfg.minHandSize && size <= cfg.maxHandSize)) {
        clearHandState(st);
        continue;
      }

      st.tracked = true;
      st.size = size;
      st.ratios = pinchRatios(joints, size);

      for (const f of FINGERS) {
        const v = st.ratios[f];
        if (st.pinched[f]) {
          if (v > cfg.releaseRatio) {
            st.pinched[f] = false;
            st.counts[f] = 0;
          }
        } else if (v < cfg.pressRatio) {
          st.counts[f] += 1;
          if (st.counts[f] >= cfg.engageFrames) st.pinched[f] = true;
        } else {
          st.counts[f] = 0;
        }
        if (st.pinched[f]) {
          candidates.push({ hand: key, finger: f, gesture: FINGER_TO_GESTURE[f], ratio: v });
        }
      }
    }

    const winner = resolveGesture(candidates, this.current, cfg);
    this.current = winner ? { hand: winner.hand, finger: winner.finger } : null;

    const L = this.hands.left;
    const R = this.hands.right;
    this.result = {
      gesture: winner ? winner.gesture : null,
      hand: winner ? winner.hand : null,
      finger: winner ? winner.finger : null,
      anyTracked: L.tracked || R.tracked,
      tracked: { left: L.tracked, right: R.tracked },
      ratios: { left: L.tracked ? L.ratios : null, right: R.tracked ? R.ratios : null },
      pinched: { left: { ...L.pinched }, right: { ...R.pinched } },
    };
    return this.result;
  }
}
