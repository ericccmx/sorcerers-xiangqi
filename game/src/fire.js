import * as THREE from 'three';

// ---------------------------------------------------------------------------------------------
// Real-time fire: a 2D Eulerian fluid solver on the GPU (semi-Lagrangian advection, buoyancy,
// vorticity confinement, Jacobi pressure projection).  The dye field carries temperature (R),
// soot/smoke (G) and fuel (B).  Fuel burns into heat, heat rises and cools into smoke, and the
// result is shaded with a blackbody ramp on camera-facing (cylindrical) billboards.
// ---------------------------------------------------------------------------------------------

const VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const NOISE = /* glsl */`
  float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }`;

const SHADERS = {
  advect: /* glsl */`
    uniform sampler2D uVel, uSrc; uniform vec2 uTexel; uniform float uDt; uniform vec4 uDecay; varying vec2 vUv;
    void main(){
      vec2 v = texture2D(uVel, vUv).xy;
      vec2 p = vUv - uDt * v * uTexel;
      // open boundaries: nothing flows in from outside the grid (clamped sampling used to trap smoke and
      // velocity in the top rows, which built up into a downdraught that snuffed the fire after a few seconds)
      vec2 q = step(vec2(0.0), p) * step(p, vec2(1.0));
      gl_FragColor = texture2D(uSrc, p) * uDecay * (q.x * q.y);
    }`,
  // combustion + sources: fuel is fed through a turbulent bed, burns into heat, heat cools into soot
  react: /* glsl */`
    uniform sampler2D uDye; uniform float uDt, uTime, uFeed; uniform vec4 uSrc[4]; uniform int uN; varying vec2 vUv;
    ${NOISE}
    void main(){
      vec4 d = texture2D(uDye, vUv);
      for (int i = 0; i < 4; i++) {
        if (i >= uN) break;
        vec4 s = uSrc[i];                       // x centre, half width, bed height, phase
        float dx = (vUv.x - s.x) / s.y;
        float bed = exp(-dx*dx*1.6) * smoothstep(s.z, 0.0, vUv.y);
        float n1 = noise(vec2(vUv.x*22.0 + s.w*7.0, uTime*3.1 + s.w));
        float lobes = 0.5 + 0.5 * sin(dx * 7.0 + noise(vec2(uTime*0.7, s.w)) * 6.0);   // several tongues
        d.b += bed * (0.3 + 1.9 * n1 * lobes) * uFeed * uDt * 18.0;
      }
      float burn = min(d.b, d.b * 2.6 * uDt);       // burn rate: fuel keeps burning as it rises
      d.b -= burn;
      d.r += burn * 1.25;                            // heat release
      d.g += d.r * uDt * 0.42;                        // soot from cooling gas
      d.r = min(d.r, 1.7); d.g = min(d.g, 1.5);
      d *= smoothstep(1.0, 0.93, vUv.y);             // smoke and heat leave through the top of the grid
      gl_FragColor = d;
    }`,
  curl: /* glsl */`
    uniform sampler2D uVel; uniform vec2 uTexel; varying vec2 vUv;
    void main(){
      float L = texture2D(uVel, vUv - vec2(uTexel.x, 0)).y, R = texture2D(uVel, vUv + vec2(uTexel.x, 0)).y;
      float B = texture2D(uVel, vUv - vec2(0, uTexel.y)).x, T = texture2D(uVel, vUv + vec2(0, uTexel.y)).x;
      gl_FragColor = vec4(0.5 * (R - L - T + B), 0, 0, 1);
    }`,
  force: /* glsl */`
    uniform sampler2D uVel, uDye, uCurl; uniform vec2 uTexel; uniform float uDt, uTime, uBuoy, uVort, uTurb; varying vec2 vUv;
    ${NOISE}
    void main(){
      vec2 v = texture2D(uVel, vUv).xy;
      vec4 d = texture2D(uDye, vUv);
      float cL = texture2D(uCurl, vUv - vec2(uTexel.x, 0)).x, cR = texture2D(uCurl, vUv + vec2(uTexel.x, 0)).x;
      float cB = texture2D(uCurl, vUv - vec2(0, uTexel.y)).x, cT = texture2D(uCurl, vUv + vec2(0, uTexel.y)).x;
      float c = texture2D(uCurl, vUv).x;
      vec2 f = 0.5 * vec2(abs(cT) - abs(cB), abs(cR) - abs(cL));
      f = f / (length(f) + 1e-4) * uVort * c * vec2(1.0, -1.0);
      v += f * uDt;
      v.y += (d.r * uBuoy - d.g * 6.0) * uDt;                       // hot gas rises, soot sinks a little
      float n = (noise(vUv * vec2(13.0, 17.0) + vec2(0.0, -uTime * 2.3)) - 0.5) + 0.6 * (noise(vUv * vec2(29.0, 31.0) + vec2(uTime * 0.7, -uTime * 3.9)) - 0.5);
      v.x += n * uTurb * d.r * uDt;                                   // ambient draughts
      v *= 1.0 - smoothstep(0.985, 1.0, abs(vUv.x - 0.5) * 2.0);      // soft side walls
      gl_FragColor = vec4(v, 0, 1);
    }`,
  div: /* glsl */`
    uniform sampler2D uVel; uniform vec2 uTexel; varying vec2 vUv;
    void main(){
      float L = texture2D(uVel, vUv - vec2(uTexel.x, 0)).x, R = texture2D(uVel, vUv + vec2(uTexel.x, 0)).x;
      float B = texture2D(uVel, vUv - vec2(0, uTexel.y)).y, T = texture2D(uVel, vUv + vec2(0, uTexel.y)).y;
      if (vUv.y - uTexel.y < 0.0) B = -texture2D(uVel, vUv).y;       // closed floor
      gl_FragColor = vec4(0.5 * (R - L + T - B), 0, 0, 1);
    }`,
  jacobi: /* glsl */`
    uniform sampler2D uP, uDiv; uniform vec2 uTexel; varying vec2 vUv;
    void main(){
      float L = texture2D(uP, vUv - vec2(uTexel.x, 0)).x, R = texture2D(uP, vUv + vec2(uTexel.x, 0)).x;
      float B = texture2D(uP, vUv - vec2(0, uTexel.y)).x, T = texture2D(uP, vUv + vec2(0, uTexel.y)).x;
      if (vUv.y + uTexel.y > 1.0) T = 0.0;                             // open top
      gl_FragColor = vec4(0.25 * (L + R + B + T - texture2D(uDiv, vUv).x), 0, 0, 1);
    }`,
  grad: /* glsl */`
    uniform sampler2D uP, uVel; uniform vec2 uTexel; varying vec2 vUv;
    void main(){
      float L = texture2D(uP, vUv - vec2(uTexel.x, 0)).x, R = texture2D(uP, vUv + vec2(uTexel.x, 0)).x;
      float B = texture2D(uP, vUv - vec2(0, uTexel.y)).x, T = texture2D(uP, vUv + vec2(0, uTexel.y)).x;
      if (vUv.y + uTexel.y > 1.0) T = 0.0;
      vec2 v = texture2D(uVel, vUv).xy - 0.5 * vec2(R - L, T - B);
      gl_FragColor = vec4(v, 0, 1);
    }`,
};

