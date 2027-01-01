// Victory finale: the beaten general cracks and explodes, a shockwave rolls across the hall,
// every fire roars (blue ghost-fire when black wins), the beaten army bows and sinks into the floor,
// the victors stomp, and a shaft of light falls on the winning general.
import * as THREE from 'three';
import { t } from './i18n.js';

const SHOCK_FS = /* glsl */`
  uniform float uR, uAlpha; uniform vec3 uColor; varying vec2 vUv;
  void main(){
    float d = length(vUv - 0.5) * 2.0;
    float x = d - uR;
    float ring = smoothstep(0.014, 0.0, abs(x)) + smoothstep(0.06, 0.0, abs(x)) * 0.25 * step(x, 0.0);   // crisp front, soft trail inside
    float a = ring * uAlpha * smoothstep(1.0, 0.92, d);
    if (a < 0.002) discard;
    gl_FragColor = vec4(uColor * a * 1.3, a);
  }`;



export class Finale {
  constructor(game, world) {
    this.game = game; this.world = world;
    this.active = false; this.token = 0; this.saved = []; this.glow = 0; this.glowAt = new THREE.Vector3();
    this.onCamera = null;
    const scene = game.scene;
    // lights exist from the start (at zero) so switching them on never forces a shader recompile
    this.flash = new THREE.PointLight(0xff8a3a, 0, 42, 1.4);
    this.flash.position.set(0, -50, 0);
    scene.add(this.flash);
    this.aura = new THREE.SpotLight(0xffd59a, 0, 46, 0.2, 0.55, 1.1);
    this.aura.position.set(0, 30, 0);
    scene.add(this.aura); scene.add(this.aura.target);
    this.shockMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uR: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color(0xff9a4a) } },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: SHOCK_FS,
    });
    this.shock = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.shockMat);
    this.shock.position.y = 0.06; this.shock.scale.setScalar(60); this.shock.renderOrder = 12; this.shock.frustumCulled = false;
    scene.add(this.shock);
  }

  // tween that quietly stops if the finale is reset part-way (new game, undo, rematch)
  tw(dur, fn) { const tok = this.token; return this.game.tween(dur, k => { if (tok === this.token) fn(k); }); }
  live(tok) { return tok === this.token; }

  // fromMove: called from inside Game.play (already busy); otherwise wait for any animation to finish
  async run(winner, why = 'mate', fromMove = false) {
    const g = this.game;
    if (this.active) return;
    while (!fromMove && g.busy) { await g.wait(0.1); if (this.active) return; }
    this.active = true; g.busy = true;
    const tok = ++this.token;
    const loser = winner === 'r' ? 'b' : 'r', ghost = winner === 'b' ? 1 : 0;
    const pieces = g.xq.pieces();
    const lkP = pieces.find(p => p.type === 'king' && p.side === loser), wkP = pieces.find(p => p.type === 'king' && p.side === winner);
    const kg = g.objs.get(lkP.id), wk = g.objs.get(wkP.id);
    const fx = this.world.fx || { surge: 0, ghost: 0 };
    const hot = new THREE.Color(ghost ? 0x3f74ff : 0xff3a08);
    g.ui.turn(null); g.ui.status('');
    this.onCamera && this.onCamera('focus', lkP.id);
    await g.wait(1.0); if (!this.live(tok)) return;

    // 1. the beaten general trembles and glows from the cracks
    const mats = [];
    kg.traverse(o => {
      if (!o.isMesh || o.userData.collider || !o.material) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      const cl = list.map(m => { const c = m.clone(); if (c.emissive) { c.emissive.copy(hot); c.emissiveIntensity = 0; mats.push(c); } return c; });
      this.saved.push([o, o.material]);
      o.material = Array.isArray(o.material) ? cl : cl[0];
    });
    const body = kg.userData.body, base = kg.position.clone(), h = kg.userData.height;
    this.flash.color.copy(hot); this.flash.position.set(base.x, 1.4, base.z);
    this.shockMat.uniforms.uColor.value.copy(ghost ? new THREE.Color(0x7fb0ff) : new THREE.Color(0xffa04a));
    this.shock.position.x = base.x; this.shock.position.z = base.z;
    const stopRumble = g.sound.grind(1.8);
    g.sound.gong(41, 0.7, 8);
    const spark = (p, v, o) => g.sparks.emit(p, v, o);
    await this.tw(2.3, k => {
      const a = k * k;
      body.position.set((Math.random() - 0.5) * 0.14 * a, 0.25 * a, (Math.random() - 0.5) * 0.14 * a);
      body.rotation.z = (Math.random() - 0.5) * 0.05 * a;
      for (const m of mats) m.emissiveIntensity = 1.5 * a * (0.6 + 0.4 * Math.random());
      this.flash.intensity = 160 * a;
      fx.surge = 0.5 * k; fx.ghost = ghost * k;
      g.shake.add(0.012 * a);
      if (Math.random() < 0.7 * a) {
        const an = Math.random() * Math.PI * 2;
        spark(new THREE.Vector3(base.x + Math.cos(an) * 0.6, Math.random() * h, base.z + Math.sin(an) * 0.6),
          new THREE.Vector3(Math.cos(an) * 1.5, 2 + Math.random() * 3, Math.sin(an) * 1.5), { life: 0.5 + Math.random() * 0.5, size: 0.06, grow: -0.5, alpha: 1, drag: 1, grav: 4 });
      }
    });
    stopRumble();
    if (!this.live(tok)) return;

    // 2. it bursts
    body.position.set(0, 0.25, 0); body.rotation.z = 0;
    g.debris.shatter(kg, new THREE.Vector3(0, 0.8, 0), 2.3);
    for (let i = 0; i < 260; i++) {
      const an = Math.random() * Math.PI * 2, up = Math.random();
      spark(new THREE.Vector3(base.x, 0.5 + Math.random() * h, base.z),
        new THREE.Vector3(Math.cos(an) * (5 + Math.random() * 14), up * 12, Math.sin(an) * (5 + Math.random() * 14)),
        { life: 0.7 + Math.random() * 1.3, size: 0.07 + Math.random() * 0.07, grow: -0.4, alpha: 1, drag: 1.1, grav: 8 });
    }
    for (let i = 0; i < 120; i++) {
      const an = Math.random() * Math.PI * 2;
      this.world.embers && this.world.embers.emit(new THREE.Vector3(base.x, 1 + Math.random() * h, base.z),
        new THREE.Vector3(Math.cos(an) * (1 + Math.random() * 4), 2 + Math.random() * 6, Math.sin(an) * (1 + Math.random() * 4)),
        { life: 2.5 + Math.random() * 3, size: 0.06 + Math.random() * 0.08, grow: -0.4, alpha: 1, drag: 0.6, grav: -1.4 });
    }
    g.sound.shatter(); g.sound.thud(2.2); g.sound.gong(55, 0.95, 10);
    setTimeout(() => this.live(tok) && g.sound.shatter(), 140);
    setTimeout(() => this.live(tok) && g.sound.gong(82.4, 0.5, 8), 900);
    g.shake.add(1.4);
    fx.surge = 1;
    this.tw(1.8, k => {                                     // flash + shockwave
      this.flash.intensity = 380 * Math.pow(Math.max(0, 1 - k * 1.8), 2);
      this.shockMat.uniforms.uR.value = Math.pow(k, 0.6);
      this.shockMat.uniforms.uAlpha.value = 0.9 * (1 - k);
    }).then(() => { if (this.live(tok)) { this.flash.intensity = 0; this.shockMat.uniforms.uAlpha.value = 0; } });

    // 3. camera turns to the victor; the beaten army bows and sinks into the floor
    this.onCamera && this.onCamera('army');
    g.wait(3.3).then(() => this.live(tok) && this.onCamera && this.onCamera('victory', wkP.id));
    const fallen = pieces.filter(p => p.side === loser && p.type !== 'king').map(p => g.objs.get(p.id)).filter(o => o && o.visible);
    const jobs = fallen.map((o, i) => {
      const delay = 0.35 + o.position.distanceTo(base) / 2.6 * 0.12 + Math.random() * 0.1;
      return g.wait(delay).then(async () => {
        if (!this.live(tok)) return;
        const b = o.userData.body, hh = o.userData.height;
        await this.tw(0.45, k => { b.rotation.x = 0.32 * Math.sin(k * Math.PI / 2); b.position.y = -0.25 * k; });
        if (i % 3 === 0) g.sound.thud(0.5);
        let puff = 0;
        await this.tw(1.5, k => {
          b.position.y = -0.25 - (hh + 0.6) * k * k;
          b.rotation.z = Math.sin(k * 30 + i) * 0.02 * (1 - k);
          if (k - puff > 0.08) {
            puff = k;
            for (let n = 0; n < 4; n++) g.dust.emit(new THREE.Vector3(o.position.x + (Math.random() - 0.5) * 2, 0.1, o.position.z + (Math.random() - 0.5) * 2),
              new THREE.Vector3((Math.random() - 0.5) * 1.5, 0.5 + Math.random(), (Math.random() - 0.5) * 1.5), { life: 2.2, size: 1, grow: 1.6, alpha: 0.3 });
          }
          g.shake.add(0.002);
        });
        if (this.live(tok)) o.visible = false;
      });
    });

    // 4. the victors stomp twice; light falls on their general
    const winners = pieces.filter(p => p.side === winner).map(p => g.objs.get(p.id)).filter(o => o && o.visible);
    const stomp = g.wait(4.0).then(async () => {
      for (let n = 0; n < 2 && this.live(tok); n++) {
        await this.tw(0.42, k => { const y = Math.sin(k * Math.PI) * 0.45; for (const o of winners) o.userData.body.position.y = y; });
        if (!this.live(tok)) return;
        g.sound.thud(1.3); g.shake.add(0.3);
        for (const o of winners) for (let d = 0; d < 5; d++) g.dust.emit(new THREE.Vector3(o.position.x + (Math.random() - 0.5) * 1.8, 0.1, o.position.z + (Math.random() - 0.5) * 1.8),
          new THREE.Vector3((Math.random() - 0.5) * 3, 0.4, (Math.random() - 0.5) * 3), { life: 1.8, size: 0.9, grow: 1.8, alpha: 0.25 });
        await g.wait(0.18);
      }
    });
    await g.wait(0); // (keeps ordering explicit)
    this.aura.color.set(ghost ? 0xa9c4ff : 0xffd08a);
    this.aura.position.set(wk.position.x, 30, wk.position.z); this.aura.target.position.copy(wk.position); this.aura.target.updateMatrixWorld();
    this.glowAt.copy(wk.position); this.glowH = wk.userData.height;
    g.wait(3.2).then(() => this.tw(2.5, k => { this.aura.intensity = 1000 * k; this.glow = k; }));
    g.wait(3.5).then(() => {
      if (!this.live(tok)) return;
      g.ui.victory(t(winner === 'r' ? 'redWins' : 'blackWins'), t(why) || '', winner);
      g.sound.gong(110, 0.5, 7); setTimeout(() => this.live(tok) && g.sound.gong(146.8, 0.35, 6), 260);
    });

    await Promise.all([...jobs, stomp]);
    if (!this.live(tok)) return;
    await this.tw(3.5, k => { fx.surge = 1 - 0.7 * k; });
    g.busy = false;
  }

  // continuous effects while the finale scene holds
  update(dt) {
    if (!this.active || this.glow <= 0 || !this.world.embers) return;
    this.acc = (this.acc || 0) + dt * 30 * this.glow;
    while (this.acc > 1) {
      this.acc--;
      const a = Math.random() * Math.PI * 2, r = 0.6 + Math.random() * 1.6;
      this.world.embers.emit(new THREE.Vector3(this.glowAt.x + Math.cos(a) * r, Math.random() * 0.5, this.glowAt.z + Math.sin(a) * r),
        new THREE.Vector3(-Math.sin(a) * 0.6, 0.8 + Math.random() * 1.6, Math.cos(a) * 0.6), { life: 2.5 + Math.random() * 2, size: 0.04 + Math.random() * 0.05, grow: -0.3, alpha: 0.9, drag: 0.3, grav: -0.4 });
    }
  }

  reset() {
    if (!this.active && !this.saved.length) return;
    this.token++;
    for (const [o, m] of this.saved) o.material = m;
    this.saved = [];
    this.flash.intensity = 0; this.aura.intensity = 0; this.shockMat.uniforms.uAlpha.value = 0; this.glow = 0;
    if (this.world.fx) { this.world.fx.surge = 0; this.world.fx.ghost = 0; }
    this.active = false;
    this.game.ui.status('');
    this.onCamera && this.onCamera('end');
  }
}
