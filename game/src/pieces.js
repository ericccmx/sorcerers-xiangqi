import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { glyphTextures } from './board.js';
import { MODEL_DIR } from './quality.js';

export const CELL = 2.6;
export const PED_H = 0.78, PED_R = 0.9;

// total heights in metres (pedestal + figure); camera eye is ~1.75 m
export const TYPE = {
  king:     { h: 4.5, glyph: { r: '帥', b: '將' } },
  advisor:  { h: 4.1, glyph: { r: '仕', b: '士' } },
  elephant: { h: 4.1, glyph: { r: '相', b: '象' } },
  horse:    { h: 4.1, glyph: { r: '傌', b: '馬' } },
  chariot:  { h: 4.1, glyph: { r: '俥', b: '車' } },
  cannon:   { h: 4.1, glyph: { r: '炮', b: '砲' } },
  pawn:     { h: 3.9, glyph: { r: '兵', b: '卒' } },
};
const NO_PEDESTAL = new Set();
// widest the figure may be (m) before it is scaled down to keep off the neighbouring squares (cell = 2.6 m);
// long or wide models get a little more so every piece still reaches roughly the same height
const MAX_FOOT = { r_chariot: 3.9, r_horse: 3.4, b_horse: 3.0, b_chariot: 2.9, b_elephant: 2.95, b_king: 3.0, b_pawn: 2.7 };
const MAX_PLINTH = { r_chariot: 1.95 };   // how far the pedestal may stretch under a long figure

export function boardToWorld(x, y, out = new THREE.Vector3()) {
  return out.set((x - 4) * CELL, 0, (4.5 - y) * CELL);
}

export class PieceFactory {
  constructor(manager) {
    const draco = new DRACOLoader().setDecoderPath('/draco/');
    this.loader = new GLTFLoader(manager).setDRACOLoader(draco);
    this.models = {};
  }

  async loadAll(onEach) {
    const ids = ['ped_r', 'ped_b'];
    for (const s of ['r', 'b']) for (const t of Object.keys(TYPE)) ids.push(`${s}_${t}`);
    const missing = [];
    await Promise.all(ids.map(async id => {
      let root;
      try { root = (await this.loader.loadAsync(`${MODEL_DIR}${id}.glb`)).scene; }
      catch (e) { missing.push(id); onEach && onEach(id); return; }
      root.traverse(o => {
        if (o.isMesh) {
          o.castShadow = true; o.receiveShadow = true;
          const m = o.material;
          m.envMapIntensity = 1.0;
          if (m.map) m.map.anisotropy = 8;
        }
      });
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      this.models[id] = { root, box, size: box.getSize(new THREE.Vector3()) };
      onEach && onEach(id);
    }));
    // placeholders so the game still runs if an asset is absent
    for (const id of missing) {
      console.warn('missing model', id);
      let root;
      if (id.startsWith('ped_')) {
        const pts = [[0, 0], [0.5, 0], [0.5, 0.06], [0.44, 0.1], [0.42, 0.3], [0.46, 0.34], [0, 0.34]].map(([x, y]) => new THREE.Vector2(x, y - 0.34));
        root = new THREE.Mesh(new THREE.LatheGeometry(pts, 48), new THREE.MeshStandardMaterial({ color: id === 'ped_r' ? 0x3a1414 : 0x15161a, metalness: 0.6, roughness: 0.4 }));
      } else {
        const alt = this.models[id[0] === 'r' ? 'r_pawn' : 'b_advisor'] || Object.values(this.models).find(m => m.root.type !== 'Mesh');
        root = alt ? alt.root.clone(true) : new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.2), new THREE.MeshStandardMaterial({ color: 0x777777 }));
      }
      root.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      this.models[id] = { root, box, size: box.getSize(new THREE.Vector3()) };
    }
  }

  build(side, type) {
    const id = `${side}_${type}`;
    const T = TYPE[type];
    const M = this.models[id];
    const group = new THREE.Group();
    group.name = id;
    const body = new THREE.Group();             // everything that moves/tilts
    group.add(body);
    const hasPed = !NO_PEDESTAL.has(id);
    const fig = M.root.clone(true);
    let s = (T.h - (hasPed ? PED_H : 0)) / M.size.y;
    const foot = MAX_FOOT[id] || 2.7;
    s = Math.min(s, foot / Math.max(M.size.x, M.size.z));
    fig.scale.setScalar(s);
    // centre footprint on the origin, feet at pedestal top
    const c = M.box.getCenter(new THREE.Vector3());
    fig.position.set(-c.x * s, (hasPed ? PED_H : 0) - M.box.min.y * s, -c.z * s);
    if (!hasPed) fig.position.set(-c.x * s, -M.box.min.y * s, -c.z * s);
    body.add(fig);

    if (hasPed) {
      const P = this.models['ped_' + side];
      const ped = P.root.clone(true);
      const sx = (2 * PED_R) / Math.max(P.size.x, P.size.z);
      const sy = PED_H / P.size.y;
      // elongate the plinth for long-bodied figures
      const depth = M.size.z * s, width = M.size.x * s;
      const sz = sx * THREE.MathUtils.clamp(depth / (2 * PED_R) * 0.82, 1, MAX_PLINTH[id] || 1.45);
      const sxx = sx * THREE.MathUtils.clamp(width / (2 * PED_R) * 0.82, 1, 1.25);
      ped.scale.set(sxx, sy, sz);
      const pc = P.box.getCenter(new THREE.Vector3());
      ped.position.set(-pc.x * sxx, PED_H - P.box.max.y * sy, -pc.z * sz);
      body.add(ped);
      // character medallions: front (toward the opponent) and back (toward own side)
      const gt = glyphTextures(T.glyph[side], side);
      const mat = new THREE.MeshStandardMaterial({ map: gt.map, normalMap: gt.normalMap, roughnessMap: gt.rm, metalnessMap: gt.rm, metalness: 1, roughness: 1 });
      const rim = new THREE.MeshStandardMaterial({ color: side === 'r' ? 0xa9803a : 0x7a808c, metalness: 1, roughness: 0.35 });
      const disc = new THREE.CylinderGeometry(0.3, 0.3, 0.06, 40);
      const face = new THREE.CircleGeometry(0.29, 40);   // planar UVs -> upright glyph
      for (const dir of [1, -1]) {
        const zr = PED_R * Math.max(1, sz / sx) * 0.97;
        const m = new THREE.Mesh(disc, rim);
        m.rotation.set(Math.PI / 2, 0, 0);
        m.position.set(0, PED_H * 0.5, dir * zr);
        body.add(m);
        const f = new THREE.Mesh(face, mat);
        f.position.set(0, PED_H * 0.5, dir * (zr + 0.032));
        if (dir < 0) f.rotation.y = Math.PI;
        body.add(f);
      }
    }
    // invisible picking collider
    const col = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, T.h, 12), new THREE.MeshBasicMaterial({ visible: false }));
    col.position.y = T.h / 2;
    col.userData.collider = true;
    group.add(col);
    group.userData = { side, type, body, collider: col, height: T.h };
    // red faces -Z (toward black), black faces +Z (toward the camera / red)
    group.userData.baseYaw = side === 'r' ? Math.PI : 0;
    group.rotation.y = group.userData.baseYaw;
    return group;
  }
}