export class FireSim {
  constructor(renderer, { w = 96, h = 192, sources = [[0.5, 0.2, 0.07, 0]], buoy = 260, vort = 28, turb = 160, iters = 16, feed = 1, cool = 0.95 } = {}) {
    this.cool = cool;
    this.r = renderer; this.w = w; this.h = h; this.iters = iters;
    const opt = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false };
    const rt = () => new THREE.WebGLRenderTarget(w, h, opt);
    const dbl = () => ({ read: rt(), write: rt(), swap() { const t = this.read; this.read = this.write; this.write = t; } });
    this.vel = dbl(); this.dye = dbl(); this.prs = dbl(); this.divRT = rt(); this.curlRT = rt();
    this.scene = new THREE.Scene(); this.cam = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
    const texel = new THREE.Vector2(1 / w, 1 / h);
    const mk = (fs, u) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, depthTest: false, depthWrite: false,
      uniforms: Object.assign({ uTexel: { value: texel } }, u) });
    const src = sources.map(s => new THREE.Vector4(...s));
    while (src.length < 4) src.push(new THREE.Vector4());
    this.m = {
      advect: mk(SHADERS.advect, { uVel: { value: null }, uSrc: { value: null }, uDt: { value: 0 }, uDecay: { value: new THREE.Vector4(1, 1, 1, 1) } }),
      react: mk(SHADERS.react, { uDye: { value: null }, uDt: { value: 0 }, uTime: { value: 0 }, uFeed: { value: feed }, uSrc: { value: src }, uN: { value: sources.length } }),
      curl: mk(SHADERS.curl, { uVel: { value: null } }),
      force: mk(SHADERS.force, { uVel: { value: null }, uDye: { value: null }, uCurl: { value: null }, uDt: { value: 0 }, uTime: { value: 0 }, uBuoy: { value: buoy }, uVort: { value: vort }, uTurb: { value: turb } }),
      div: mk(SHADERS.div, { uVel: { value: null } }),
      jacobi: mk(SHADERS.jacobi, { uP: { value: null }, uDiv: { value: null } }),
      grad: mk(SHADERS.grad, { uP: { value: null }, uVel: { value: null } }),
    };
    this.acc = 0; this.t = Math.random() * 100;
    this.feed = feed;
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.scene, this.cam);
  }

  step(dt) {
    const m = this.m; this.t += dt;
    // velocity
    m.advect.uniforms.uVel.value = this.vel.read.texture; m.advect.uniforms.uSrc.value = this.vel.read.texture;
    m.advect.uniforms.uDt.value = dt; m.advect.uniforms.uDecay.value.set(Math.exp(-dt * 0.4), Math.exp(-dt * 0.4), 1, 1);
    this.pass(m.advect, this.vel.write); this.vel.swap();
    // dye: temperature cools fast, soot lingers, fuel is consumed in react
    m.advect.uniforms.uVel.value = this.vel.read.texture; m.advect.uniforms.uSrc.value = this.dye.read.texture;
    m.advect.uniforms.uDecay.value.set(Math.exp(-dt * this.cool), Math.exp(-dt * 0.5), Math.exp(-dt * 0.8), 1);
    this.pass(m.advect, this.dye.write); this.dye.swap();
    m.react.uniforms.uDye.value = this.dye.read.texture; m.react.uniforms.uDt.value = dt; m.react.uniforms.uTime.value = this.t;
    m.react.uniforms.uFeed.value = this.feed;
    this.pass(m.react, this.dye.write); this.dye.swap();
    // forces
    m.curl.uniforms.uVel.value = this.vel.read.texture; this.pass(m.curl, this.curlRT);
    Object.assign(m.force.uniforms.uVel, { value: this.vel.read.texture });
    m.force.uniforms.uDye.value = this.dye.read.texture; m.force.uniforms.uCurl.value = this.curlRT.texture;
    m.force.uniforms.uDt.value = dt; m.force.uniforms.uTime.value = this.t;
    this.pass(m.force, this.vel.write); this.vel.swap();
    // projection
    m.div.uniforms.uVel.value = this.vel.read.texture; this.pass(m.div, this.divRT);
    m.jacobi.uniforms.uDiv.value = this.divRT.texture;
    for (let i = 0; i < this.iters; i++) {
      m.jacobi.uniforms.uP.value = this.prs.read.texture; this.pass(m.jacobi, this.prs.write); this.prs.swap();
    }
    m.grad.uniforms.uP.value = this.prs.read.texture; m.grad.uniforms.uVel.value = this.vel.read.texture;
    this.pass(m.grad, this.vel.write); this.vel.swap();
  }

  // fixed-rate stepping so the look is frame-rate independent
  update(dt, hz = 45) {
    const prev = this.r.getRenderTarget();
    const ac = this.r.autoClear; this.r.autoClear = false;
    this.acc = Math.min(this.acc + dt, 3 / hz);
    while (this.acc >= 1 / hz) { this.step(1 / hz); this.acc -= 1 / hz; }
    this.r.autoClear = ac;
    this.r.setRenderTarget(prev);
  }

  get texture() { return this.dye.read.texture; }
}

