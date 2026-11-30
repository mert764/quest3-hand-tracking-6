// hand-tracking.js — Quest 3 native WebXR Hand Tracking.
// three.js'in renderer.xr.getHand() nesnelerinden eklem verisini okur, ortak jest motoruna
// uygun biçime çevirir ve elleri küçük bir InstancedMesh (25 küre / el) ile gösterir.

import * as THREE from 'three';
import { fromWebXRJoints } from './gestures.js';

export const XR_HAND_JOINTS = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];

// Parmak ucu -> eklem indeksi (pinch geri bildirimi için renklendirilir)
const TIP_INDEX = {
  thumb: XR_HAND_JOINTS.indexOf('thumb-tip'),
  index: XR_HAND_JOINTS.indexOf('index-finger-tip'),
  middle: XR_HAND_JOINTS.indexOf('middle-finger-tip'),
  ring: XR_HAND_JOINTS.indexOf('ring-finger-tip'),
  pinky: XR_HAND_JOINTS.indexOf('pinky-finger-tip'),
};

const COLOR_BASE = new THREE.Color(0xcfd8ff);
const COLOR_ACTIVE = new THREE.Color(0x38e07b);
const COLOR_BLOCK = new THREE.Color(0xffb347);

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

class HandVisual {
  constructor() {
    this.geometry = new THREE.IcosahedronGeometry(1, 0);
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, XR_HAND_JOINTS.length);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < XR_HAND_JOINTS.length; i++) {
      this.mesh.setMatrixAt(i, _zero);
      this.mesh.setColorAt(i, COLOR_BASE);
    }
    this.colorKey = '';
  }

  update(joints, pinched) {
    for (let i = 0; i < XR_HAND_JOINTS.length; i++) {
      const joint = joints[XR_HAND_JOINTS[i]];
      if (joint && joint.visible) {
        const r = joint.jointRadius || joint.radius || 0.008; // r160: jointRadius, eski sürümler: radius
        _m.compose(joint.position, _q.identity(), _s.set(r, r, r));
        this.mesh.setMatrixAt(i, _m);
      } else {
        this.mesh.setMatrixAt(i, _zero);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;

    // Renkler yalnızca durum değişince güncellenir.
    const key = pinched ? `${+pinched.index}${+pinched.middle}${+pinched.ring}${+pinched.pinky}` : '0000';
    if (key !== this.colorKey) {
      this.colorKey = key;
      for (let i = 0; i < XR_HAND_JOINTS.length; i++) this.mesh.setColorAt(i, COLOR_BASE);
      if (pinched) {
        let any = false;
        for (const f of ['index', 'ring', 'pinky']) {
          if (pinched[f]) {
            this.mesh.setColorAt(TIP_INDEX[f], COLOR_ACTIVE);
            any = true;
          }
        }
        if (pinched.middle) this.mesh.setColorAt(TIP_INDEX.middle, COLOR_BLOCK);
        if (any || pinched.middle) this.mesh.setColorAt(TIP_INDEX.thumb, pinched.middle && !any ? COLOR_BLOCK : COLOR_ACTIVE);
      }
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}

export class XRHandTracker {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Object3D} parent  eller bu gruba eklenir (rig) -> rig ölçeği ellere de uygulanır
   */
  constructor(renderer, parent) {
    this.renderer = renderer;
    this.parent = parent;
    this.hands = [0, 1].map((i) => this._create(i));
  }

  _create(index) {
    const group = this.renderer.xr.getHand(index);
    const visual = new HandVisual();
    group.add(visual.mesh);
    const entry = { index, group, visual, handedness: null, connected: false, listeners: {} };

    entry.listeners.connected = (e) => {
      entry.connected = !!(e.data && e.data.hand);
      entry.handedness = e.data && e.data.handedness ? e.data.handedness : null;
    };
    entry.listeners.disconnected = () => {
      entry.connected = false;
      entry.handedness = null;
      visual.mesh.visible = false;
    };
    group.addEventListener('connected', entry.listeners.connected);
    group.addEventListener('disconnected', entry.listeners.disconnected);

    this.parent.add(group);
    return entry;
  }

  _keyFor(entry) {
    if (entry.handedness === 'left' || entry.handedness === 'right') return entry.handedness;
    return entry.index === 0 ? 'left' : 'right'; // handedness bilinmiyorsa indekse göre
  }

  /** Bağlı (hand) giriş kaynağı sayısı. */
  get connectedCount() {
    return this.hands.filter((h) => h.connected).length;
  }

  /** Jest motoru girdisi: { left, right } (takip edilmeyen el null). */
  sample() {
    const out = { left: null, right: null };
    for (const h of this.hands) {
      if (!h.connected) continue;
      const joints = fromWebXRJoints(h.group.joints);
      if (!joints) continue;
      const key = this._keyFor(h);
      if (!out[key]) out[key] = joints;
    }
    return out;
  }

  /** Elleri çizer ve aktif pinch parmak uçlarını renklendirir. */
  updateVisuals(result) {
    for (const h of this.hands) {
      const key = this._keyFor(h);
      const tracked = h.connected && result.tracked[key];
      h.visual.mesh.visible = !!tracked;
      if (tracked) h.visual.update(h.group.joints, result.pinched[key]);
    }
  }

  dispose() {
    for (const h of this.hands) {
      h.group.removeEventListener('connected', h.listeners.connected);
      h.group.removeEventListener('disconnected', h.listeners.disconnected);
      h.group.remove(h.visual.mesh);
      h.visual.dispose();
      if (h.group.parent) h.group.parent.remove(h.group);
    }
    this.hands = [];
  }
}
