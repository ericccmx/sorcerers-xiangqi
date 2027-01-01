import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PieceFactory, CELL, boardToWorld } from './pieces.js';
import { buildWorld } from './world.js';
import { Particles, Debris, Shake } from './fx.js';
import { Sound } from './audio.js';
import { Game } from './game.js';
import { Net, newRoomCode } from './net.js';
import { LOW, TOUCH } from './quality.js';
import { Finale } from './finale.js';
import { t, getLang, setLang, onLang, applyStatic } from './i18n.js';

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
// phones have 2-3 screen pixels per point: start at 1.5 and let the adaptive loop climb to 2 when the frame rate allows
const MAX_PR = LOW ? 2.0 : 1.25;
let pixelRatio = Math.min(window.devicePixelRatio, LOW ? 1.5 : 1.25);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;     // shadows only change when something moves: redrawn on demand in frame()
let shadowAge = 9;
const markShadows = () => { shadowAge = 9; };
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 900);

// dim, warm image-based lighting so metal reads as metal
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new RoomEnvironment();
envScene.traverse(o => { if (o.isMesh && o.material && o.material.color) o.material.color.multiplyScalar(0.6); });
scene.environment = pmrem.fromScene(envScene, 0.04).texture;
scene.environmentIntensity = 0.3;

