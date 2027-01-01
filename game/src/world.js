import * as THREE from 'three';
import { makeBoardTextures } from './board.js';
import { CELL } from './pieces.js';
import { FireSim, makeFlame, flicker } from './fire.js';
import { Particles } from './fx.js';
import { LOW, MODEL_DIR } from './quality.js';

// hall dimensions (must match blender/scripts/hall.py; three.js: x = x, y = z_blender, z = -y_blender)
const HALL = { W: 31, D: 36, FY: -0.6, SPR: 28, BAY: 9 };
const MOON_DIR = new THREE.Vector3(-1, -0.7, 0.14).normalize();   // cold light falling through the +x windows

// ---------------------------------------------------------------- baked torch light (from hall.py) as flickering emission
const fireBake = { value: 1.0 };
function bakeFire(m) {
  m.onBeforeCompile = sh => {
    sh.uniforms.uFireBake = fireBake;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 color_1; varying vec3 vBake;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBake = color_1;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFireBake; varying vec3 vBake;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vBake * 10.0 * uFireBake;');
  };
  m.customProgramCacheKey = () => 'firebake';
  m.needsUpdate = true;
}

// ---------------------------------------------------------------- portal fire bowl: tall stone pedestal
function makeFireBowl(pos, sim, flip) {
  const g = new THREE.Group(); g.position.copy(pos);
  const stone = new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.95 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x17130f, metalness: 0.85, roughness: 0.5 });
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.05, 4.6, 8), stone); col.position.y = 2.3; g.add(col);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 0.9, 0.5, 8), stone); cap.position.y = 4.85; g.add(cap);
  const bowl = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.9, 0.05], [1.45, 0.45], [1.6, 0.85], [1.45, 0.9], [0.2, 0.55]].map(([x, y]) => new THREE.Vector2(x, y)), 32), iron);
  bowl.position.y = 5.1; g.add(bowl);
  const flame = makeFlame(sim, { width: 3.6, height: 6.8, intensity: 1.25, flip }); flame.position.y = 5.7; g.add(flame);
  return g;
}

