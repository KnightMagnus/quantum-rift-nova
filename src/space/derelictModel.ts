import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import { panelTexture } from './stationModel';

/** A dead freighter hull: broken into drifting sections, scorched plating, a few red lights still blinking. */
export function buildDerelictModel(seed: number): { group: THREE.Group; lights: THREE.Mesh[] } {
  const r = new Rng(hash32('derelict-model', seed));
  const g = new THREE.Group();
  const tex = panelTexture();
  const hull = new THREE.MeshLambertMaterial({ map: tex, color: 0x77706a });
  const dark = new THREE.MeshLambertMaterial({ map: tex, color: 0x3a3634 });
  const burn = new THREE.MeshLambertMaterial({ color: 0x1a1412 });
  const red = new THREE.MeshBasicMaterial({ color: 0xff3020 });
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = g) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const lights: THREE.Mesh[] = [];
  // three hull sections, the aft one torn away and tumbling slightly off-line
  const sections = [
    { z: -50, len: 50, rot: 0 },
    { z: 5, len: 55, rot: 0.04 },
    { z: 72, len: 40, rot: r.range(0.15, 0.3) },
  ];
  for (const [i, s] of sections.entries()) {
    const sec = new THREE.Group();
    sec.position.set(i === 2 ? r.range(-8, 8) : 0, i === 2 ? r.range(-6, 6) : 0, s.z + (i === 2 ? 10 : 0));
    sec.rotation.set(s.rot * r.range(-1, 1), s.rot, s.rot * 0.5);
    g.add(sec);
    box(26, 18, s.len, hull, 0, 0, 0, sec);
    box(27, 2, s.len * 0.9, dark, 0, 10, 0, sec);
    // scorch patches and holes
    for (let k = 0; k < 6; k++) box(r.range(4, 10), r.range(3, 8), r.range(4, 12), burn, r.chance(0.5) ? 13.2 : -13.2, r.range(-6, 6), r.range(-s.len / 2 + 4, s.len / 2 - 4), sec);
    // cargo pods along the spine, some missing
    for (let k = 0; k < 3; k++) if (r.chance(0.6)) box(9, 7, s.len / 3.5, r.chance(0.5) ? dark : hull, r.chance(0.5) ? 7 : -7, 13, -s.len / 3 + k * (s.len / 3), sec);
    const l = box(1.2, 1.2, 1.2, red, 13.8, 6, r.range(-s.len / 3, s.len / 3), sec);
    lights.push(l);
  }
  // prow
  box(18, 12, 18, dark, 0, -1, -84);
  // a bent mast
  const mast = box(2, 26, 2, dark, 4, 22, -30);
  mast.rotation.z = 0.5;
  // airlock light on the prow's flank (matches the boarding side)
  const al = box(2, 2, 2, new THREE.MeshBasicMaterial({ color: 0xffb040 }), -13.5, 0, -40);
  lights.push(al);
  return { group: g, lights };
}
