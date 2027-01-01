import * as THREE from 'three';

// ---------------------------------------------------------------- GPU particle pool
export class Particles {
  constructor(scene, { max = 3000, additive = false, color = 0x8a7f72 } = {}) {
    this.max = max; this.n = 0;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.age = new Float32Array(max);
    this.size = new Float32Array(max); this.grow = new Float32Array(max); this.alpha = new Float32Array(max);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('size', this.aSize); g.setAttribute('alpha', this.aAlpha);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uColor: { value: new THREE.Color(color) }, uScale: { value: 600 } },
      vertexShader: `attribute float size; attribute float alpha; varying float vA; uniform float uScale;
        void main(){ vA=alpha; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=size*uScale/-mv.z; }`,
      fragmentShader: `varying float vA; uniform vec3 uColor;
        void main(){ vec2 c=gl_PointCoord-0.5; float d=length(c); float a=smoothstep(0.5,0.05,d)*vA;
          ${additive ? 'gl_FragColor=vec4(uColor*a,a);' : 'gl_FragColor=vec4(uColor*(0.75+0.25*(0.5-c.y)),a);'} }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 8;
    scene.add(this.points);
  }
  emit(p, v, { life = 2, size = 0.6, grow = 1.2, alpha = 0.5, drag = 1.5, grav = 0 } = {}) {
    let i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max);
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3);
    this.life[i] = life; this.age[i] = 0; this.size[i] = size; this.grow[i] = grow; this.alpha[i] = alpha; this.drag[i] = drag; this.grav[i] = grav;
  }
  update(dt) {
    const S = this.aSize.array, A = this.aAlpha.array;
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {         // swap-remove
        const j = --this.n;
        if (i !== j) {
          for (const arr of [this.life, this.age, this.size, this.grow, this.alpha, this.drag, this.grav]) arr[i] = arr[j];
          this.pos.copyWithin(i * 3, j * 3, j * 3 + 3); this.vel.copyWithin(i * 3, j * 3, j * 3 + 3);
          i--;
        }
        continue;
      }
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt; this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02) { this.pos[i * 3 + 1] = 0.02; this.vel[i * 3 + 1] *= -0.2; }
      const t = this.age[i] / this.life[i];
      S[i] = this.size[i] * (1 + this.grow[i] * t);
      A[i] = this.alpha[i] * Math.min(1, t * 8) * (1 - t) * (1 - t);
    }
    this.aPos.needsUpdate = true; this.aSize.needsUpdate = true; this.aAlpha.needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.n);
  }
}

// ---------------------------------------------------------------- shatter a statue into tumbling chunks
// Fragments are cut once per source geometry (in local space) during idle time after loading, and
// every fragment of a material shares one opaque, pre-compiled debris material, so a capture costs
// only a handful of Mesh allocations — no geometry work and no shader compiles mid-animation.
const fragCache = new WeakMap();      // geometry -> [{ g, c: Vector3 (local), r, mi }]
const debrisMats = new WeakMap();     // source material -> debris material

function cutGeometry(geo) {
  const cached = fragCache.get(geo);
  if (cached) return cached;
  const P = geo.attributes.position.array, N = geo.attributes.normal ? geo.attributes.normal.array : null;
  const U = geo.attributes.uv ? geo.attributes.uv.array : null;
  const I = geo.index ? geo.index.array : null;
  const triCount = (I ? I.length : P.length / 3) / 3;
  const K = triCount > 20000 ? 30 : triCount > 2000 ? 9 : 3;
  // per-triangle material index (geometry groups)
  const tmi = new Uint8Array(triCount);
  for (let gi = 0; gi < geo.groups.length; gi++) {
    const gr = geo.groups[gi];
    for (let t = gr.start / 3; t < Math.min(triCount, (gr.start + gr.count) / 3); t++) tmi[t] = gr.materialIndex || 0;
  }
  const cen = new Float32Array(triCount * 3);
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let t = 0; t < triCount; t++) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 3; k++) { const v = (I ? I[t * 3 + k] : t * 3 + k) * 3; x += P[v]; y += P[v + 1]; z += P[v + 2]; }
    x /= 3; y /= 3; z /= 3; cen[t * 3] = x; cen[t * 3 + 1] = y; cen[t * 3 + 2] = z;
    if (x < mn[0]) mn[0] = x; if (y < mn[1]) mn[1] = y; if (z < mn[2]) mn[2] = z;
    if (x > mx[0]) mx[0] = x; if (y > mx[1]) mx[1] = y; if (z > mx[2]) mx[2] = z;
  }
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const sx = new Float32Array(K), sy = new Float32Array(K), sz = new Float32Array(K);
  for (let k = 0; k < K; k++) { sx[k] = mn[0] + rnd() * (mx[0] - mn[0]); sy[k] = mn[1] + rnd() * (mx[1] - mn[1]); sz[k] = mn[2] + rnd() * (mx[2] - mn[2]); }
  const owner = new Uint16Array(triCount);
  const counts = new Uint32Array(K * 4);                 // cell x material slot (max 4 slots)
  for (let t = 0; t < triCount; t++) {
    const x = cen[t * 3], y = cen[t * 3 + 1], z = cen[t * 3 + 2];
    let best = 0, bd = 1e18;
    for (let k = 0; k < K; k++) {
      const dx = x - sx[k], dy = (y - sy[k]) * 0.8, dz = z - sz[k];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = k; }
    }
    owner[t] = best; counts[best * 4 + Math.min(3, tmi[t])]++;
  }
  const frags = [];
  const bufs = new Map();
  for (let k = 0; k < K; k++) for (let m = 0; m < 4; m++) {
    const n = counts[k * 4 + m]; if (!n) continue;
    bufs.set(k * 4 + m, { pos: new Float32Array(n * 9), nor: new Float32Array(n * 9), uv: U ? new Float32Array(n * 6) : null, o: 0, mi: m });
  }
  for (let t = 0; t < triCount; t++) {
    const b = bufs.get(owner[t] * 4 + Math.min(3, tmi[t]));
    for (let k = 0; k < 3; k++) {
      const v = I ? I[t * 3 + k] : t * 3 + k; const o = b.o;
      b.pos[o * 3] = P[v * 3]; b.pos[o * 3 + 1] = P[v * 3 + 1]; b.pos[o * 3 + 2] = P[v * 3 + 2];
      if (N) { b.nor[o * 3] = N[v * 3]; b.nor[o * 3 + 1] = N[v * 3 + 1]; b.nor[o * 3 + 2] = N[v * 3 + 2]; }
      if (U) { b.uv[o * 2] = U[v * 2]; b.uv[o * 2 + 1] = U[v * 2 + 1]; }
      b.o++;
    }
  }
  for (const b of bufs.values()) {
    const n = b.o; let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += b.pos[i * 3]; cy += b.pos[i * 3 + 1]; cz += b.pos[i * 3 + 2]; }
    cx /= n; cy /= n; cz /= n; let r = 0;
    for (let i = 0; i < n; i++) {
      b.pos[i * 3] -= cx; b.pos[i * 3 + 1] -= cy; b.pos[i * 3 + 2] -= cz;
      r = Math.max(r, b.pos[i * 3] ** 2 + b.pos[i * 3 + 1] ** 2 + b.pos[i * 3 + 2] ** 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(b.nor, 3));
    if (b.uv) g.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.sqrt(r));
    frags.push({ g, c: new THREE.Vector3(cx, cy, cz), r: Math.sqrt(r), mi: b.mi });
  }
  fragCache.set(geo, frags);
  return frags;
}

function debrisMaterial(src) {
  let m = debrisMats.get(src);
  if (!m) { m = src.clone(); m.side = THREE.DoubleSide; debrisMats.set(src, m); }
  return m;
}

export class Debris {
  constructor(scene, dust) { this.scene = scene; this.dust = dust; this.chunks = []; }

  // cut every piece geometry during idle time and compile the debris materials up front
  async prepare(roots, renderer, camera) {
    const meshes = [];
    for (const r of roots) r.traverse(o => { if (o.isMesh && !o.userData.collider) meshes.push(o); });
    const warm = new THREE.Group();
    for (const m of meshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const d = debrisMaterial(mat);
        if (!d.userData.warm) { d.userData.warm = true; const w = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), d); w.castShadow = true; w.position.y = -50; warm.add(w); }
      }
    }
    this.scene.add(warm);
    if (renderer.compileAsync) await renderer.compileAsync(this.scene, camera); else renderer.compile(this.scene, camera);
    this.scene.remove(warm);
    const seen = new Set();
    for (const m of meshes) {
      if (seen.has(m.geometry)) continue; seen.add(m.geometry);
      await new Promise(r => (window.requestIdleCallback || setTimeout)(r, { timeout: 200 }));
      cutGeometry(m.geometry);
    }
  }

  shatter(group, impactDir, strength = 1) {
    group.updateMatrixWorld(true);
    const center = new THREE.Vector3().setFromMatrixPosition(group.matrixWorld);
    const h = group.userData.height || 4;
    const meshes = [];
    group.traverse(o => { if (o.isMesh && !o.userData.collider && o.visible) meshes.push(o); });
    const wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3();
    for (const m of meshes) {
      const frags = cutGeometry(m.geometry);
      m.matrixWorld.decompose(wp, wq, ws);
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const sc = Math.max(ws.x, ws.y, ws.z);
      for (const f of frags) {
        const mesh = new THREE.Mesh(f.g, debrisMaterial(mats[Math.min(f.mi, mats.length - 1)]));
        mesh.position.copy(f.c).applyMatrix4(m.matrixWorld);
        mesh.quaternion.copy(wq); mesh.scale.copy(ws);
        mesh.castShadow = true; mesh.receiveShadow = true;
        this.scene.add(mesh);
        const c = mesh.position;
        const out = new THREE.Vector3(c.x - center.x, 0, c.z - center.z);
        if (out.lengthSq() < 1e-4) out.set(Math.random() - 0.5, 0, Math.random() - 0.5);
        out.normalize();
        const hFrac = (c.y - center.y) / h;
        const vel = out.multiplyScalar((1.5 + Math.random() * 3.5) * strength)
          .addScaledVector(impactDir, (2 + Math.random() * 4) * strength * (0.4 + hFrac))
          .add(new THREE.Vector3(0, (1 + Math.random() * 4.5) * strength * (0.3 + hFrac), 0));
        const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(7 * strength);
        this.chunks.push({ mesh, vel, spin, r: Math.max(0.06, f.r * sc * 0.45), age: 0 });
      }
    }
    group.visible = false;
    // dust cloud + grit
    for (let i = 0; i < 140; i++) {
      const a = Math.random() * Math.PI * 2, rr = Math.random() * 1.2;
      const p = new THREE.Vector3(center.x + Math.cos(a) * rr, Math.random() * h * 0.9, center.z + Math.sin(a) * rr);
      const v = new THREE.Vector3(Math.cos(a) * (1 + Math.random() * 4), Math.random() * 2.5, Math.sin(a) * (1 + Math.random() * 4)).addScaledVector(impactDir, 2);
      this.dust.emit(p, v, { life: 2.5 + Math.random() * 2.5, size: 0.9 + Math.random() * 1.4, grow: 2.2, alpha: 0.35, drag: 1.6, grav: -0.15 });
    }
    return center;
  }

  update(dt) {
    const G = 15;
    const e = new THREE.Euler(), q = new THREE.Quaternion();
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i]; const m = c.mesh;
      c.age += dt;
      if (c.age < 3.2) {
        c.vel.y -= G * dt;
        m.position.addScaledVector(c.vel, dt);
        q.setFromEuler(e.set(c.spin.x * dt, c.spin.y * dt, c.spin.z * dt)); m.quaternion.premultiply(q);
        if (m.position.y < c.r) {
          m.position.y = c.r;
          if (c.vel.y < -1.5 && Math.random() < 0.6) this.dust.emit(m.position, new THREE.Vector3(c.vel.x * 0.2, 0.5, c.vel.z * 0.2), { life: 1.6, size: 0.5, grow: 2, alpha: 0.25, drag: 2 });
          c.vel.y = -c.vel.y * 0.28; c.vel.x *= 0.55; c.vel.z *= 0.55; c.spin.multiplyScalar(0.5);
        }
      } else {
        // settle, then sink below the flagstones (the board slab hides them) — no transparency needed
        m.position.y -= dt * (0.15 + (c.age - 3.2) * 0.35);
        if (m.position.y < -c.r * 2.5 - 0.4) { this.scene.remove(m); this.chunks.splice(i, 1); }
      }
    }
  }
}

// ---------------------------------------------------------------- camera shake
export class Shake {
  constructor() { this.a = 0; this.offset = new THREE.Vector3(); this.rot = 0; }
  add(x) { this.a = Math.min(1.2, this.a + x); }
  update(dt, t) {
    this.a *= Math.exp(-dt * 3.2);
    const a = this.a * this.a;
    this.offset.set(Math.sin(t * 37) * 0.12, Math.sin(t * 43 + 1) * 0.1, Math.sin(t * 29 + 2) * 0.06).multiplyScalar(a);
    this.rot = Math.sin(t * 31) * 0.012 * a;
  }
}