// ---------------------------------------------------------------- brazier: stone plinth + bronze ding
function makeBrazier(pos, sim, flip) {
  const g = new THREE.Group();
  g.position.copy(pos);
  const stone = new THREE.MeshStandardMaterial({ color: 0x2a2826, roughness: 0.92, metalness: 0 });
  const bronze = new THREE.MeshStandardMaterial({ color: 0x5a3c1c, metalness: 1, roughness: 0.42 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x15120f, metalness: 0.85, roughness: 0.5 });
  const oct = (r0, r1, h, y) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, 8), stone); m.position.y = y + h / 2; m.castShadow = m.receiveShadow = true; g.add(m); return m; };
  oct(1.55, 1.45, 0.35, 0); oct(1.3, 1.2, 1.2, 0.35); oct(1.45, 1.5, 0.25, 1.55);
  // bowl
  const prof = [[0.0, 0], [0.7, 0.02], [1.05, 0.2], [1.5, 0.55], [1.78, 0.98], [1.92, 1.05], [1.96, 1.18], [1.84, 1.2], [1.7, 1.08], [0.3, 0.7]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const bowl = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), bronze);
  bowl.position.y = 1.8; bowl.castShadow = true; g.add(bowl);
  for (let i = 0; i < 4; i++) {                       // ring handles like a ding
    const a = i / 4 * Math.PI * 2 + Math.PI / 4;
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.06, 8, 20), iron);
    h.position.set(Math.cos(a) * 1.9, 2.55, Math.sin(a) * 1.9); h.rotation.y = -a; g.add(h);
  }
  // glowing coal bed
  const coalMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } }, fog: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
      void main(){ vec2 p=(vUv-0.5)*14.0; float cell = noise(p) * 0.6 + noise(p*2.3 + uTime*0.4) * 0.4;
        float glow = smoothstep(0.5, 0.9, cell) * (0.7 + 0.3*sin(uTime*3.0 + cell*20.0));   // mostly dark ash with live embers, no blown-out disc from above
        vec3 c = mix(vec3(0.03,0.008,0.0), vec3(1.5,0.42,0.08), glow);
        gl_FragColor = vec4(c,1.0); }`,
  });
  const coals = new THREE.Mesh(new THREE.CircleGeometry(1.72, 32), coalMat);
  coals.rotation.x = -Math.PI / 2; coals.position.y = 2.72; g.add(coals);
  const flame = makeFlame(sim, { width: 4.4, height: 8.0, intensity: 1.25, flip });
  flame.position.y = 2.55; g.add(flame);
  const light = new THREE.PointLight(0xff7a2e, 190, 46, 1.6);
  light.position.y = 4.6; g.add(light);
  g.userData = { light, coalMat, ph: Math.random() * 100, emit: new THREE.Vector3(pos.x, 3.2, pos.z) };
  return g;
}

// ---------------------------------------------------------------- wall torch: iron sconce
function makeTorch(pos, inward, sim, slot, flip) {
  const g = new THREE.Group();
  g.position.copy(pos);
  g.rotation.y = Math.atan2(inward.x, inward.z);
  const iron = new THREE.MeshStandardMaterial({ color: 0x18140f, metalness: 0.85, roughness: 0.55 });
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.1), iron); arm.position.set(0, -0.35, -0.45); arm.rotation.x = 0.5; g.add(arm);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.18, 0.55, 12, 1, true), iron); cup.material.side = THREE.DoubleSide; g.add(cup);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.05, 6, 16), iron); ring.rotation.x = Math.PI / 2; ring.position.y = 0.27; g.add(ring);
  const flame = makeFlame(sim, { width: 1.5, height: 2.8, intensity: 1.5, flip, rect: [slot / 3, 0, 1 / 3, 1] });
  flame.position.y = 0.12; g.add(flame);
  return g;
}

// ---------------------------------------------------------------- volumetric moon shafts (ray-marched boxes)
const shaftMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide, fog: false,
  uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x6f86b8) }, uStrength: { value: 0.035 } },
  vertexShader: /* glsl */`
    varying vec3 vLocal; varying vec3 vCam; varying float vWorldLen;
    void main(){
      vLocal = position;
      vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorldLen = length(w.xyz - cameraPosition);
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */`
    uniform float uTime, uStrength; uniform vec3 uColor;
    varying vec3 vLocal; varying vec3 vCam; varying float vWorldLen;
    float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
    float noise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
      return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
    float dens(vec3 p){
      // lancet window cross-section: rect below, pointed arch above (local x,y in [-0.5,0.5])
      float ax = abs(p.x) * 2.0;
      float top = p.y < 0.25 ? 1.0 : smoothstep(0.0, 0.08, 1.0 - ax - (p.y - 0.25) / 0.25 * ax * 1.6 - (p.y-0.25)*2.4);
      float side = smoothstep(1.0, 0.75, ax) * smoothstep(-0.5, -0.4, p.y) * top;
      float bar = 1.0 - 0.75 * smoothstep(0.07, 0.03, abs(p.x));          // mullion shadow
      float along = pow(1.0 - p.z, 1.6) * smoothstep(0.0, 0.05, p.z);
      float n = noise(p * vec3(3.0, 3.0, 9.0) + vec3(0.0, uTime * 0.05, -uTime * 0.12));
      return side * bar * along * (0.45 + 0.75 * n);
    }
    void main(){
      vec3 ro = vCam, rd = vLocal - vCam;                // param t in [0,1] from camera to this back face
      vec3 inv = 1.0 / rd;
      vec3 t0 = (vec3(-0.5, -0.5, 0.0) - ro) * inv, t1 = (vec3(0.5, 0.5, 1.0) - ro) * inv;
      vec3 tmin = min(t0, t1);
      float tEnter = max(max(max(tmin.x, tmin.y), tmin.z), 0.0);
      float acc = 0.0;
      for (int i = 0; i < 8; i++) {
        float t = mix(tEnter, 1.0, (float(i) + 0.5) / 8.0);
        acc += dens(ro + rd * t);
      }
      float len = (1.0 - tEnter) * vWorldLen;
      float a = acc / 8.0 * len * uStrength;
      gl_FragColor = vec4(uColor * a, a);
    }`,
});

