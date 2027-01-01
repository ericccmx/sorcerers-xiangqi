import * as THREE from 'three';
import { t } from './i18n.js';
import { Xiangqi } from './engine/xiangqi.js';
import { boardToWorld, CELL, TYPE } from './pieces.js';

const ease = {
  inOut: t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t,
};

// ---------------------------------------------------------------- floor markers
function markerMaterial(color, ring) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uRing: { value: ring ? 1 : 0 }, uAlpha: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; uniform float uTime; uniform vec3 uColor; uniform float uRing; uniform float uAlpha;
      void main(){ float d = length(vUv-0.5)*2.0;
        float pulse = 0.75+0.25*sin(uTime*3.0);
        float core = smoothstep(0.42,0.0,d)*0.9 + smoothstep(1.0,0.2,d)*0.25;
        float ring = smoothstep(0.08,0.0,abs(d-0.78)) + smoothstep(0.5,0.0,abs(d-0.78))*0.25;
        float a = mix(core, ring, uRing) * pulse * uAlpha * smoothstep(1.0,0.9,d);
        gl_FragColor = vec4(uColor*a*1.6, a); }`,
  });
}

export class Game {
  constructor(ctx) {
    Object.assign(this, ctx); // scene, factory, sound, debris, dust, sparks, shake, ui, camera
    this.xq = new Xiangqi();
    this.objs = new Map();          // piece id -> Group
    this.busy = false;
    this.mode = 'ai';               // 'ai' | 'local' | 'online'
    this.level = 3;                 // computer difficulty 1..5
    this.humanSide = 'r';           // my colour (ai / online)
    this.online = null;             // { net, you, result } while in a room
    this.remote = [];               // queued opponent moves (arrive while animating)
    this.onTurn = null;             // callback(side) after every completed move
    this.selected = null; this.markers = [];
    this.tweens = [];
    this.markerGroup = new THREE.Group(); this.scene.add(this.markerGroup);
    this.matMove = markerMaterial(0xffc767, false);
    this.matCap = markerMaterial(0xff3b2a, true);
    this.matSel = markerMaterial(0xffe2a0, true);
    this.matLast = markerMaterial(0x8fb0ff, true); this.matLast.uniforms.uAlpha.value = 0.35;
    this.matCheck = markerMaterial(0xff2010, true);
    this.disc = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.lastMarks = new THREE.Group(); this.scene.add(this.lastMarks);
    this.checkMark = new THREE.Mesh(this.disc, this.matCheck); this.checkMark.scale.setScalar(CELL * 1.25); this.checkMark.visible = false; this.scene.add(this.checkMark);
    this.worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });
    this.reqId = 0;
  }

  // ---------------------------------------------------------------- tween helper
  tween(dur, fn) {
    return new Promise(res => this.tweens.push({ t: 0, dur, fn, res }));
  }
  wait(s) { return this.tween(s, () => {}); }
  update(dt, t) {
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i]; tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur); tw.fn(k);
      if (k >= 1) { this.tweens.splice(i, 1); tw.res(); }
    }
    for (const m of [this.matMove, this.matCap, this.matSel, this.matLast, this.matCheck]) m.uniforms.uTime.value = t;
  }

  // ---------------------------------------------------------------- setup / sync
  async newGame(animate = true) {
    this.fin && this.fin.reset();
    this.busy = true;
    this.clearSelection();
    this.xq.reset();
    this.lastMarks.clear(); this.checkMark.visible = false;
    this.ui.clearCaptured(); this.ui.status('');
    const alive = new Set();
    const list = this.xq.pieces();
    for (const p of list) {
      alive.add(p.id);
      let g = this.objs.get(p.id);
      if (!g) { g = this.factory.build(p.side, p.type); g.userData.id = p.id; this.objs.set(p.id, g); this.scene.add(g); }
      g.visible = true;
      boardToWorld(p.x, p.y, g.position);
      g.rotation.y = g.userData.baseYaw;
      g.userData.body.position.set(0, 0, 0); g.userData.body.rotation.set(0, 0, 0);
    }
    for (const [id, g] of this.objs) if (!alive.has(id)) g.visible = false;
    if (animate) {
      // the stone army rises from beneath the flagstones, rank by rank
      for (const g of this.objs.values()) if (g.visible) g.userData.body.position.y = -g.userData.height - 0.5;
      const order = [...this.objs.values()].filter(g => g.visible).sort((a, b) => Math.abs(a.position.z) - Math.abs(b.position.z));
      const stop = this.sound.grind(1.2);
      const jobs = order.map((g, i) => this.wait(0.04 * i + Math.random() * 0.1).then(() => {
        for (let k = 0; k < 14; k++) this.dust.emit(new THREE.Vector3(g.position.x + (Math.random() - .5) * 2, 0.1, g.position.z + (Math.random() - .5) * 2), new THREE.Vector3((Math.random() - .5) * 2, 0.6, (Math.random() - .5) * 2), { life: 2.5, size: 1.1, grow: 1.6, alpha: 0.3 });
        const y0 = g.userData.body.position.y;
        return this.tween(1.6, k => { g.userData.body.position.y = y0 * (1 - ease.out(k)); this.shake.add(0.004); });
      }));
      await Promise.all(jobs);
      stop(); this.sound.thud(1); this.shake.add(0.35);
    }
    this.ui.turn(this.xq.turn);
    this.busy = false;
    this.maybeAI();
  }

  syncImmediate() {
    this.fin && this.fin.reset();
    const alive = new Set();
    for (const p of this.xq.pieces()) {
      alive.add(p.id);
      const g = this.objs.get(p.id); g.visible = true;
      boardToWorld(p.x, p.y, g.position); g.rotation.y = g.userData.baseYaw;
      g.userData.body.position.set(0, 0, 0); g.userData.body.rotation.set(0, 0, 0);
    }
    for (const [id, g] of this.objs) if (!alive.has(id)) g.visible = false;
    this.ui.clearCaptured();
    for (const m of this.xq.history()) if (m.captured) this.ui.addCaptured(m.captured);
    this.updateCheckMark();
  }

  // ---------------------------------------------------------------- input
  pieceAt(x, y) { return this.xq.get(x, y); }

  clearSelection() {
    this.selected = null;
    for (const m of this.markers) this.markerGroup.remove(m);
    this.markers = [];
  }

  select(x, y) {
    this.clearSelection();
    const p = this.xq.get(x, y);
    if (!p) return;
    this.selected = { x, y, p };
    this.sound.select();
    const sel = new THREE.Mesh(this.disc, this.matSel); sel.scale.setScalar(CELL * 1.05);
    boardToWorld(x, y, sel.position); sel.position.y = 0.03; this.markerGroup.add(sel); this.markers.push(sel);
    for (const mv of this.xq.legalMoves(x, y)) {
      const cap = !!this.xq.get(mv.x, mv.y);
      const m = new THREE.Mesh(this.disc, cap ? this.matCap : this.matMove);
      m.scale.setScalar(cap ? CELL * 1.15 : CELL * 0.55);
      boardToWorld(mv.x, mv.y, m.position); m.position.y = 0.035;
      m.userData.move = mv;
      this.markerGroup.add(m); this.markers.push(m);
    }
  }

  // click on an intersection (board coords)
  get vsAI() { return this.mode === 'ai'; }
  typeOf(id) { for (const p of this.xq.pieces()) if (p.id === id) return p.type; const g = this.objs.get(id); return g && g.userData.type; }

  canAct() {
    if (this.busy || this.xq.isGameOver()) return false;
    if (this.mode === 'ai') return this.xq.turn === this.humanSide;
    if (this.mode === 'online') return !!this.online && this.online.you === this.xq.turn && !this.online.result && this.online.ready;
    return true;
  }

  async click(x, y) {
    if (!this.canAct()) return;
    const p = this.xq.get(x, y);
    if (this.selected) {
      const legal = this.xq.legalMoves(this.selected.x, this.selected.y).some(m => m.x === x && m.y === y);
      if (legal) {
        const from = { x: this.selected.x, y: this.selected.y }; this.clearSelection();
        if (this.mode === 'online') this.online.net.send({ t: 'move', from, to: { x, y }, n: this.xq.history().length });
        await this.play(from, { x, y }); return;
      }
    }
    if (p && p.side === this.xq.turn) this.select(x, y); else this.clearSelection();
  }

  // ---------------------------------------------------------------- moves
  async play(from, to) {
    this.busy = true;
    const mover = this.xq.get(from.x, from.y);
    const victim = this.xq.get(to.x, to.y);
    const res = this.xq.move(from, to);
    if (!res) { this.busy = false; return; }
    await this.animate(mover, from, to, victim, res);
    this.lastMarks.clear();
    for (const s of [from, to]) { const m = new THREE.Mesh(this.disc, this.matLast); m.scale.setScalar(CELL * 0.95); boardToWorld(s.x, s.y, m.position); m.position.y = 0.025; this.lastMarks.add(m); }
    if (victim) this.ui.addCaptured(victim);
    this.updateCheckMark();
    const over = this.xq.isGameOver();
    if (over) {
      this.sound.check();
      this.ui.turn(null);
      if (over !== 'draw' && this.fin) await this.fin.run(over, res.checkmate ? 'mate' : 'stall', true);
      else this.ui.status(t(over === 'draw' ? 'draw' : over === 'r' ? 'redWins' : 'blackWins'));
    } else {
      if (res.check) { this.sound.check(); this.ui.flash(t('check')); this.shake.add(0.2); }
      this.ui.turn(this.xq.turn);
    }
    this.busy = false;
    this.onTurn && this.onTurn(this.xq.turn);
    if (this.remote.length) { const m = this.remote.shift(); this.play(m.from, m.to); return; }
    this.maybeAI();
  }

  // ---------------------------------------------------------------- online
  remoteMove(from, to) {
    if (this.busy) this.remote.push({ from, to });
    else this.play(from, to);
  }

  // authoritative state from the room: animate the last move if we are exactly one behind,
  // otherwise rebuild the position instantly
  applyRoomState(moves) {
    const hist = this.xq.history();
    const same = (a, b) => a.from.x === b.from.x && a.from.y === b.from.y && a.to.x === b.to.x && a.to.y === b.to.y;
    const prefix = hist.length <= moves.length && hist.every((m, i) => same(m, moves[i]));
    if (prefix && moves.length === hist.length) return;
    if (prefix && moves.length === hist.length + 1 && !this.busy) { this.play(moves[moves.length - 1].from, moves[moves.length - 1].to); return; }
    this.remote = []; this.reqId++;
    this.clearSelection();
    this.xq.reset();
    for (const m of moves) this.xq.move(m.from, m.to);
    this.syncImmediate();
    this.ui.clearCaptured();
    for (const h of this.xq.history()) if (h.captured) this.ui.addCaptured(h.captured);
    this.lastMarks.clear();
    const last = moves[moves.length - 1];
    if (last) for (const sq of [last.from, last.to]) { const m = new THREE.Mesh(this.disc, this.matLast); m.scale.setScalar(CELL * 0.95); boardToWorld(sq.x, sq.y, m.position); m.position.y = 0.025; this.lastMarks.add(m); }
    const over = this.xq.isGameOver();
    this.ui.turn(over ? null : this.xq.turn);
    this.ui.status(over ? t(over === 'draw' ? 'draw' : over === 'r' ? 'redWins' : 'blackWins') : '');
    this.onTurn && this.onTurn(this.xq.turn);
  }

  updateCheckMark() {
    const side = this.xq.turn;
    if (this.xq.inCheck(side)) {
      const k = this.xq.pieces().find(p => p.type === 'king' && p.side === side);
      boardToWorld(k.x, k.y, this.checkMark.position); this.checkMark.position.y = 0.04; this.checkMark.visible = true;
    } else this.checkMark.visible = false;
  }

  async animate(piece, from, to, victim, res) {
    const g = this.objs.get(piece.id);
    const body = g.userData.body;
    const A = boardToWorld(from.x, from.y), B = boardToWorld(to.x, to.y);
    const dir = B.clone().sub(A); const dist = dir.length(); dir.normalize();
    const type = piece.type;
    const jump = type === 'horse' || type === 'elephant' || (type === 'cannon' && victim);
    const weight = type === 'king' ? 1.3 : type === 'pawn' ? 0.8 : 1;
    // turn to face the direction of travel (heavy, deliberate)
    const yaw0 = g.userData.baseYaw;
    const faceYaw = Math.atan2(dir.x, dir.z);
    let dy = faceYaw - yaw0; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const turning = Math.abs(dy) > 0.2;
    if (turning) {
      const stop = this.sound.grind(0.5);
      await this.tween(0.45, k => { g.rotation.y = yaw0 + dy * ease.inOut(k); });
      stop();
    }
    // stop short of a victim, strike, shatter
    let end = B.clone();
    if (victim) end = B.clone().addScaledVector(dir, -Math.min(CELL * 0.62, dist * 0.5));
    const segLen = A.distanceTo(end);
    if (jump) {
      const H = type === 'cannon' ? 3.2 : 1.6;
      this.sound.grind(0.4)();
      await this.tween(0.25, k => { body.position.y = -0.18 * Math.sin(k * Math.PI / 2); });   // crouch
      await this.tween(0.75 + segLen * 0.04, k => {
        const e = ease.inOut(k);
        g.position.lerpVectors(A, end, e);
        body.position.y = 4 * H * e * (1 - e) - 0.18 * (1 - k);
        body.rotation.x = Math.sin(e * Math.PI) * 0.12;
      });
      body.rotation.x = 0; body.position.y = 0;
      this.impact(g.position, 0.9 * weight);
    } else {
      const stop = this.sound.grind(weight);
      let lastPuff = 0;
      await this.tween(0.5 + segLen / CELL * 0.32, k => {
        const e = ease.inOut(k);
        g.position.lerpVectors(A, end, e);
        body.position.y = Math.abs(Math.sin(k * Math.PI * Math.max(1, segLen / CELL) * 1.5)) * 0.05;
        body.rotation.z = Math.sin(k * Math.PI * 6) * 0.012;
        if (k - lastPuff > 0.06) { lastPuff = k; this.puff(g.position, dir, 3); }
        this.shake.add(0.0025 * weight);
      });
      body.rotation.z = 0; body.position.y = 0;
      stop(); this.sound.thud(0.5 * weight); this.shake.add(0.08 * weight);
    }
    if (victim) {
      const vg = this.objs.get(victim.id);
      // wind-up and strike
      await this.tween(0.32, k => { body.rotation.x = -0.18 * ease.out(k); body.position.addScaledVector(dir, 0); });
      await this.tween(0.13, k => { body.rotation.x = -0.18 + 0.45 * ease.in(k); });
      this.debris.shatter(vg, dir, victim.type === 'king' ? 1.4 : 1.0);
      for (let i = 0; i < 40; i++) this.sparks.emit(vg.position.clone().add(new THREE.Vector3(0, 1.5 + Math.random() * 2, 0)), dir.clone().multiplyScalar(4 + Math.random() * 6).add(new THREE.Vector3((Math.random() - .5) * 8, Math.random() * 6, (Math.random() - .5) * 8)), { life: 0.6 + Math.random() * 0.7, size: 0.08, grow: -0.5, alpha: 1, drag: 1.2, grav: 9 });
      this.sound.shatter(); this.shake.add(0.55);
      await this.tween(0.4, k => { body.rotation.x = 0.27 * (1 - ease.out(k)); });
      body.rotation.x = 0;
      await this.wait(0.35);
      const stop = this.sound.grind(weight * 0.8);
      const s0 = g.position.clone();
      await this.tween(0.65, k => { g.position.lerpVectors(s0, B, ease.inOut(k)); if (Math.random() < 0.3) this.puff(g.position, dir, 2); });
      stop(); this.sound.thud(0.5); this.shake.add(0.06);
    }
    // turn back to face the enemy
    if (turning) {
      const stop = this.sound.grind(0.5);
      const y1 = g.rotation.y;
      let back = yaw0 - y1; back = Math.atan2(Math.sin(back), Math.cos(back));
      await this.tween(0.45, k => { g.rotation.y = y1 + back * ease.inOut(k); });
      stop();
    }
    g.rotation.y = yaw0;
  }

  puff(p, dir, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.dust.emit(new THREE.Vector3(p.x + Math.cos(a) * 0.9, 0.1, p.z + Math.sin(a) * 0.9), new THREE.Vector3(Math.cos(a) * 0.6 - dir.x * 0.6, 0.35 + Math.random() * 0.4, Math.sin(a) * 0.6 - dir.z * 0.6), { life: 1.8 + Math.random(), size: 0.7, grow: 1.8, alpha: 0.22, drag: 1.4 });
    }
  }

  impact(p, s) {
    this.sound.thud(s); this.shake.add(0.35 * s);
    for (let i = 0; i < 50; i++) {
      const a = i / 50 * Math.PI * 2;
      this.dust.emit(new THREE.Vector3(p.x + Math.cos(a) * 0.8, 0.15, p.z + Math.sin(a) * 0.8), new THREE.Vector3(Math.cos(a) * (3 + Math.random() * 2), 0.3 + Math.random() * 0.6, Math.sin(a) * (3 + Math.random() * 2)), { life: 2.2, size: 0.8, grow: 2.2, alpha: 0.3, drag: 2.2 });
    }
  }

  // ---------------------------------------------------------------- AI
  maybeAI() {
    if (this.mode !== 'ai' || this.xq.isGameOver() || this.xq.turn === this.humanSide || this.busy) return;
    this.busy = true;
    this.ui.thinking(true);
    const id = ++this.reqId;
    const moves = this.xq.history().map(m => ({ from: m.from, to: m.to }));
    const t0 = performance.now();
    const onMsg = async e => {
      if (e.data.id !== id) return;
      this.worker.removeEventListener('message', onMsg);
      // never answer instantly: the stone general deliberates
      const wait = Math.max(0, 900 - (performance.now() - t0));
      await new Promise(r => setTimeout(r, wait));
      this.ui.thinking(false);
      this.busy = false;
      if (id !== this.reqId) return;
      if (e.data.from) await this.play(e.data.from, e.data.to);
    };
    this.worker.addEventListener('message', onMsg);
    this.worker.postMessage({ id, moves, level: this.level });
  }

  async undo() {
    if (this.busy || this.mode === 'online') return;
    this.clearSelection();
    this.reqId++;
    const n = this.mode === 'ai' ? (this.xq.turn === this.humanSide ? 2 : 1) : 1;
    for (let i = 0; i < n; i++) this.xq.undo();
    this.syncImmediate();
    this.lastMarks.clear();
    this.ui.status(''); this.ui.turn(this.xq.turn);
    this.onTurn && this.onTurn(this.xq.turn);
    this.maybeAI();
  }
}
