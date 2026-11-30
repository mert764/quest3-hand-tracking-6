// xr-manager.js — immersive-vr oturum yaşam döngüsü + VR içi 3D durum göstergesi (HUD).

import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/* VR durum göstergesi: görüşü kapatmayan küçük, kameraya sabit panel  */
/* ------------------------------------------------------------------ */

function roundRectPath(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

export class XRStatusHud {
  constructor(camera) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 320;
    this.canvas.height = 160;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.geometry = new THREE.PlaneGeometry(0.2, 0.1);
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    // Kamera yerel birimleri (fiziksel metre): 0.6 m ileride, görüş alanının alt kısmında.
    this.mesh.position.set(0, -0.2, -0.6);
    this.mesh.renderOrder = 999;
    this.mesh.visible = false;
    this.camera = camera;
    camera.add(this.mesh);
    this.key = '';
  }

  setVisible(v) {
    this.mesh.visible = v;
    if (!v) this.key = '';
  }

  update({ gesture, left, right, warning, dataText }) {
    const key = `${gesture}|${+!!left}|${+!!right}|${warning || ''}|${dataText || ''}`;
    if (key === this.key) return; // yalnızca durum değişince yeniden çiz
    this.key = key;

    const g = this.ctx;
    const W = this.canvas.width;
    g.clearRect(0, 0, W, this.canvas.height);
    g.fillStyle = 'rgba(10,14,24,0.62)';
    roundRectPath(g, 2, 2, W - 4, this.canvas.height - 4, 20);
    g.fill();

    if (warning) {
      g.fillStyle = '#ffd180';
      g.font = 'bold 17px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(warning, W / 2, 22);
    }

    const items = [
      ['turnLeft', W * 0.2],
      ['walk', W * 0.5],
      ['turnRight', W * 0.8],
    ];
    const cy = 66;
    for (const [name, cx] of items) {
      const active = gesture === name;
      g.fillStyle = active ? '#38e07b' : 'rgba(255,255,255,0.14)';
      roundRectPath(g, cx - 30, cy - 30, 60, 60, 14);
      g.fill();
      g.fillStyle = active ? '#04210f' : 'rgba(255,255,255,0.75)';
      g.beginPath();
      if (name === 'walk') {
        g.moveTo(cx, cy - 16); g.lineTo(cx + 16, cy + 12); g.lineTo(cx - 16, cy + 12);
      } else if (name === 'turnLeft') {
        g.moveTo(cx - 16, cy); g.lineTo(cx + 12, cy - 16); g.lineTo(cx + 12, cy + 16);
      } else {
        g.moveTo(cx + 16, cy); g.lineTo(cx - 12, cy - 16); g.lineTo(cx - 12, cy + 16);
      }
      g.closePath();
      g.fill();
    }

    g.font = 'bold 15px system-ui, sans-serif';
    g.textBaseline = 'middle';
    const dot = (label, x, ok) => {
      g.fillStyle = ok ? '#38e07b' : '#ff6b6b';
      g.beginPath();
      g.arc(x, 111, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.textAlign = 'left';
      g.fillText(label, x + 12, 111);
    };
    dot('L', W * 0.36, left);
    dot('R', W * 0.58, right);

    if (dataText) {
      g.fillStyle = '#ff9bd0';
      g.font = 'bold 15px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(dataText, W / 2, 141);
    }

    this.texture.needsUpdate = true;
  }

  dispose() {
    this.camera.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Oturum yöneticisi                                                   */
/* ------------------------------------------------------------------ */

export class XRManager {
  /**
   * @param {{renderer: THREE.WebGLRenderer, camera: THREE.Camera,
   *          onStart?: Function, onEnd?: Function, onMessage?: (level:string, text:string)=>void}} opts
   */
  constructor({ renderer, camera, onStart, onEnd, onMessage }) {
    this.renderer = renderer;
    this.camera = camera;
    this.onStart = onStart || (() => {});
    this.onEnd = onEnd || (() => {});
    this.onMessage = onMessage || (() => {});
    this.session = null;
    this.supported = false;
    this.referenceSpaceType = null;
    this.handTrackingEnabled = null; // true / false / null (bilinmiyor)
    this.hud = new XRStatusHud(camera);
    this._onSessionEnd = this._onSessionEnd.bind(this);
    this._onInputSourcesChange = () => {};
  }

  get isPresenting() {
    return !!this.session;
  }

  /** Cihaz/tarayıcı immersive-vr destekliyor mu? */
  async checkSupport() {
    try {
      this.supported = !!(navigator.xr && (await navigator.xr.isSessionSupported('immersive-vr')));
    } catch (err) {
      console.warn('isSessionSupported hata verdi:', err);
      this.supported = false;
    }
    return this.supported;
  }

  /** Giriş kaynaklarından kontrolcü ve el sayısı. */
  inputCounts() {
    let hands = 0;
    let controllers = 0;
    if (this.session) {
      for (const src of this.session.inputSources) {
        if (src.hand) hands += 1;
        else controllers += 1;
      }
    }
    return { hands, controllers };
  }

  /** Enter VR: oturumu başlatır; oturum varsa sonlandırır. Kullanıcı jesti (click) içinde çağrılmalı. */
  async enter() {
    if (this.session) {
      await this.session.end();
      return;
    }
    if (!navigator.xr) {
      this.onMessage('error', 'Bu tarayıcı WebXR desteklemiyor. Quest 3 Browser (veya WebXR destekli bir tarayıcı) kullanın.');
      return;
    }

    let session;
    try {
      session = await navigator.xr.requestSession('immersive-vr', {
        optionalFeatures: ['hand-tracking', 'local-floor'],
      });
    } catch (err) {
      console.error('requestSession başarısız:', err);
      this.onMessage('error', `VR oturumu başlatılamadı: ${err && err.message ? err.message : err}`);
      return;
    }

    try {
      // Özellik durumu: enabledFeatures her tarayıcıda yok -> null = bilinmiyor.
      const enabled = session.enabledFeatures ? Array.from(session.enabledFeatures) : null;
      this.handTrackingEnabled = enabled ? enabled.includes('hand-tracking') : null;

      // Referans alanı: önce local-floor, yoksa local (yedek).
      let refType = 'local-floor';
      try {
        await session.requestReferenceSpace('local-floor');
      } catch (_) {
        refType = 'local';
        this.onMessage('warn', 'local-floor desteklenmiyor; "local" referans alanı yedeği kullanılıyor.');
      }
      this.renderer.xr.setReferenceSpaceType(refType);

      session.addEventListener('end', this._onSessionEnd);
      this._onInputSourcesChange = () => {};
      session.addEventListener('inputsourceschange', this._onInputSourcesChange);

      await this.renderer.xr.setSession(session);
      this.session = session;
      this.referenceSpaceType = refType;
      this.hud.setVisible(true);

      if (this.handTrackingEnabled === false) {
        this.onMessage('warn', 'Bu oturumda el takibi (hand-tracking) etkin değil. Quest ayarlarından el takibini açın.');
      }
      this.onStart({ referenceSpaceType: refType, handTrackingEnabled: this.handTrackingEnabled });
    } catch (err) {
      console.error('XR oturumu kurulamadı:', err);
      this.onMessage('error', `XR oturumu kurulamadı: ${err && err.message ? err.message : err}`);
      try {
        session.removeEventListener('end', this._onSessionEnd);
        await session.end();
      } catch (_) { /* oturum zaten kapanmış olabilir */ }
      this.session = null;
    }
  }

  _onSessionEnd(event) {
    const session = event && event.target ? event.target : this.session;
    if (session) {
      session.removeEventListener('end', this._onSessionEnd);
      session.removeEventListener('inputsourceschange', this._onInputSourcesChange);
    }
    this.session = null;
    this.referenceSpaceType = null;
    this.hud.setVisible(false);
    this.onEnd();
  }

  async dispose() {
    if (this.session) {
      try { await this.session.end(); } catch (_) { /* yoksay */ }
    }
    this.hud.dispose();
  }
}