function makeShaft(winCentre, w, h) {
  // box local: x across (window width), y up (window height), z along the light ray (0 at window, 1 at floor)
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  const m = new THREE.Mesh(geo, shaftMat);
  const len = (winCentre.y - HALL.FY + h * 0.5) / -MOON_DIR.y * 1.05;
  m.position.copy(winCentre);
  const zAxis = MOON_DIR.clone();
  // window plane is x = W: width along world z, height along world y; build a basis with those as columns
  const xa = new THREE.Vector3(0, 0, 1), ya = new THREE.Vector3(0, 1, 0);
  const mat = new THREE.Matrix4().makeBasis(xa.multiplyScalar(w), ya.multiplyScalar(h), zAxis.multiplyScalar(len));
  mat.setPosition(winCentre);
  m.matrixAutoUpdate = false; m.matrix.copy(mat);
  m.frustumCulled = false; m.renderOrder = 15;
  return m;
}

// projected window pattern for the moon spot light
function windowCookie(light, windows) {
  const S = LOW ? 512 : 1024;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  light.updateMatrixWorld(true); light.target.updateMatrixWorld(true);
  light.shadow.updateMatrices(light);
  const cam = light.shadow.camera;
  const toUV = p => { const v = p.clone().project(cam); return [(v.x * 0.5 + 0.5) * S, (1 - (v.y * 0.5 + 0.5)) * S]; };
  g.filter = 'blur(6px)';
  for (const w of windows) {
    g.fillStyle = '#fff'; g.beginPath();
    w.outline.forEach((p, i) => { const [x, y] = toUV(p); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.closePath(); g.fill();
    g.strokeStyle = '#000'; g.lineWidth = 7; g.beginPath();
    const [x0, y0] = toUV(w.mullion[0]); const [x1, y1] = toUV(w.mullion[1]); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------- ground mist
function makeMist() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vW; uniform float uTime;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
      void main(){
        vec2 p = vW.xz*0.06;
        float n = noise(p + vec2(uTime*0.02, uTime*0.013))*0.6 + noise(p*2.3 - vec2(uTime*0.03,0.))*0.4;
        float edge = smoothstep(0.5, 0.2, length(vUv-0.5));
        float a = smoothstep(0.35, 0.85, n) * edge * 0.13;
        float onBoard = (1.0 - smoothstep(10.0, 14.0, abs(vW.x))) * (1.0 - smoothstep(12.0, 16.0, abs(vW.z)));
        a *= 1.0 - 0.9 * onBoard;                                         // keep the board itself clear; mist lies round it
        gl_FragColor = vec4(vec3(0.2,0.21,0.24), a);
      }`,
  });
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(70, 80), mat);
    m.rotation.x = -Math.PI / 2; m.position.y = 0.25 + i * 0.45; m.renderOrder = 5;
    g.add(m);
  }
  g.userData.mat = mat;
  return g;
}

// ---------------------------------------------------------------- floating dust in the hall air
function makeMotes() {
  const N = 1600;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 60; pos[i * 3 + 1] = Math.random() * 30; pos[i * 3 + 2] = (Math.random() - 0.5) * 70;
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPix: { value: 1 } },
    vertexShader: `attribute float seed; uniform float uTime; uniform float uPix; varying float vA;
      void main(){ vec3 p = position;
        p.x += sin(uTime*0.11+seed*40.)*1.5; p.z += cos(uTime*0.09+seed*30.)*1.5;
        p.y = mod(p.y + uTime*0.06*(0.3+seed), 30.0);
        vec4 mv = modelViewMatrix*vec4(p,1.); gl_Position = projectionMatrix*mv;
        gl_PointSize = uPix*(1.5+seed*2.0)*(20.0/-mv.z);
        vA = 0.06+0.09*sin(uTime*0.7+seed*60.); }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-0.5); float a=smoothstep(0.5,0.0,d)*vA; gl_FragColor=vec4(vec3(0.85,0.78,0.7)*a,a); }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

// ---------------------------------------------------------------- build
export async function buildWorld(scene, renderer, loader, onProgress) {
  const world = { update: () => {} };
  scene.background = new THREE.Color(0x010102);
  scene.fog = new THREE.FogExp2(0x07070a, 0.006);

  // ---- board slab (exact xiangqi grid) ----
  const bt = makeBoardTextures(renderer);
  const slabMat = new THREE.MeshStandardMaterial({ map: bt.map, normalMap: bt.normalMap, roughnessMap: bt.roughMetal, metalnessMap: bt.roughMetal, roughness: 1, metalness: 1, envMapIntensity: 0.15 });   // matte stone: no milky sheen
  slabMat.normalScale.set(1.2, 1.2);
  const side = new THREE.MeshStandardMaterial({ color: 0x1d1a17, roughness: 0.8 });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(9 * CELL, 0.3, 10 * CELL), [side, side, slabMat, side, side, side]);
  slab.position.y = -0.15 + 0.012;
  slab.receiveShadow = true;
  scene.add(slab);
  world.slab = slab;

  // ---- castle arena (Blender-processed, courtyard floor at y=0) ----
  try {
    const castle = (await loader.loadAsync(MODEL_DIR + 'castle.glb')).scene;
    castle.traverse(o => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = false; o.material.envMapIntensity = 0.35; if (o.material.map) o.material.map.anisotropy = 8; } });
    scene.add(castle);
    world.castle = castle;
  } catch (e) { console.warn('castle missing', e); }
  onProgress && onProgress('castle');

  // ---- the great hall around it ----
  try {
    const hall = (await loader.loadAsync(MODEL_DIR + 'hall.glb')).scene;
    hall.traverse(o => {
      if (!o.isMesh) return;
      o.receiveShadow = true; o.castShadow = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        m.side = THREE.DoubleSide; m.envMapIntensity = 0.12;
        for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) { t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; }
        if (m.name.includes('glass')) { m.emissive = new THREE.Color(0x5d74a8); m.emissiveIntensity = 0.55; m.color.set(0x000000); }
        if (m.name.includes('void')) { m.color.set(0x000000); m.roughness = 1; m.envMapIntensity = 0; }
        if (m.normalMap) m.normalScale.set(1.4, 1.4);
        if (o.geometry.attributes.color_1 && !m.name.includes('glass')) bakeFire(m);
      }
    });
    scene.add(hall);
    world.hall = hall;
  } catch (e) { console.warn('hall missing', e); }

  // ---- lights: fire and moonlight, very little else ----
  const hemi = new THREE.HemisphereLight(0x3a4560, 0x24170c, 0.55); scene.add(hemi);
  const rim = new THREE.DirectionalLight(0x6a7eaa, 0.4); rim.position.set(10, 20, -30); scene.add(rim);
  const fill = new THREE.SpotLight(0xffb27a, 80, 70, Math.PI / 5, 0.8, 1.6);   // warmth on the near rank
  fill.position.set(4, 14, 30); fill.target.position.set(0, 1, 4); scene.add(fill); scene.add(fill.target);
  // a broad pool of light over the board so every piece and point reads clearly; the hall stays in shadow
  // it falls steeply from high on the window side, so the gold inlay never mirrors it straight back at the player
  const boardLight = new THREE.SpotLight(0xeae2d6, 600, 110, 0.5, 0.7, 1.3);
  boardLight.position.set(30, 38, 2); boardLight.target.position.set(0, 0, 0);
  if (!LOW) {
    boardLight.castShadow = true; boardLight.shadow.mapSize.setScalar(1024);
    boardLight.shadow.camera.near = 30; boardLight.shadow.camera.far = 80;
    boardLight.shadow.bias = -0.0004; boardLight.shadow.normalBias = 0.03;
  }
  scene.add(boardLight); scene.add(boardLight.target);
  world.lights = { hemi, rim, fill, boardLight, base: { hemi: hemi.intensity, rim: rim.intensity, fill: fill.intensity, board: boardLight.intensity } };
  world.bright = 1;

  // windows on the +x wall (bay centres), used by both the light cookie and the shafts
  const windows = [];
  for (let k = 0; k < 8; k++) {
    const yb = -HALL.D + HALL.BAY * (k + 0.5);
    const z = -yb, x = HALL.W - 0.3;
    const a = 1.55, spring = 23.2 + HALL.FY, bottom = 16.6 + HALL.FY, r = 3.1;
    const ta = Math.acos((a - r) / r), outline = [];
    outline.push(new THREE.Vector3(x, bottom, z - a));
    for (let i = 0; i <= 12; i++) { const t = Math.PI + (ta - Math.PI) * i / 12; outline.push(new THREE.Vector3(x, spring + r * Math.sin(t), z + (-a + r + r * Math.cos(t)))); }
    for (let i = 0; i <= 12; i++) { const t = (Math.PI - ta) * (1 - i / 12); outline.push(new THREE.Vector3(x, spring + r * Math.sin(t), z + (a - r + r * Math.cos(t)))); }
    outline.push(new THREE.Vector3(x, bottom, z + a));
    windows.push({ z, outline, mullion: [new THREE.Vector3(x, bottom, z), new THREE.Vector3(x, spring + 2, z)], centre: new THREE.Vector3(x, (bottom + spring + 2.6) / 2, z), h: spring + 2.6 - bottom });
  }
  const moon = new THREE.SpotLight(0x9fb4e6, 9000, 320, 0.24, 0.2, 1.2);
  moon.position.copy(new THREE.Vector3(0, 0, 0).addScaledVector(MOON_DIR, -150));
  moon.target.position.set(0, 0, 0);
  moon.castShadow = true;
  moon.shadow.mapSize.setScalar(LOW ? 1024 : 2048);
  moon.shadow.camera.near = 100; moon.shadow.camera.far = 210;
  moon.shadow.bias = -0.0003; moon.shadow.normalBias = 0.03;
  scene.add(moon); scene.add(moon.target);
  moon.map = windowCookie(moon, windows);
  const moonBase = moon.intensity;
  const shafts = new THREE.Group();
  for (const w of windows) shafts.add(makeShaft(w.centre, 3.1, w.h));
  scene.add(shafts);

  // ---- fire: two brazier simulations shared (mirrored) by four braziers, one torch simulation ----
  const simA = new FireSim(renderer, { w: 128, h: 256, sources: [[0.5, 0.3, 0.1, 0.0]], buoy: 270, vort: 60, turb: 300, cool: 1.5 });
  const simB = new FireSim(renderer, { w: 128, h: 256, sources: [[0.5, 0.31, 0.1, 3.7]], buoy: 260, vort: 65, turb: 320, cool: 1.5 });
  const simT = new FireSim(renderer, { w: 144, h: 96, sources: [[1 / 6, 0.09, 0.12, 1.1], [0.5, 0.09, 0.12, 5.3], [5 / 6, 0.09, 0.12, 9.2]], buoy: 240, vort: 34, turb: 160, iters: 12, cool: 1.6 });
  const sims = [simA, simB, simT];
  const braziers = [];
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([x, z], i) => {
    const b = makeBrazier(new THREE.Vector3(x * 5.0 * CELL, 0, z * 6.2 * CELL), i % 2 ? simB : simA, i > 1 ? 1 : 0);
    scene.add(b); braziers.push(b);
  });
  const torches = [], torchLights = [];
  let ti = 0;
  for (const sx of [-1, 1]) for (let k = 1; k < 8; k++) {
    const zb = -HALL.D + HALL.BAY * k;
    const pos = new THREE.Vector3(sx * (HALL.W - 0.85 - 1.95), 11.5, -zb);
    const t = makeTorch(pos, new THREE.Vector3(-sx, 0, 0), simT, ti % 3, (ti >> 1) & 1); ti++;
    scene.add(t); torches.push(t);
    if (k === 3 || k === 5) {
      const l = new THREE.PointLight(0xff8a40, 55, 30, 1.7); l.position.copy(pos).add(new THREE.Vector3(-sx * 0.8, 1.2, 0));
      scene.add(l); torchLights.push({ l, ph: Math.random() * 50, base: 55 });
    }
  }
  for (const sz of [-1, 1]) for (const x of [-10, 10]) {
    const pos = new THREE.Vector3(x, 11.5, -sz * (HALL.D - 0.85 - 1.95));
    const t = makeTorch(pos, new THREE.Vector3(0, 0, sz), simT, ti % 3, ti & 1); ti++;
    scene.add(t); torches.push(t);
  }
  const bowls = [];
  for (const sz of [-1, 1]) for (const x of [-7.5, 7.5]) {
    const b = makeFireBowl(new THREE.Vector3(x, HALL.FY, -sz * (HALL.D - 5.0)), x < 0 ? simA : simB, sz > 0 ? 1 : 0);
    scene.add(b); bowls.push(b);
  }
  const embers = new Particles(scene, { max: 900, additive: true, color: 0xff7a26 });
  // finale hooks: surge (0..1) makes every fire roar; ghost (0..1) turns them spectral blue
  const fx = { surge: 0, ghost: 0 };
  const flameMats = [];
  scene.traverse(o => { if (o.material && o.material.uniforms && o.material.uniforms.uDye) flameMats.push({ m: o.material, base: o.material.uniforms.uIntensity.value }); });
  const lightCols = [...braziers.map(b => b.userData.light), ...torchLights.map(t => t.l)].map(l => ({ l, base: l.color.clone() }));
  const GHOST_COL = new THREE.Color(0x6f9dff), emberBase = embers.mat.uniforms.uColor ? embers.mat.uniforms.uColor.value.clone() : null;

  const mist = makeMist(); scene.add(mist);
  const motes = makeMotes(); scene.add(motes);

  const tmpV = new THREE.Vector3();
  let emberAcc = 0;
  world.update = (t, dt) => {
    if (!world.idle) for (const s of sims) s.update(dt);   // fires are off-stage during the showcase
    const S = fx.surge, off = world.showK ? 0.08 : 1;   // during the showcase the hall's own lights step back
    simA.feed = flicker(t, 1.3) * 1.15 * (1 + 0.8 * S); simB.feed = flicker(t, 7.9) * 1.15 * (1 + 0.8 * S); simT.feed = flicker(t, 4.2) * (1 + 0.7 * S);
    for (const f of flameMats) { f.m.uniforms.uIntensity.value = f.base * (1 + 0.35 * S); f.m.uniforms.uGhost.value = fx.ghost; }
    for (const c of lightCols) c.l.color.copy(c.base).lerp(GHOST_COL, fx.ghost);
    if (emberBase) embers.mat.uniforms.uColor.value.copy(emberBase).lerp(GHOST_COL, fx.ghost);
    mist.userData.mat.uniforms.uTime.value = t;
    motes.material.uniforms.uTime.value = t;
    shaftMat.uniforms.uTime.value = t;
    for (const [i, b] of braziers.entries()) {
      const u = b.userData;
      const f = (i % 2 ? simB : simA).feed;
      u.light.intensity = 190 * (0.55 + 0.5 * f / (1 + 0.8 * S)) * (1 + 1.1 * S) * (0.94 + 0.06 * Math.random()) * off;
      u.light.position.x = Math.sin(t * 3.1 + u.ph) * 0.25; u.light.position.z = Math.cos(t * 2.7 + u.ph) * 0.25;
      u.coalMat.uniforms.uTime.value = t + u.ph;
    }
    for (const tl of torchLights) tl.l.intensity = tl.base * (0.6 + 0.45 * flicker(t, tl.ph)) * (1 + 0.8 * S) * off;
    moon.intensity = moonBase * (world.showK ? 0.04 : 1);
    fireBake.value = 0.62 + 0.42 * simT.feed;
    // play lighting, scaled by the brightness setting; it pulls back while the finale's fires roar
    const L = world.lights, B = world.bright, dim = 1 - 0.55 * Math.min(1, S);
    if (world.showK) { L.hemi.intensity = L.base.hemi * 0.1; L.fill.intensity = 0; L.rim.intensity = L.base.rim * 0.2; }   // the showcase drives the board light itself
    else { L.boardLight.intensity = L.base.board * B * dim; L.hemi.intensity = L.base.hemi * (0.5 + 0.5 * B); L.fill.intensity = L.base.fill * B * dim; L.rim.intensity = L.base.rim * (0.5 + 0.5 * B); }
    // embers: buoyant sparks thrown up by the braziers
    emberAcc += dt * 40 * (1 + 5 * S);
    while (emberAcc > 1) {
      emberAcc--;
      const b = braziers[(Math.random() * 4) | 0];
      const a = Math.random() * Math.PI * 2, r = Math.random() * 1.3;
      tmpV.set(b.position.x + Math.cos(a) * r, 3.0, b.position.z + Math.sin(a) * r);
      embers.emit(tmpV, new THREE.Vector3((Math.random() - 0.5) * 1.6, 2 + Math.random() * 3.5, (Math.random() - 0.5) * 1.6),
        { life: 1.8 + Math.random() * 2.6, size: 0.05 + Math.random() * 0.06, grow: -0.6, alpha: 1, drag: 0.7, grav: -1.2 });
    }
    embers.update(dt);
  };
  world.embers = embers; world.sims = sims; world.fx = fx;
  world.setPixelRatio = pr => {
    motes.material.uniforms.uPix.value = pr * (renderer.domElement.height / 900);
    embers.mat.uniforms.uScale.value = renderer.domElement.height * 0.5;
  };
  world.setPixelRatio(renderer.getPixelRatio());
  return world;
}