// ---------------------------------------------------------------- billboard shading
const FLAME_VS = /* glsl */`
  uniform vec2 uSize; varying vec2 vUv;
  void main(){
    vUv = uv;
    vec3 o = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec3 toC = cameraPosition - o; toC.y = 0.0;
    vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), toC));
    vec3 p = o + r * position.x * uSize.x + vec3(0.0, 1.0, 0.0) * position.y * uSize.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;
const FLAME_FS = /* glsl */`
  uniform sampler2D uDye; uniform float uIntensity, uFlip, uGhost; uniform vec4 uRect; varying vec2 vUv;
  vec3 blackbody(float t){
    vec3 c = vec3(0.35, 0.025, 0.002) * smoothstep(0.03, 0.2, t);
    c = mix(c, vec3(0.95, 0.13, 0.01), smoothstep(0.15, 0.5, t));
    c = mix(c, vec3(1.0, 0.32, 0.03), smoothstep(0.45, 0.95, t));
    c = mix(c, vec3(1.0, 0.55, 0.14), smoothstep(0.95, 1.4, t));
    c = mix(c, vec3(1.0, 0.8, 0.5), smoothstep(1.4, 1.75, t));
    return c;
  }
  void main(){
    vec2 uv = vec2(mix(vUv.x, 1.0 - vUv.x, uFlip), vUv.y);
    uv = uRect.xy + uv * uRect.zw;
    vec4 d = texture2D(uDye, uv);
    float T = max(d.r, 0.0);
    vec3 fire = blackbody(T) * pow(T, 1.25) * uIntensity;
    // ghost fire (black's victory): the same flame burns spectral blue-white
    vec3 ghost = mix(vec3(0.06, 0.22, 0.9), vec3(0.75, 0.92, 1.0), smoothstep(0.6, 1.5, T)) * pow(T, 1.2) * uIntensity * 1.15;
    fire = mix(fire, ghost, uGhost);
    float smoke = clamp(d.g * 0.6, 0.0, 0.8) * smoothstep(0.0, 0.25, vUv.y);
    float edge = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x) * smoothstep(1.0, 0.8, vUv.y);
    float a = clamp(smoke + T * 0.35, 0.0, 0.9) * edge;
    vec3 soot = vec3(0.035, 0.03, 0.028) * smoke + fire * 0.04 * smoke;   // smoke faintly lit from below
    gl_FragColor = vec4((fire + soot) * edge, a);
  }`;

export function makeFlame(sim, { width = 3, height = 6, intensity = 2.2, flip = 0, rect = [0, 0, 1, 1] } = {}) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: FLAME_VS, fragmentShader: FLAME_FS,
    uniforms: { uDye: { value: sim.texture }, uSize: { value: new THREE.Vector2(width, height) }, uIntensity: { value: intensity }, uGhost: { value: 0 }, uFlip: { value: flip }, uRect: { value: new THREE.Vector4(...rect) } },
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
    fog: false,
  });
  const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false; m.renderOrder = 20;
  m.onBeforeRender = () => { mat.uniforms.uDye.value = sim.texture; };
  return m;
}

// smooth pseudo-random flicker shared by the light and the fuel feed (so light follows the flame)
export function flicker(t, ph) {
  const s = Math.sin;
  return 0.72 + 0.14 * s(t * 2.3 + ph) * s(t * 0.71 + ph * 1.7) + 0.09 * s(t * 5.9 + ph * 3.1) + 0.05 * s(t * 11.7 + ph * 0.3);
}
