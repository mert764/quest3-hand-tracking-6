// desktop-hands.js — masaüstü webcam + MediaPipe Hand Landmarker.
// MediaPipe yalnızca "Start Camera" ile ve gerektiğinde (lazy) yüklenir; Quest'te hiç indirilmez.

import { fromMediaPipe } from './gestures.js';

const MP_VERSION = '0.10.14';
const MP_BUNDLE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MP_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };

const STALE_MS = 300; // bu süreden uzun süre yeni sonuç gelmezse eller kayıp sayılır

function friendlyError(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new Error('Kamera izni reddedildi. Tarayıcı adres çubuğundan kamera iznini verip tekrar deneyin.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new Error('Kamera bulunamadı. Bir webcam bağlı olduğundan emin olun.');
  }
  if (name === 'NotReadableError') {
    return new Error('Kamera başka bir uygulama tarafından kullanılıyor olabilir.');
  }
  return err instanceof Error ? err : new Error(String(err));
}

export class DesktopHandTracker {
  /** @param {{video: HTMLVideoElement, overlay: HTMLCanvasElement}} els */
  constructor({ video, overlay }) {
    this.video = video;
    this.overlay = overlay;
    this.status = 'off'; // 'off' | 'loading' | 'running' | 'error'
    this.stream = null;
    this.landmarker = null;
    this.hands = { left: null, right: null };
    this.overlayData = [];
    this.highlight = null;
    this.lastVideoTime = -1;
    this.lastResultAt = 0;
    this._token = 0;
  }

  get running() {
    return this.status === 'running';
  }

  async start() {
    if (this.status === 'loading' || this.status === 'running') return;
    this.status = 'loading';
    const token = ++this._token;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.status = 'error';
      throw new Error('Bu tarayıcı kamera erişimini desteklemiyor (HTTPS veya localhost gerekir).');
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      if (token !== this._token) return this._abort();

      this.video.srcObject = this.stream;
      await this.video.play();
      if (token !== this._token) return this._abort();
      this.overlay.width = this.video.videoWidth || 640;
      this.overlay.height = this.video.videoHeight || 480;

      const mod = await import(/* @vite-ignore */ MP_BUNDLE);
      if (token !== this._token) return this._abort();
      const vision = await mod.FilesetResolver.forVisionTasks(MP_WASM);
      const make = (delegate) =>
        mod.HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MP_MODEL, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      let lm;
      try {
        lm = await make('GPU');
      } catch (gpuErr) {
        console.warn('MediaPipe GPU delegesi başarısız, CPU deneniyor:', gpuErr);
        lm = await make('CPU');
      }
      if (token !== this._token) {
        lm.close();
        return this._abort();
      }
      this.landmarker = lm;
      this.lastVideoTime = -1;
      this.lastResultAt = performance.now();
      this.status = 'running';
    } catch (err) {
      this._cleanup();
      this.status = 'error';
      throw friendlyError(err);
    }
  }

  _abort() {
    this._cleanup();
    this.status = 'off';
  }

  stop() {
    this._token++;
    this._cleanup();
    this.status = 'off';
  }

  _cleanup() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.video.srcObject = null;
    if (this.landmarker) {
      try { this.landmarker.close(); } catch (_) { /* yoksay */ }
    }
    this.landmarker = null;
    this.hands = { left: null, right: null };
    this.overlayData = [];
    this.clearOverlay();
  }

  clearOverlay() {
    const ctx = this.overlay.getContext('2d');
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
  }

  /** Pinch durumu (renk geri bildirimi için) — jest motoru sonucundaki `pinched`. */
  setHighlight(pinched) {
    this.highlight = pinched;
  }

  /** Her animasyon karesinde çağrılır; yalnızca yeni video karesi varsa algılama yapar. */
  update() {
    if (this.status !== 'running' || !this.landmarker || this.video.readyState < 2) return;
    const now = performance.now();
    if (this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      let res;
      try {
        res = this.landmarker.detectForVideo(this.video, now);
      } catch (err) {
        console.warn('detectForVideo hatası:', err);
        return;
      }
      this._convert(res);
      this.lastResultAt = now;
    }
    this._draw();
  }

  _convert(res) {
    const hands = { left: null, right: null };
    const overlay = [];
    const n = res && res.landmarks ? res.landmarks.length : 0;
    const handed = (res && (res.handedness || res.handednesses)) || [];
    for (let i = 0; i < n; i++) {
      const label = handed[i] && handed[i][0] ? handed[i][0].categoryName : null;
      // MediaPipe, görüntünün aynalı (selfie) olduğunu varsayar. Webcam akışı ham (aynasız)
      // geldiği için etiket gerçek elin tersidir -> değiş tokuş.
      let key = label === 'Left' ? 'right' : 'left';
      if (hands[key]) key = key === 'left' ? 'right' : 'left';
      if (hands[key]) continue;
      const world = (res.worldLandmarks && res.worldLandmarks[i]) || res.landmarks[i];
      hands[key] = fromMediaPipe(world);
      overlay.push({ key, landmarks: res.landmarks[i] });
    }
    this.hands = hands;
    this.overlayData = overlay;
  }

  /** Jest motoru girdisi. Sonuçlar bayatladıysa eller kayıp sayılır. */
  getHands() {
    if (this.status !== 'running' || performance.now() - this.lastResultAt > STALE_MS * 10) {
      return { left: null, right: null };
    }
    return this.hands;
  }

  _draw() {
    const ctx = this.overlay.getContext('2d');
    const W = this.overlay.width;
    const H = this.overlay.height;
    ctx.clearRect(0, 0, W, H);
    for (const h of this.overlayData) {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [a, b] of CONNECTIONS) {
        ctx.moveTo(h.landmarks[a].x * W, h.landmarks[a].y * H);
        ctx.lineTo(h.landmarks[b].x * W, h.landmarks[b].y * H);
      }
      ctx.stroke();
      ctx.fillStyle = '#4da3ff';
      for (const p of h.landmarks) {
        ctx.beginPath();
        ctx.arc(p.x * W, p.y * H, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      const pinched = this.highlight && this.highlight[h.key];
      if (pinched) {
        ctx.fillStyle = '#38e07b';
        for (const f of ['index', 'ring', 'pinky']) {
          if (!pinched[f]) continue;
          for (const idx of [TIP[f], TIP.thumb]) {
            ctx.beginPath();
            ctx.arc(h.landmarks[idx].x * W, h.landmarks[idx].y * H, 7, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }
}