// ---------------------------------------------------------------- post
const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight).multiplyScalar(LOW ? 0.5 : 1), 0.2, 0.3, 1.05);   // only the fires glow; no haze over the board
composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uFade: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform float uFade; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv-0.5; float v = smoothstep(0.95, 0.3, length(d*vec2(1.0,1.2)));
      c.rgb *= mix(0.72, 1.0, v);
      float l = dot(c.rgb, vec3(0.2126,0.7152,0.0722));
      c.rgb = mix(vec3(l), c.rgb, 0.97);                                   // drain colour a touch
      c.rgb *= mix(vec3(0.94,0.97,1.04), vec3(1.04,0.99,0.94), smoothstep(0.02, 0.35, l));   // cold shadows, warm light
      c.rgb = max(c.rgb - 0.006, 0.0) * 1.006;                             // crush the blacks a touch
      vec3 cc = clamp(c.rgb, 0.0, 1.0); c.rgb = mix(c.rgb, cc*cc*(3.0-2.0*cc), 0.3);   // gentle S-curve: crisper midtones, less murk
      c.rgb += (hash(vUv*vec2(1920.,1080.)+uTime)-0.5)*0.012;
      c.rgb *= uFade;                                                       // dip to black between the board and the showcase
      gl_FragColor = c; }`,
});
composer.addPass(new OutputPass());
composer.addPass(grade);

// ---------------------------------------------------------------- camera rig: low first person
const VIEWS = [
  { pos: new THREE.Vector3(0, 30, 30), look: new THREE.Vector3(0, 0, 0), fit: true },
  { pos: new THREE.Vector3(0.5 * CELL, 5.6, 4.5 * CELL + 6.0), look: new THREE.Vector3(0.1 * CELL, 0.0, -1.2 * CELL) },
  { pos: new THREE.Vector3(-4.9 * CELL, 1.75, 0.4 * CELL), look: new THREE.Vector3(2 * CELL, 2.2, 0) },
  { pos: new THREE.Vector3(1.5 * CELL, 1.75, 1.0 * CELL), look: new THREE.Vector3(0, 2.8, -4.5 * CELL) },
];
const rig = { view: 0, yaw: 0, pitch: 0, rise: 0, orbit: 0, tilt: 0, side: 0, sideT: 0, spec: null,
  pos: VIEWS[0].pos.clone(), look: VIEWS[0].look.clone(), tPos: VIEWS[0].pos.clone(), tLook: VIEWS[0].look.clone() };
// the main view is a raised overview fitted so the whole board (and the statues on it) fills the screen
const _fc = new THREE.PerspectiveCamera();
const FIT_PTS = [];
for (const x of [-4.45, 4.45]) for (const z of [-5.05, 5.05]) for (const y of [0, 4.6]) FIT_PTS.push(new THREE.Vector3(x * CELL, y, z * CELL));
let portrait = false;
// the corners as seen from every angle the default sway reaches (turning the camera by a = turning the board by -a)
const _fitCache = [];
function fitPts(look) {
  if (REDUCED) return FIT_PTS;
  let i = 0;
  for (const a of [-SWAY_AMP, -SWAY_AMP / 2, 0, SWAY_AMP / 2, SWAY_AMP]) for (const p of FIT_PTS) {
    const q = _fitCache[i++] || (_fitCache[i - 1] = new THREE.Vector3());
    const x = p.x - look.x, z = p.z - look.z, c = Math.cos(-a), sn = Math.sin(-a);
    q.set(look.x + x * c + z * sn, p.y, look.z - x * sn + z * c);
  }
  return _fitCache;
}
function fitView() {
  const a = innerWidth / innerHeight;
  portrait = a < 0.9;
  camera.fov = portrait ? 74 : 58;
  camera.aspect = a; camera.updateProjectionMatrix();
  const pitch = THREE.MathUtils.degToRad(portrait ? 58 : 55), dir = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
  const look = new THREE.Vector3(0, 0, 0);
  // keep the board clear of the title lines above and the button row below, measured on this device's actual layout
  const H = innerHeight, el = id => document.getElementById(id);
  let topPx = H * (portrait ? 0.13 : 0.09), botPx = H * (portrait ? 0.14 : 0.08);
  try {
    const hudTop = Math.max(...['title', 'turn', 'netline'].map(i => el(i)).filter(e => e && e.offsetParent).map(e => e.getBoundingClientRect().bottom));
    if (isFinite(hudTop) && hudTop > 0) topPx = hudTop + 4;
    const c = el('controls').getBoundingClientRect(), h = el('hint');
    if (c.height) botPx = (H - c.top) * (c.width > innerWidth * 0.6 ? 1 : 0.55) + 4;   // a corner cluster only clips one side
    if (h && h.offsetParent && portrait) botPx = Math.max(botPx, H - h.getBoundingClientRect().top + 2);
  } catch {}
  const top = 1 - 2 * topPx / H, bot = -1 + 2 * botPx / H;
  _fc.fov = camera.fov; _fc.aspect = a; _fc.near = 0.1; _fc.far = 900; _fc.updateProjectionMatrix();
  const v = new THREE.Vector3(), tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let d = 14;
  for (let pass = 0; pass < 6; pass++) {
    // back off until every corner (floor and statue tops) is on screen…
    for (d = 14; d < 90; d += 0.25) {
      _fc.position.copy(look).addScaledVector(dir, d); _fc.lookAt(look); _fc.updateMatrixWorld();
      if (fitPts(look).every(p => { v.copy(p).project(_fc); return Math.abs(v.x) < (p.y ? 1.0 : 0.97) && v.y < top && v.y > bot; })) break;
    }
    // …then slide the aim point so the board sits centred between the title and the buttons
    let lo = 1, hi = -1;
    for (const p of fitPts(look)) { v.copy(p).project(_fc); lo = Math.min(lo, v.y); hi = Math.max(hi, v.y); }
    look.z -= ((lo + hi) / 2 - (top + bot) / 2) * 0.5 * d * tanH / Math.sin(pitch);
  }
  VIEWS[0].pos.copy(look).addScaledVector(dir, d); VIEWS[0].look.copy(look);
  if (rig.view === 0) { rig.tPos.copy(VIEWS[0].pos); rig.tLook.copy(VIEWS[0].look); }
}
function setView(i, quiet) { rig.view = (i + VIEWS.length) % VIEWS.length; rig.tPos.copy(VIEWS[rig.view].pos); rig.tLook.copy(VIEWS[rig.view].look); rig.yaw = 0; rig.pitch = 0; rig.rise = 0; rig.orbit = 0; rig.tilt = 0; rig.orbitS = 0; sway.off = 0; sway.on = false; if (rig.view === 0) restartSway(); if (!quiet && game) ui.flash(t('views')[rig.view]); }
// which army the camera stands behind: the whole rig swings around the hall in a slow arc
function setSide(side) { rig.sideT = side === 'b' ? Math.PI : 0; }
// the overview sways slowly from side to side by default (red stays in front); any turn or tilt by the player stops it,
// and it eases back in after a long spell without input or when a new game starts. Off for reduced-motion visitors.
const SWAY_AMP = 0.24, SWAY_RATE = 0.16, SWAY_RESUME = 30;
const REDUCED = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
const sway = { on: !REDUCED, t: 0, w: 0, idle: 0, off: 0 };
let watchPick = false;                                          // Watch pressed: the next tap on a piece opens it   // off = the offset currently applied (radians)
function stopSway() {                          // fold the current offset into the player's own orbit so nothing jumps
  if (!sway.on && !sway.off) { sway.idle = 0; return; }
  rig.orbit += sway.off; rig.orbitS = (rig.orbitS ?? 0) + sway.off;
  if (down && down.ov) down.yaw += sway.off;
  sway.on = false; sway.off = 0; sway.w = 0; sway.idle = 0;
}
function restartSway() { if (REDUCED) return; if (!sway.on) { sway.on = true; sway.t = 0; sway.w = 0; } sway.idle = 0; }
fitView(); rig.pos.copy(rig.tPos); rig.look.copy(rig.tLook);
const UP = new THREE.Vector3(0, 1, 0);
const _f = new THREE.Vector3(), _p = new THREE.Vector3(), _l = new THREE.Vector3(), _sp = new THREE.Vector3();

// ---- spectate: the chosen statue alone on a dark stage, free to turn round (hover + F, the Watch button, or long-press) ----
const SPEC_BOUND = { x: 14.2, z: 17.8 };   // courtyard walls are at |x|≈15.5, |z|≈19.2 (below ~5 m) — only the finale's in-hall orbit needs this
const SHOW_LAYER = 1;
const show = { on: false, id: null, fade: 1, idle: 0 };
// a small polished plinth of light under the statue; everything else in the hall is simply not drawn
const stage = new THREE.Mesh(new THREE.CircleGeometry(7, 64), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, fog: false,
  uniforms: { uTime: { value: 0 } },
  vertexShader: `varying vec2 vP; void main(){ vP = position.xy / 7.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform float uTime; varying vec2 vP;
    void main(){ float r = length(vP);
      float pool = smoothstep(1.0, 0.0, r);
      float ring = smoothstep(0.012, 0.0, abs(r - 0.62)) * 0.5 + smoothstep(0.006, 0.0, abs(r - 0.66)) * 0.35;
      float runes = step(0.5, fract(atan(vP.y, vP.x) * 9.549 + uTime * 0.02)) * smoothstep(0.02, 0.0, abs(r - 0.70)) * 0.25;
      vec3 c = vec3(0.09, 0.07, 0.05) * pool * pool + vec3(0.85, 0.62, 0.3) * (ring + runes) * (0.75 + 0.25 * sin(uTime * 1.3));
      gl_FragColor = vec4(c, pool * 0.95); }`,
}));
stage.rotation.x = -Math.PI / 2; stage.position.y = 0.02; stage.layers.set(SHOW_LAYER); stage.renderOrder = -1;
scene.add(stage);

const pieceName = id => {
  const T = game.objs.get(id).userData, type = game.typeOf(id), b = T.side === 'b' ? 1 : 0;
  const n = (t('pieces')[type] || ['', ''])[b];
  return { name: getLang() === 'en' ? `${b ? 'Black' : 'Red'} ${n}` : `${b ? '黑' : '紅'} ${n}`, rule: (t('rules') || {})[type] || '' };
};
function specPanel() {
  const S = rig.spec, el = $('spec');
  if (!S || S.cine || !game || !game.objs.get(S.id)) { el.classList.remove('show'); return; }
  const { name, rule } = pieceName(S.id);
  el.innerHTML = '';
  const b = document.createElement('b'); b.textContent = name;
  const r = document.createElement('div'); r.className = 'rule'; r.textContent = rule;
  const h = document.createElement('span'); h.textContent = t(TOUCH ? 'specHelpTouch' : 'specHelp');
  const row = document.createElement('div'); row.className = 'nav';
  const btn = (cls, txt, title, fn) => { const x = document.createElement('button'); x.className = cls; x.textContent = txt; if (title) x.title = x.ariaLabel = title; x.onclick = fn; return x; };
  row.append(btn('back step', '‹', t('prevPiece'), () => stepPiece(-1)), btn('back', t('back'), '', () => unspectate()), btn('back step', '›', t('nextPiece'), () => stepPiece(1)));
  el.append(b, r, h, row);
  el.classList.add('show');
}
function spectate(id, opt = {}) {
  const g = game && game.objs.get(id);
  if (!g || !g.visible) return;
  const h = g.userData.height;
  const fwd = Math.atan2(Math.sin(g.rotation.y), Math.cos(g.rotation.y));
  const prev = rig.spec;
  const iso = !opt.cine;
  // showcase: close enough that the statue fills about 60% of the screen height, on any screen shape
  const dist = iso ? h / (0.6 * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) + 1.0 : (h * 1.15 + 1.6) * (opt.distMul || 1);
  // finale orbit: start from a front-three-quarter angle that keeps the camera inside the courtyard walls
  let yaw = fwd + 0.5;
  if (!iso) for (const off of [0.55, -0.55, 1.1, -1.1, 0, 1.7, -1.7, Math.PI]) {
    const a = fwd + off, x = g.position.x + Math.sin(a) * dist, z = g.position.z + Math.cos(a) * dist;
    if (Math.abs(x) < SPEC_BOUND.x && Math.abs(z) < SPEC_BOUND.z) { yaw = a; break; }
  }
  rig.spec = { id, yaw, pitch: opt.pitch ?? (iso ? 0.12 : 0.1), dist, dist0: dist, k: prev && !prev.iso ? prev.k : 0, exiting: false, auto: opt.auto || 0, cine: !!opt.cine, iso,
    vy: 0, tgt: new THREE.Vector3().copy(g.position).setY(h * (iso ? 0.3 : 0.6)), gone: 0 };
  if (iso && show.on && show.id !== id) setShowcase(true);   // already on stage: swap the statue in place
  show.idle = 0;
  specPanel();
}
// put the watched statue (and only it) on the showcase layer; called while the screen is black
// the statue on stage is its own copy, built from the full-detail model once that has loaded (desktop only),
// so the board's lighter models, shadows and capture debris are never touched
const hiGeo = new Map();
function hiGeometries(key) {
  if (!hiGeo.has(key)) hiGeo.set(key, factory.loader.loadAsync(`/models/hi/${key}.glb`)
    .then(gl => { const out = []; gl.scene.traverse(o => { if (o.isMesh) out.push(o.geometry); }); return out; }).catch(() => null));
  return hiGeo.get(key);
}
const prefetchHi = key => { if (!LOW && key) hiGeometries(key); };   // start the download as soon as a piece is likely to be watched
let showObj = null;
function dropShowObj() {
  if (!showObj) return;
  scene.remove(showObj);
  showObj.traverse(o => { if (o.isMesh && o.userData.own) { o.material.map?.dispose(); o.material.normalMap?.dispose(); o.material.roughnessMap?.dispose(); o.material.dispose(); } });
  showObj = null;
}
function makeShowObj(g) {
  const { side, type } = g.userData, key = `${side}_${type}`;
  const c = factory.build(side, type);
  c.traverse(o => { o.layers.set(SHOW_LAYER); if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (o.material.map && o.material.map.isCanvasTexture) o.userData.own = true; } });
  c.position.copy(g.position); c.quaternion.copy(g.quaternion);
  scene.add(c);
  c.userData.ready = LOW;                          // the screen stays black until the detailed statue is in place
  if (!LOW) hiGeometries(key).then(geos => {
    if (showObj !== c) return;
    const fig = c.userData.body.children[0], meshes = [];
    fig.traverse(o => { if (o.isMesh) meshes.push(o); });
    if (geos && meshes.length === geos.length) { meshes.forEach((m, i) => { m.geometry = geos[i]; }); markShadows(); }
    c.userData.ready = true;
  });
  return c;
}
// lights borrowed for the stage: the shadow-casting board light becomes the key, the finale's lights the rim and a warm kicker
const KEY0 = {};
function setShowcase(on) {
  if (on && show.on) show.fade = 0;                // swapping statues on stage: dip to black and back
  show.wait = 0;
  dropShowObj();
  show.on = on; show.id = on && rig.spec ? rig.spec.id : null;
  const g = show.id && game.objs.get(show.id);
  if (g) { showObj = makeShowObj(g); stage.position.x = g.position.x; stage.position.z = g.position.z; }
  camera.layers.set(on ? SHOW_LAYER : 0);
  document.documentElement.classList.toggle('showcase', on);
  if (world) { world.idle = on; world.showK = on ? 1 : 0; }
  scene.environmentIntensity = on ? 0.04 : 0.3;
  const K = world && world.lights.boardLight;
  if (K) {
    if (on && !KEY0.pos) Object.assign(KEY0, { pos: K.position.clone(), tgt: K.target.position.clone(), angle: K.angle, pen: K.penumbra, near: K.shadow.camera.near, far: K.shadow.camera.far, color: K.color.clone() });
    if (on) { K.angle = 0.42; K.penumbra = 0.55; K.color.set(0xffe6c4); K.shadow.camera.near = 4; K.shadow.camera.far = 40; }
    else if (KEY0.pos) { K.position.copy(KEY0.pos); K.target.position.copy(KEY0.tgt); K.target.updateMatrixWorld(); K.angle = KEY0.angle; K.penumbra = KEY0.pen; K.color.copy(KEY0.color); K.shadow.camera.near = KEY0.near; K.shadow.camera.far = KEY0.far; }
    K.shadow.camera.updateProjectionMatrix();
  }
  const F = game && game.fin;
  if (F && !F.active) {
    F.aura.intensity = 0; F.flash.intensity = 0; F.aura.angle = 0.2;
    if (on) { F.aura.color.set(0xff8a3c); F.aura.angle = 0.5; F.aura.penumbra = 0.8; F.flash.color.set(0x7f9fff); }
  }
  if (!on && rig.spec && rig.spec.iso) rig.spec = null;
  markShadows();
}
function updateShowcase(dt) {
  const want = !!(rig.spec && rig.spec.iso && !rig.spec.exiting);
  if (want !== show.on) { show.fade = Math.max(0, show.fade - dt * 7); if (show.fade === 0) setShowcase(want); }
  else if (show.on && showObj && !showObj.userData.ready && (show.wait += dt) < 2) show.fade = 0;   // hold black while the detailed model arrives (at most 2 s)
  else show.fade = Math.min(1, show.fade + dt * 4.5);
  grade.uniforms.uFade.value = show.fade * show.fade * (3 - 2 * show.fade);
  stage.material.uniforms.uTime.value += dt;
  const S = rig.spec, F = game && game.fin, g = show.on && game && game.objs.get(show.id);
  if (!g || !S || !F || F.active) return;
  if (showObj) {                                   // the stage copy mirrors the real piece if it moves
    showObj.position.copy(g.position); showObj.quaternion.copy(g.quaternion);
    const b = g.userData.body, sb = showObj.userData.body;
    sb.position.copy(b.position); sb.quaternion.copy(b.quaternion); sb.scale.copy(b.scale);
  }
  // chiaroscuro: one hard warm key high to the viewer's left (with shadows), a cold rim behind,
  // a faint ember-coloured kicker low on the other side, and almost nothing else
  const h = g.userData.height, a = S.yaw, K = world.lights.boardLight, B = world.bright;
  K.position.set(g.position.x + Math.sin(a + 0.95) * 9, h + 10, g.position.z + Math.cos(a + 0.95) * 9);
  K.target.position.set(g.position.x, h * 0.42, g.position.z); K.target.updateMatrixWorld();
  K.intensity = (LOW ? 250 : 400) * (0.75 + 0.25 * B);   // phones have no shadows on stage, so a softer key keeps the metal dark
  F.flash.position.set(g.position.x - Math.sin(a - 0.35) * 4.2, h * 1.05, g.position.z - Math.cos(a - 0.35) * 4.2);
  F.flash.intensity = 45;
  F.aura.position.set(g.position.x + Math.sin(a - 1.6) * 7, 0.9, g.position.z + Math.cos(a - 1.6) * 7);
  F.aura.target.position.set(g.position.x, h * 0.35, g.position.z); F.aura.target.updateMatrixWorld();
  F.aura.intensity = 60;
  markShadows();                                   // the key light moves with the viewer (the stage pass is tiny)
}
// finale camera: slow cinematic orbit on the beaten general, then on the victor
function finaleCamera(kind, id) {
  if (kind === 'focus') spectate(id, { cine: true, distMul: 1.45, pitch: 0.16, auto: 0.22 });
  else if (kind === 'army') { if (rig.spec) { rig.spec.distT = 15; rig.spec.pitchT = 0.62; rig.spec.auto = 0.1; } }
  else if (kind === 'victory') spectate(id, { cine: true, distMul: 1.9, pitch: 0.22, auto: 0.13 });
  else if (rig.spec && rig.spec.cine) unspectate();
}
const specDist = d => {
  const S = rig.spec, g = S && game && game.objs.get(S.id), h = g ? g.userData.height : 4;
  return S && S.iso ? THREE.MathUtils.clamp(d, h * 0.55 + 1.6, h * 2.4 + 7) : THREE.MathUtils.clamp(d, 2.2, 16);
};
function unspectate() { if (rig.spec) rig.spec.exiting = true; $('spec').classList.remove('show'); }

function updateCamera(dt, shake) {
  const k = 1 - Math.exp(-dt * 2.2);
  rig.pos.lerp(rig.tPos, k); rig.look.lerp(rig.tLook, k);
  rig.side += (rig.sideT - rig.side) * (1 - Math.exp(-dt * 1.4));
  rig.riseS = THREE.MathUtils.lerp(rig.riseS ?? 0, rig.rise, 1 - Math.exp(-dt * 4));
  const r = rig.riseS;                               // overview: 0 = whole board, 1 = zoomed in; low views: 0 = eye level, 1 = raised
  if (rig.view === 0) {
    // overview: a sphere round the board's centre — drag turns (orbit) and tilts it, scroll/pinch moves in
    _l.copy(rig.look); _f.subVectors(rig.pos, rig.look);
    const d = _f.length() * (1 - r * 0.55), p0 = Math.asin(_f.y / Math.max(1e-6, _f.length())), a0 = Math.atan2(_f.x, _f.z);
    rig.orbitS = THREE.MathUtils.lerp(rig.orbitS ?? 0, rig.orbit, 1 - Math.exp(-dt * 10));
    rig.tiltS = THREE.MathUtils.lerp(rig.tiltS ?? 0, rig.tilt, 1 - Math.exp(-dt * 10));
    if (sway.on && !rig.spec && !watchPick) {                        // holds still while you pick a piece to watch
      sway.t += dt; sway.w = Math.min(1, sway.w + dt / 3);          // fades in over 3 s so it never lurches
      const tgt = Math.sin(sway.t * SWAY_RATE) * SWAY_AMP * sway.w;
      sway.off += (tgt - sway.off) * (1 - Math.exp(-dt * 7));
    } else if (!sway.on && !REDUCED && !rig.spec && !down && (sway.idle += dt) > SWAY_RESUME) restartSway();
    const pp = THREE.MathUtils.clamp(p0 + rig.tiltS, 0.5, 1.45), aa = a0 + rig.orbitS + sway.off;
    _p.set(Math.sin(aa) * Math.cos(pp), Math.sin(pp), Math.cos(aa) * Math.cos(pp)).multiplyScalar(d).add(_l);
  }
  else {
    _p.copy(rig.pos); _p.y += r * 13; _p.z += r * Math.sign(rig.pos.z || 1) * 3;
    _l.copy(rig.look).lerp(new THREE.Vector3(0, 0, -0.5 * CELL), r * 0.85);
  }
  // swing around the board (through the side, never through the pieces)
  _p.applyAxisAngle(UP, rig.side); _l.applyAxisAngle(UP, rig.side);
  const swing = Math.sin(Math.min(Math.PI, Math.abs(rig.sideT - rig.side)));
  if (rig.view === 0) _p.lerp(_l, swing * 0.5);       // the overview dips in under the vault while it swings past the side walls
  else if (swing > 0.05) _p.y += swing * 6;
  let free = 1;
  const S = rig.spec;
  if (S) {
    const g = game && game.objs.get(S.id);
    if (g && g.visible) { _sp.copy(g.position).setY(g.userData.height * (S.iso ? 0.3 : 0.6)); S.gone = 0; }   // showcase aims low so the statue sits above the caption
    else { _sp.copy(S.tgt); S.gone += dt; if (S.gone > (S.iso ? 0.6 : 2.2) && !S.cine) unspectate(); }
    S.tgt.lerp(_sp, 1 - Math.exp(-dt * 5));
    if (S.iso) {
      // showcase: the camera cuts in while the screen is black, then orbits freely with a little inertia
      S.k = show.on && show.id === S.id ? 1 : 0;
      if (!down) {
        S.yaw += S.vy * dt; S.vy *= Math.exp(-dt * 2.5);
        show.idle += dt;
        if (show.idle > 3.5) S.yaw += Math.min(1, (show.idle - 3.5) / 2) * 0.22 * dt;   // drifts slowly round when left alone
      }
    } else {
      if (S.auto && !down) S.yaw += S.auto * dt;
      if (S.distT) S.dist += (S.distT - S.dist) * (1 - Math.exp(-dt * 0.9));
      if (S.pitchT != null) S.pitch += (S.pitchT - S.pitch) * (1 - Math.exp(-dt * 0.9));
      S.k += ((S.exiting ? 0 : 1) - S.k) * (1 - Math.exp(-dt * 3.2));
    }
    const cp = Math.cos(S.pitch);
    const sp = new THREE.Vector3(Math.sin(S.yaw) * cp, Math.sin(S.pitch), Math.cos(S.yaw) * cp).multiplyScalar(S.dist).add(S.tgt);
    sp.y = Math.max(sp.y, S.iso ? 0.25 : 0.6);
    if (!S.iso && sp.y < 5.5) { sp.x = THREE.MathUtils.clamp(sp.x, -SPEC_BOUND.x, SPEC_BOUND.x); sp.z = THREE.MathUtils.clamp(sp.z, -SPEC_BOUND.z, SPEC_BOUND.z); }
    const e = S.k * S.k * (3 - 2 * S.k);
    _p.lerp(sp, e); _l.lerp(S.tgt, e); free = 1 - e;
    if (!S.iso && S.exiting && S.k < 0.01) rig.spec = null;
  }
  _f.subVectors(_l, _p).normalize();
  const baseYaw = Math.atan2(_f.x, -_f.z), basePitch = Math.asin(_f.y);
  const yaw = baseYaw + rig.yaw * free, pitch = THREE.MathUtils.clamp(basePitch + rig.pitch * free, -1.35, 1.0);
  camera.position.copy(_p).add(shake.offset);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(pitch, -yaw, shake.rot);
}

// ---------------------------------------------------------------- UI glue
const $ = id => document.getElementById(id);
// anything that came over the network is escaped before it touches innerHTML
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ui = {
  turn(side) { const el = $('turn'); el.className = side || ''; el.textContent = side === 'r' ? t('redMove') : side === 'b' ? t('blackMove') : ''; },
  status(t) { const el = $('status'); el.classList.remove('victory', 'prompt'); el.textContent = t; el.classList.toggle('show', !!t); },
  victory(t, sub, side) { const el = $('status'); el.innerHTML = `<span class="v ${side === 'b' ? 'b' : 'r'}">${esc(t)}</span><small>${esc(sub)}</small>`; el.classList.add('show', 'victory'); },
  flash(t) { ui.status(t); clearTimeout(ui._ft); ui._ft = setTimeout(() => { if ($('status').textContent === t) ui.status(''); }, 1800); },
  thinking(on) { if (on && game) $('turn').textContent = t(game.xq.turn === 'r' ? 'redThink' : 'blackThink'); },
  clearCaptured() { $('cap-r').innerHTML = ''; $('cap-b').innerHTML = ''; },
  addCaptured(p) {
    const glyph = { king: { r: '帥', b: '將' }, advisor: { r: '仕', b: '士' }, elephant: { r: '相', b: '象' }, horse: { r: '傌', b: '馬' }, chariot: { r: '俥', b: '車' }, cannon: { r: '炮', b: '砲' }, pawn: { r: '兵', b: '卒' } }[p.type][p.side];
    const d = document.createElement('div'); d.className = 'cap ' + p.side; d.textContent = glyph;
    $(p.side === 'r' ? 'cap-r' : 'cap-b').appendChild(d);
  },
};

// ---------------------------------------------------------------- boot
const manager = new THREE.LoadingManager();
let loaded = 0; const TOTAL = 17;
const bump = () => { loaded++; $('loadbar').style.width = Math.min(100, loaded / TOTAL * 100) + '%'; };
const factory = new PieceFactory(manager);
const sound = new Sound();
const shake = new Shake();
const dust = new Particles(scene, { max: 6000, color: 0x6d655c });
const sparks = new Particles(scene, { max: 1500, additive: true, color: 0xffa040 });
const debris = new Debris(scene, dust);
let world, game;

async function boot() {
  world = await buildWorld(scene, renderer, factory.loader, bump);
  applyBright();
  await factory.loadAll(bump);
  game = new Game({ scene, factory, sound, debris, dust, sparks, shake, ui, camera });
  game.fin = new Finale(game, world); game.fin.onCamera = finaleCamera;
  scene.traverse(o => { if (o.isLight) o.layers.enableAll(); });   // lights shine on the showcase layer too (same light set = no shader recompiles)
  // place pieces (hidden under the floor) so the first frame compiles shaders
  await game.newGame(false);
  for (const g of game.objs.values()) g.userData.body.position.y = -20;
  renderer.compile(scene, camera);
  await debris.prepare([...game.objs.values()], renderer, camera);
  $('loadbar').style.width = '100%';
  $('enter').disabled = false;
  game.onTurn = side => onTurn(side);
  $('enter').onclick = async () => {
    sound.init();
    $('loading').classList.add('hide');
    const room = new URLSearchParams(location.search).get('room');
    if (room) { setup.mode = 'online'; refreshMenu(); joinRoom(room); }
    openMenu();
  };
}
boot().catch(e => { console.error(e); document.querySelector('#loading .ls').textContent = 'Failed to load: ' + e.message; });

// ---------------------------------------------------------------- input: drag-look, scroll-rise, click
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let down = null, hoverId = null;
const touches = new Map();          // pointerId → {x, y} for pinch
let pinch = null, holdTimer = 0;
const specActive = () => rig.spec && !rig.spec.exiting;
canvas.addEventListener('pointerdown', e => {
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  if (touches.size === 2) {         // second finger: pinch instead of drag/tap
    const [a, b] = [...touches.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), rise: rig.rise, dist: specActive() ? rig.spec.dist : 0 };
    clearTimeout(holdTimer); down = null; return;
  }
  if (touches.size > 2) return;
  const S = specActive() ? rig.spec : null;
  const ov = !S && rig.view === 0;
  sway.idle = 0;
  down = { x: e.clientX, y: e.clientY, yaw: S ? S.yaw : ov ? rig.orbit : rig.yaw, pitch: S ? S.pitch : ov ? rig.tilt : rig.pitch, moved: false, spec: !!S, ov, lx: e.clientX, lt: performance.now() };
  if (S) { S.vy = 0; show.idle = 0; }
  // long-press a piece = spectate it (the touch version of hover + F)
  clearTimeout(holdTimer);
  if (e.pointerType !== 'mouse' && game) {
    const hit = pick(e), p = hit && hit.piece && game.xq.get(hit.x, hit.y);
    if (p) holdTimer = setTimeout(() => { if (down && !down.moved) { down.held = true; spectate(p.id); if (navigator.vibrate) navigator.vibrate(12); } }, 480);
  }
});
const endTouch = e => { touches.delete(e.pointerId); if (touches.size < 2) pinch = null; };
canvas.addEventListener('pointercancel', e => { endTouch(e); clearTimeout(holdTimer); down = null; canvas.classList.remove('dragging'); });
canvas.addEventListener('pointermove', e => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && touches.size === 2) {
    const [a, b] = [...touches.values()];
    const f = Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d);
    if (specActive()) { rig.spec.dist = specDist(pinch.dist / f); show.idle = 0; }
    else rig.rise = THREE.MathUtils.clamp(pinch.rise + (rig.view === 0 ? 1 : -1) * (f - 1) * 0.8, 0, 1);
    return;
  }
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.hypot(dx, dy) > (e.pointerType === 'mouse' ? 5 : 10)) { down.moved = true; clearTimeout(holdTimer); canvas.classList.add('dragging'); }
    if (down.moved) {
      if (down.spec && rig.spec) {
        const S = rig.spec, sens = S.iso ? 0.008 : 0.006;
        S.yaw = down.yaw - dx * sens; S.pitch = THREE.MathUtils.clamp(down.pitch + dy * 0.005, S.iso ? -0.3 : -0.15, S.iso ? 1.35 : 1.2);
        const now = performance.now(), dtm = Math.max(1, now - down.lt);           // remember the swipe speed for a gentle spin-on
        S.vy = THREE.MathUtils.lerp(S.vy, -(e.clientX - down.lx) * sens / (dtm / 1000), 0.5); down.lx = e.clientX; down.lt = now; show.idle = 0;
      } else if (down.ov) {               // overview: drag turns the board round its centre and tilts it
        stopSway();
        rig.orbit = down.yaw - dx * 0.006; rig.tilt = THREE.MathUtils.clamp(down.pitch + dy * 0.004, -0.4, 0.5);
      } else { rig.yaw = down.yaw + dx * 0.0035; rig.pitch = down.pitch - dy * 0.0035; }
    }
  } else if (game && !show.on) {
    const hit = pick(e);
    canvas.classList.toggle('pointing', !!hit);
    const p = hit && game.xq.get(hit.x, hit.y);
    hoverId = p && hit.piece ? p.id : null;
    if (hoverId) prefetchHi(`${p.side}_${p.type}`);
  }
});
canvas.addEventListener('pointerup', e => {
  endTouch(e); clearTimeout(holdTimer);
  canvas.classList.remove('dragging');
  if (down && !down.moved && !down.held && game && !(rig.spec && rig.spec.iso)) {
    const hit = pick(e);
    if (watchPick) { const p = hit && game.xq.get(hit.x, hit.y); if (p) { setWatchPick(false); spectate(p.id); } }   // a miss keeps waiting
    else if (hit) game.click(hit.x, hit.y);
  }
  if (down && down.spec && rig.spec && performance.now() - down.lt > 80) rig.spec.vy = 0;   // held still before letting go: no spin
  down = null;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  // trackpads: pinch arrives as ctrl+wheel; a sideways two-finger swipe turns the view
  const zoom = e.ctrlKey ? e.deltaY * 0.01 : e.deltaY * 0.0012;
  const side = !e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2;
  if (specActive()) {
    const S = rig.spec; show.idle = 0;
    if (side) S.yaw += e.deltaX * 0.004; else S.dist = specDist(S.dist * Math.exp(zoom));
  } else if (side && rig.view === 0) { stopSway(); rig.orbit += e.deltaX * 0.004; }
  else rig.rise = THREE.MathUtils.clamp(rig.rise + (rig.view === 0 ? -1 : 1) * zoom, 0, 1);
}, { passive: false });
addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  sway.idle = 0;
  if (k === 'v') { unspectate(); setView(rig.view + 1); }
  if (k === 'r' || k === 'home') { unspectate(); setView(0); }
  // arrows / + − : turn and zoom whatever is being looked at
  const turn = { arrowleft: -1, arrowright: 1 }[k], tip = { arrowup: -1, arrowdown: 1 }[k], zm = { '+': -1, '=': -1, '-': 1, '_': 1 }[k];
  if (turn || tip || zm) {
    e.preventDefault();
    if (specActive()) {
      const S = rig.spec; show.idle = 0;
      if (turn) S.vy = turn * 2.2;
      if (tip) S.pitch = THREE.MathUtils.clamp(S.pitch + tip * 0.12, S.iso ? -0.3 : -0.15, S.iso ? 1.35 : 1.2);
      if (zm) S.dist = specDist(S.dist * Math.exp(zm * 0.15));
    } else {
      if ((turn || tip) && rig.view === 0) stopSway();
      if (turn && rig.view === 0) rig.orbit += turn * 0.2;
      if (tip && rig.view === 0) rig.tilt = THREE.MathUtils.clamp(rig.tilt - tip * 0.08, -0.4, 0.5);
      if (zm) rig.rise = THREE.MathUtils.clamp(rig.rise + (rig.view === 0 ? -zm : zm) * 0.15, 0, 1);
    }
  }
  if (k === 'f') {
    const active = rig.spec && !rig.spec.exiting;
    if (hoverId && (!active || rig.spec.id !== hoverId)) spectate(hoverId);
    else if (active) unspectate();
    else if (game && game.selected) spectate(game.selected.p.id);
  }
  if (show.on && (k === '[' || k === ',')) stepPiece(-1);
  if (show.on && (k === ']' || k === '.')) stepPiece(1);
  if (k === 'escape') { if (watchPick) setWatchPick(false); if (rig.spec) unspectate(); else if (!$('menu').classList.contains('hide')) closeMenu(); }
});

const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function pick(e) {
  ndc.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  // pieces first (invisible colliders)
  const cols = [];
  for (const g of game.objs.values()) if (g.visible) cols.push(g.userData.collider);
  const hits = ray.intersectObjects(cols, false);
  if (hits.length) {
    const g = hits[0].object.parent;
    const x = Math.round(g.position.x / CELL + 4), y = Math.round(4.5 - g.position.z / CELL);
    return { x, y, piece: true };
  }
  const p = new THREE.Vector3();
  if (!ray.ray.intersectPlane(floor, p)) return null;
  const x = Math.round(p.x / CELL + 4), y = Math.round(4.5 - p.z / CELL);
  if (x < 0 || x > 8 || y < 0 || y > 9) return null;
  const c = boardToWorld(x, y);
  if (Math.hypot(c.x - p.x, c.z - p.z) > CELL * 0.48) return null;
  return { x, y };
}

// ---------------------------------------------------------------- game setup: modes, difficulty, rooms
const setup = { mode: 'ai', level: 3, side: 'r', swing: true, bright: [0.55, 1, 1.6].includes(Number(localStorage.getItem('xq-bright'))) ? Number(localStorage.getItem('xq-bright')) : 1 };
function applyBright() {
  if (world) world.bright = setup.bright;
  renderer.toneMappingExposure = 0.95 + 0.25 * setup.bright;
  try { localStorage.setItem('xq-bright', setup.bright); } catch {}
}
const levelName = l => t('lv' + l);
const sideName = s => t(s === 'r' ? 'redSide' : 'blackSide');
let net = null, room = null;     // room: { code, you, presence, result, rematch }

function segment(id, key, parse = v => v) {
  const el = $(id);
  el.querySelectorAll('button').forEach(b => b.onclick = () => { setup[key] = parse(b.dataset.v); refreshMenu(); });
}
segment('seg-mode', 'mode'); segment('seg-level', 'level', Number); segment('seg-side', 'side'); segment('seg-swing', 'swing', v => v === '1'); segment('seg-bright', 'bright', Number);
function refreshMenu() {
  const mark = (id, v) => $(id).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === String(v)));
  mark('seg-mode', setup.mode); mark('seg-level', setup.level); mark('seg-side', setup.side); mark('seg-swing', setup.swing ? 1 : 0); mark('seg-bright', setup.bright); applyBright();
  $('g-level').style.display = $('g-side').style.display = setup.mode === 'ai' ? '' : 'none';
  $('g-swing').style.display = setup.mode === 'local' ? '' : 'none';
  $('g-online').style.display = setup.mode === 'online' ? '' : 'none';
  $('btn-start').disabled = setup.mode === 'online' && !room;
  renderRoomInfo();
}
function openMenu() { refreshMenu(); $('menu').classList.remove('hide'); }
function closeMenu() { $('menu').classList.add('hide'); }
$('menu-close').onclick = closeMenu;
$('btn-mode').onclick = openMenu;

$('btn-start').onclick = async () => {
  sound.init(); closeMenu(); unspectate();
  if (TOUCH) setTimeout(() => $('hint').classList.add('fade'), 9000);
  if (!game || game.busy) return;
  game.mode = setup.mode; game.level = setup.level;
  if (setup.mode === 'ai') { leaveRoom(); game.humanSide = setup.side; setSide(setup.side); }
  else if (setup.mode === 'local') { leaveRoom(); game.humanSide = 'r'; setSide('r'); }
  else { game.humanSide = room.you === 'b' ? 'b' : 'r'; setSide(game.humanSide); }
  updateHud(); fitView(); restartSway();
  await game.newGame(true);
  if (setup.mode === 'online' && room) game.applyRoomState(room.moves || []);
  updateHud();
};

function onTurn(side) {
  if (game.mode === 'local' && setup.swing && !rig.spec) setSide(side);
  updateHud();
}

function updateHud() {
  if (!game) return;
  const on = game.mode === 'online';
  $('btn-undo').style.display = on ? 'none' : '';
  if (on && room) {
    const over = !!room.result || game.xq.isGameOver();
    $('btn-new').textContent = room.you === 'spectator' ? t('new') : over ? (room.rematch && room.rematch[room.you] ? t('waiting') : t('rematch')) : t('resignBtn');
    const opp = room.you === 'r' ? 'b' : 'r';
    const youTxt = room.you === 'spectator' ? t('spectating') : t('youPlay', sideName(room.you));
    const oppOn = room.presence && room.presence[opp];
    const conn = net && net.ws && net.ws.readyState === 1;
    $('netline').innerHTML = `${t('onlineLine', esc(room.code))} · ${youTxt}` + (room.you === 'spectator' ? '' : ` · ${t('opp')} <span class="${oppOn ? 'on' : 'off'}">${oppOn ? t('oppOn') : t('oppOff')}</span>`) +
      (room.presence && room.presence.watchers ? ` · ${t('watchers', Number(room.presence.watchers) | 0)}` : '') + (conn ? '' : ` · <span class="off">${t('reconnecting')}</span>`);
  } else {
    $('btn-new').textContent = t('new');
    $('netline').textContent = game.mode === 'ai' ? t('vsLine', levelName(game.level), sideName(game.humanSide)) : game.mode === 'local' ? t('localLine') : '';
  }
}

function renderRoomInfo() {
  const el = $('room-info');
  if (!room) { el.innerHTML = net ? t('connecting') : ''; return; }
  const opp = room.you === 'r' ? 'b' : 'r';
  const status = room.you === 'spectator' ? t('roomFull') : room.presence && room.presence[opp] ? t('oppReady') : t('waitOpp');
  el.innerHTML = `<span class="code">${esc(room.code)}</span><button id="btn-copy">${t('copyLink')}</button><div>${status}${room.you === 'spectator' ? '' : ' · ' + t('youPlay', sideName(room.you))}</div>`;
  $('btn-copy').onclick = async () => { try { await navigator.clipboard.writeText(net.link); $('btn-copy').textContent = t('copied'); } catch { prompt('Room link', net.link); } };
}

function joinRoom(code) {
  code = (code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) { $('room-info').textContent = t('badCode'); return; }
  leaveRoom();
  room = null;
  net = new Net({
    status: st => { renderRoomInfo(); updateHud(); if (st === 'open') net.send({ t: 'sync' }); },
    state: m => {
      const prev = room;
      room = { code: /^[A-Z0-9]{4,8}$/.test(m.code) ? m.code : code, you: m.you, presence: m.presence, result: m.result, rematch: m.rematch, moves: m.moves, game: m.game };
      if (game) game.online = { net, you: m.you, result: m.result, ready: true };
      history.replaceState(null, '', `?room=${room.code}`);
      refreshMenu();
      if (game && game.mode === 'online') {
        const newSide = m.you === 'b' ? 'b' : 'r';
        if (newSide !== game.humanSide) { game.humanSide = newSide; setSide(newSide); }
        game.applyRoomState(m.moves);
        // a resignation that happens while we're watching gets the full finale
        if (m.result && m.result.why === 'resign' && (m.result.winner === 'r' || m.result.winner === 'b') && prev && prev.game === m.game && !prev.result && game.fin) game.fin.run(m.result.winner, 'resign');
        else if (m.result && m.result.why === 'resign' && !game.fin.active) ui.status(t(m.result.winner === 'r' ? 'redWins' : 'blackWins'));
      }
      updateHud();
    },
    move: m => { if (room) { room.moves = (room.moves || []).concat([{ from: m.from, to: m.to }]); room.result = m.result; room.rematch = {}; if (game.online) game.online.result = m.result; } if (game && game.mode === 'online') game.remoteMove(m.from, m.to); updateHud(); },
    ack: m => { if (room) { room.result = m.result; room.rematch = {}; if (game.online) game.online.result = m.result; } updateHud(); },
    presence: m => { if (room) room.presence = m.presence; renderRoomInfo(); updateHud(); },
  });
  net.connect(code);
  renderRoomInfo();
}
function leaveRoom() {
  if (net) net.close();
  net = null; room = null;
  if (game) game.online = null;
  if (location.search.includes('room=')) history.replaceState(null, '', location.pathname);
}
$('btn-create').onclick = () => joinRoom(newRoomCode());
$('btn-join').onclick = () => joinRoom($('room-in').value);
$('room-in').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom($('room-in').value); });

let resignArm = 0;
$('btn-new').onclick = () => {
  sound.init();
  if (!game || game.busy) return;
  if (game.mode === 'online' && room) {
    if (room.you === 'spectator') return;
    const over = !!room.result || game.xq.isGameOver();
    if (over) { net.send({ t: 'rematch' }); room.rematch = { ...(room.rematch || {}), [room.you]: true }; updateHud(); }
    else if (resignArm) { clearTimeout(resignArm); resignArm = 0; net.send({ t: 'resign' }); }
    else { $('btn-new').textContent = t('confirmResign'); resignArm = setTimeout(() => { resignArm = 0; updateHud(); }, 2600); }
    return;
  }
  unspectate();
  restartSway();
  game.newGame(true);
};
$('btn-undo').onclick = () => game && game.undo();
$('btn-view').onclick = () => { unspectate(); setView(rig.view + 1); };
// Watch: with one of your pieces selected it shows that piece; otherwise the next tap on any piece (either side) shows it
function setWatchPick(on) {
  watchPick = on; $('btn-spec').classList.toggle('on', on);
  const msg = t(TOUCH ? 'pickWatchTouch' : 'pickWatch');
  if (on) { ui.status(msg); $('status').classList.add('prompt'); if (game) for (const p of game.xq.pieces()) prefetchHi(`${p.side}_${p.type}`); } else if ($('status').textContent === msg) ui.status('');
}
$('btn-spec').onclick = () => {
  if (rig.spec && !rig.spec.exiting) return unspectate();
  if (!game) return;
  if (watchPick) return setWatchPick(false);
  if (game.selected) return spectate(game.selected.p.id);
  setWatchPick(true);
};
// ‹ › in the showcase: walk through every piece still on the board, red then black
const TYPE_ORDER = ['king', 'advisor', 'elephant', 'horse', 'chariot', 'cannon', 'pawn'];
function stepPiece(dir) {
  const S = rig.spec; if (!S || !game) return;
  // one stop per kind of piece (red general, red advisor … black soldier), skipping kinds already captured
  const kinds = [], first = {};
  for (const p of game.xq.pieces().sort((a, b) => (a.side === b.side ? 0 : a.side === 'r' ? -1 : 1) || TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.x - b.x)) {
    const k = p.side + p.type; if (!(k in first)) { first[k] = p.id; kinds.push(k); }
  }
  const cur = game.objs.get(S.id)?.userData, i = cur ? kinds.indexOf(cur.side + cur.type) : -1; if (!kinds.length) return;
  spectate(first[kinds[(i + dir + kinds.length) % kinds.length]]);
}
const soundLabel = () => { $('btn-sound').textContent = t(sound.enabled ? 'soundOn' : 'soundOff'); };
$('btn-sound').onclick = () => { sound.init(); sound.setEnabled(!sound.enabled); soundLabel(); };
// ---- language: English by default; every visible string refreshes when it changes
function refreshLang() {
  applyStatic();
  $('hint').textContent = t(TOUCH ? 'hintTouch' : 'hint');
  soundLabel(); updateHud(); renderRoomInfo();
  $('seg-lang').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === getLang()));
  if (game) { if (!game.fin || !game.fin.active) ui.turn(game.busy ? game.xq.turn : game.xq.isGameOver() ? null : game.xq.turn); }
  specPanel();
}
onLang(refreshLang);
const toggleLang = () => setLang(getLang() === 'en' ? 'zh' : 'en');
$('btn-lang').onclick = toggleLang; $('enter-lang').onclick = toggleLang;
$('seg-lang').querySelectorAll('button').forEach(b => b.onclick = () => setLang(b.dataset.v));
refreshLang();

// ---------------------------------------------------------------- loop
addEventListener('resize', () => {
  fitView();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  world && world.setPixelRatio(renderer.getPixelRatio());
});
const clock = new THREE.Clock();
let tNow = 0;
// adaptive resolution: keep the frame rate up on modest GPUs
let fpsAcc = 0, fpsN = 0;
function adapt(raw) {
  fpsAcc += raw; fpsN++;
  if (fpsAcc < 2) return;
  const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
  const max = Math.min(window.devicePixelRatio, MAX_PR);
  let pr = pixelRatio;
  if (fps < 32 && pr > 0.6) pr = Math.max(0.6, pr - 0.15);
  else if (fps > 55 && pr < max) pr = Math.min(max, pr + 0.1);
  if (pr !== pixelRatio) { pixelRatio = pr; renderer.setPixelRatio(pr); composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight); }
}
function frame(raw, noAdapt) {
  if (!noAdapt) adapt(raw);
  const dt = Math.min(raw, 0.1); tNow += dt;
  shake.update(dt, tNow);
  updateCamera(dt, shake);
  updateShowcase(dt);
  shadowAge += dt;
  const moving = game && (game.tweens.length || (game.fin && game.fin.active) || game.objs.size === 0) || debris.chunks.some(c => c.age < 3.4);
  if (moving || shadowAge > 2) { renderer.shadowMap.needsUpdate = true; if (!moving) shadowAge = 0; }
  if (world) world.update(tNow, dt);
  if (game) game.update(Math.min(raw, 0.3), tNow);
  dust.update(dt); sparks.update(dt); debris.update(dt);
  if (game && game.fin) game.fin.update(dt);
  const s = innerHeight * renderer.getPixelRatio() * 0.5;
  dust.mat.uniforms.uScale.value = s; sparks.mat.uniforms.uScale.value = s;
  grade.uniforms.uTime.value = tNow;
  composer.render();
}
renderer.setAnimationLoop(() => { const d = clock.getDelta(); if (!window.__dbg || !window.__dbg.paused) frame(d); });
window.__game = () => game;
window.__rig = rig;
// debug: step the loop by hand (useful when the page is throttled in a background tab)
window.__dbg = { renderer, composer, scene, camera, get world() { return world; }, get game() { return game; }, rig, sway, paused: false, step(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) frame(dt, true); } };
