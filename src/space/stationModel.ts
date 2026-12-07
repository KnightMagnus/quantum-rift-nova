import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';

// Chunky exterior model for a station: hub, habitat ring, spokes, solar wings and a lit hangar mouth.
// The hangar mouth faces local -X. userData.mouth = local mouth point, userData.blinkers = lamps to flash.

let panelTex: THREE.CanvasTexture | null = null;
function panelTexture(): THREE.CanvasTexture {
  if (panelTex) return panelTex;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d')!;
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const seam = x % 8 === 0 || y % 8 === 0;
      const rivet = (x % 8 === 2 && y % 8 === 2) || (x % 8 === 5 && y % 8 === 5);
      const v = seam ? 92 : rivet ? 110 : 160 + ((x * 7 + y * 13) % 5) * 4;
      g.fillStyle = `rgb(${v},${v + 4},${v + 14})`;
      g.fillRect(x, y, 1, 1);
    }
  panelTex = new THREE.CanvasTexture(c);
  panelTex.magFilter = panelTex.minFilter = THREE.NearestFilter;
  panelTex.generateMipmaps = false;
  panelTex.wrapS = panelTex.wrapT = THREE.RepeatWrapping;
  panelTex.colorSpace = THREE.SRGBColorSpace;
  return panelTex;
}

const ACCENTS = [0xffb340, 0x5ae8ff, 0xff5a78, 0x7dff8a, 0xc04dff];

export function buildStationModel(seed: number, factionColor: string): THREE.Group {
  const r = new Rng(hash32('station-model', seed));
  const g = new THREE.Group();
  const tex = panelTexture();
  const hullMat = new THREE.MeshLambertMaterial({ map: tex, color: 0xd8d4cc });
  const darkMat = new THREE.MeshLambertMaterial({ map: tex, color: 0x6a6e78 });
  const accent = r.pick(ACCENTS);
  const accentMat = new THREE.MeshBasicMaterial({ color: accent });
  const factionMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(factionColor), emissive: new THREE.Color(factionColor).multiplyScalar(0.25) });
  const solarMat = new THREE.MeshLambertMaterial({ color: 0x2b3f88, emissive: 0x0a1030 });
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  const blinkers: THREE.Mesh[] = [];

  // hub: stacked slabs of varying size
  const hubW = r.int(26, 34);
  const tiers = r.int(2, 4);
  let y = -tiers * 4;
  for (let i = 0; i < tiers; i++) {
    const w = hubW - Math.abs(i - (tiers - 1) / 2) * 6;
    box(w, 8, w, i % 2 ? darkMat : hullMat, 0, y + 4, 0);
    box(w + 1, 1, w + 1, factionMat, 0, y + 8, 0);
    y += 8;
  }
  // mast
  box(2, 24, 2, darkMat, 0, y + 12, 0);
  const tip = box(3, 3, 3, accentMat, 0, y + 25, 0);
  blinkers.push(tip);

  // habitat ring of chunky pods with spokes
  const pods = r.int(6, 10);
  const ringR = hubW * r.range(1.5, 1.9);
  for (let i = 0; i < pods; i++) {
    const a = (i / pods) * Math.PI * 2 + 0.2;
    if (Math.abs(Math.cos(a) + 1) < 0.15) continue; // keep the hangar side clear
    const px = Math.cos(a) * ringR,
      pz = Math.sin(a) * ringR;
    const pod = box(12, 7, 12, i % 3 === 0 ? factionMat : hullMat, px, 0, pz);
    pod.rotation.y = -a;
    const spoke = box(ringR - hubW / 2, 2, 2, darkMat, (px * 0.5 + Math.cos(a) * hubW * 0.25) * 1, 0, (pz * 0.5 + Math.sin(a) * hubW * 0.25) * 1);
    spoke.rotation.y = -a;
    const lamp = box(1.5, 1.5, 1.5, accentMat, px, 4.5, pz);
    blinkers.push(lamp);
    // window strip
    const win = box(12.2, 1.2, 12.2, new THREE.MeshBasicMaterial({ color: 0xffe9a0 }), px, 1, pz);
    win.rotation.y = -a;
  }

  // solar wings above and below
  const sw = r.int(2, 3);
  for (let i = 0; i < sw; i++) {
    const side = i % 2 ? 1 : -1;
    box(2, 2, ringR * 1.1, darkMat, 0, side * (12 + i * 4), side * ringR * 0.6);
    box(18, 0.8, ringR * 0.8, solarMat, 0, side * (12 + i * 4), side * ringR * 0.75);
  }

  // hangar module on -X with a glowing mouth
  const hx = -hubW / 2 - 9;
  box(18, 16, 22, hullMat, hx, 0, 0);
  box(19, 2, 23, factionMat, hx, 9, 0);
  const mouthX = hx - 9.05;
  const mouth = new THREE.Mesh(new THREE.PlaneGeometry(16, 11), new THREE.MeshBasicMaterial({ color: 0x1a0c04 }));
  mouth.position.set(mouthX, -0.5, 0);
  mouth.rotation.y = -Math.PI / 2;
  g.add(mouth);
  // interior glow (amber strips seen through the opening)
  for (let k = 0; k < 4; k++) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(14, 0.8), new THREE.MeshBasicMaterial({ color: accent }));
    strip.position.set(mouthX + 0.02, -5 + k * 3, 0);
    strip.rotation.y = -Math.PI / 2;
    g.add(strip);
  }
  // frame + approach lights
  box(1, 13, 1, accentMat, mouthX - 0.5, -0.5, -8.5);
  box(1, 13, 1, accentMat, mouthX - 0.5, -0.5, 8.5);
  box(1, 1, 18, accentMat, mouthX - 0.5, 6.2, 0);
  box(1, 1, 18, accentMat, mouthX - 0.5, -7.2, 0);
  for (let k = 1; k <= 4; k++) {
    for (const s of [-1, 1]) {
      const l = box(1.2, 1.2, 1.2, accentMat, mouthX - k * 8, -7, s * 10);
      l.userData.seq = k;
      blinkers.push(l);
    }
  }
  g.userData.mouth = new THREE.Vector3(mouthX, -0.5, 0);
  g.userData.mouthNormal = new THREE.Vector3(-1, 0, 0);
  g.userData.blinkers = blinkers;
  g.userData.radius = ringR + 12;
  return g;
}

/** Animate approach lights and beacons. */
export function animateStation(g: THREE.Group, time: number) {
  const list = g.userData.blinkers as THREE.Mesh[];
  for (const l of list) {
    const seq = l.userData.seq as number | undefined;
    l.visible = seq ? Math.floor(time * 4) % 5 !== 5 - seq : Math.floor(time * 1.5) % 2 === 0;
  }
}
