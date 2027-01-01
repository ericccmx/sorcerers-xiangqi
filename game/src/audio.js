// Procedural soundscape: stone grinding, heavy impacts, shattering, bronze gongs, wind & fire.
export class Sound {
  constructor() {
    this.ctx = null;
    // remembered per device; ?mute in the URL forces silence (handy for testing)
    let saved = null; try { saved = localStorage.getItem('xq-sound'); } catch {}
    this.enabled = !new URLSearchParams(location.search).has('mute') && saved !== '0';
  }

  init() {
    if (this.ctx) return;
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = this.enabled ? 0.8 : 0;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4;
    // simple stone-hall reverb
    this.verb = ctx.createConvolver(); this.verb.buffer = this._impulse(3.2, 2.4);
    const wet = ctx.createGain(); wet.gain.value = 0.32;
    this.master.connect(comp); this.master.connect(this.verb); this.verb.connect(wet); wet.connect(comp);
    comp.connect(ctx.destination);
    const len = ctx.sampleRate * 3; const b = ctx.createBuffer(1, len, ctx.sampleRate); const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; d[i] = w; }
    this.noise = b;
    const bl = ctx.createBuffer(1, len, ctx.sampleRate); const dl = bl.getChannelData(0);
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; dl[i] = last * 3.5; }
    this.brown = bl;
    this._ambience();
  }

  _impulse(sec, decay) {
    const ctx = this.ctx, n = ctx.sampleRate * sec, b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
    return b;
  }

  setEnabled(on) { this.enabled = on; try { localStorage.setItem('xq-sound', on ? '1' : '0'); } catch {} if (this.master) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.1); }

  _src(buf, loop = false) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; s.loopStart = Math.random(); return s; }

  _ambience() {
    const ctx = this.ctx;
    // wind
    const w = this._src(this.brown, true); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 300; bp.Q.value = 0.6;
    const g = ctx.createGain(); g.gain.value = 0.18;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 160; lfo.connect(lg); lg.connect(bp.frequency);
    w.connect(bp); bp.connect(g); g.connect(this.master); w.start(); lfo.start();
    // fire crackle
    const crack = () => {
      if (!this.ctx) return;
      const t = ctx.currentTime;
      if (this.enabled) {
        const s = this._src(this.noise); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1500 + Math.random() * 3000;
        const e = ctx.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.03 + Math.random() * 0.05, t + 0.004); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.05);
        s.connect(f); f.connect(e); e.connect(this.master); s.start(t, Math.random() * 2, 0.1);
      }
      setTimeout(crack, 40 + Math.random() * 380);
    };
    crack();
    // low fire roar
    const r = this._src(this.brown, true); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const rg = ctx.createGain(); rg.gain.value = 0.06; r.connect(lp); lp.connect(rg); rg.connect(this.master); r.start();
  }

  // heavy stone grinding while a piece slides; returns stop()
  grind(weight = 1) {
    if (!this.ctx) return () => {};
    const ctx = this.ctx, t = ctx.currentTime;
    const s = this._src(this.brown, true);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260 + 120 / weight; f.Q.value = 3;
    const s2 = this._src(this.noise, true); const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 900; f2.Q.value = 1.2;
    const g2 = ctx.createGain(); g2.gain.value = 0.05;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * weight, t + 0.25);
    const am = ctx.createOscillator(); am.frequency.value = 9; const ag = ctx.createGain(); ag.gain.value = 0.25; am.connect(ag); ag.connect(g.gain);
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 38; const sg = ctx.createGain(); sg.gain.value = 0.25;
    s.connect(f); f.connect(g); s2.connect(f2); f2.connect(g2); g2.connect(g); sub.connect(sg); sg.connect(g); g.connect(this.master);
    s.start(); s2.start(); am.start(); sub.start();
    return () => {
      const t2 = ctx.currentTime;
      g.gain.cancelScheduledValues(t2); g.gain.setValueAtTime(g.gain.value, t2); g.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.35);
      for (const n of [s, s2, am, sub]) n.stop(t2 + 0.4);
    };
  }

  thud(strength = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.5);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1.2 * strength, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 1);
    const n = this._src(this.brown); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.9 * strength, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    n.connect(f); f.connect(ng); ng.connect(this.master); n.start(t, 0, 0.6);
  }

  shatter() {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    this.thud(1.4);
    for (let i = 0; i < 26; i++) {
      const t = t0 + Math.random() * 0.12 + (i > 14 ? 0.15 + Math.random() * 1.4 : 0);
      const s = this._src(this.noise); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600 + Math.random() * 3500; f.Q.value = 2 + Math.random() * 6;
      const g = ctx.createGain(); const a = i > 14 ? 0.12 + Math.random() * 0.15 : 0.5 + Math.random() * 0.5;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05 + Math.random() * 0.25);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 2, 0.4);
    }
  }

  // bronze gong / bell (inharmonic partials)
  gong(base = 110, amp = 0.5, dur = 4) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const parts = [1, 1.47, 2.09, 2.56, 3.18, 4.1];
    parts.forEach((p, i) => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(base * p, t);
      o.frequency.exponentialRampToValueAtTime(base * p * 0.985, t + dur);
      const g = ctx.createGain(); const a = amp / (1 + i * 0.8);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.01 + i * 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur / (1 + i * 0.3));
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur);
    });
  }
  select() { this.gong(392, 0.08, 1.4); }
  check() { this.gong(73, 0.7, 6); setTimeout(() => this.gong(110, 0.35, 4), 120); }
  rise() { this.thud(0.6); }
}
