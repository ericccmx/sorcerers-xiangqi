// Procedural Xiangqi board surface: granite flagstones, gold-inlaid seams/lines, river calligraphy.
import * as THREE from 'three';
import { LOW } from './quality.js';

const KAI = '"STKaiti","Kaiti SC","KaiTi","BiauKai","Songti SC","STSong",serif';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function makeBoardTextures(renderer) {
  const COLS = 9, ROWS = 10;           // board area incl. half-cell margin each side
  const W = LOW ? 1536 : 2048, H = Math.round(W * ROWS / COLS);
  const C = W / COLS;                   // px per cell
  const P = (x, y) => [C * (x + 0.5), C * (ROWS - 0.5 - y)]; // board coords -> px (y=0 red side at bottom)
  const r = rng(7);

  // ---------- colour ----------
  const col = document.createElement('canvas'); col.width = W; col.height = H;
  const g = col.getContext('2d');
  g.fillStyle = '#26221e'; g.fillRect(0, 0, W, H);
  // flagstones: each cell its own slab tone
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const v = 30 + r() * 16, w = r() * 6;
    g.fillStyle = `rgb(${v + 6 + w},${v + 2 + w},${v - 2})`;
    g.fillRect(x * C, y * C, C, C);
  }
  // cloudy variation
  for (let i = 0; i < 260; i++) {
    const x = r() * W, y = r() * H, rad = 40 + r() * 260;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    const l = r() < 0.5 ? '255,240,220' : '0,0,0';
    gr.addColorStop(0, `rgba(${l},${0.03 + r() * 0.05})`); gr.addColorStop(1, `rgba(${l},0)`);
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // granite speckle
  const img = g.getImageData(0, 0, W, H), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = r();
    let k = (r() - 0.5) * 18;
    if (n > 0.985) k += 40 + r() * 50;       // quartz flecks
    else if (n < 0.03) k -= 22;              // dark mica
    d[i] = Math.max(0, Math.min(255, d[i] + k)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + k * 0.95)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + k * 0.9));
  }
  g.putImageData(img, 0, 0);

  // ---------- line art (shared by colour/height/metal) ----------
  const art = document.createElement('canvas'); art.width = W; art.height = H;
  const a = art.getContext('2d');
  a.strokeStyle = '#fff'; a.fillStyle = '#fff'; a.lineCap = 'square';
  const line = (x0, y0, x1, y1, w) => { a.lineWidth = w; a.beginPath(); a.moveTo(...P(x0, y0)); a.lineTo(...P(x1, y1)); a.stroke(); };
  const LW = C * 0.045;
  // outer double frame
  a.lineWidth = LW * 2.2; a.strokeRect(C * 0.5 - C * 0.16, C * 0.5 - C * 0.16, C * 8 + C * 0.32, C * 9 + C * 0.32);
  a.lineWidth = LW * 0.8; a.strokeRect(C * 0.5 - C * 0.26, C * 0.5 - C * 0.26, C * 8 + C * 0.52, C * 9 + C * 0.52);
  for (let y = 0; y < 10; y++) line(0, y, 8, y, LW);
  for (let x = 0; x < 9; x++) {
    if (x === 0 || x === 8) { line(x, 0, x, 9, LW); continue; }
    line(x, 0, x, 4, LW); line(x, 5, x, 9, LW);
  }
  // palaces
  line(3, 0, 5, 2, LW); line(5, 0, 3, 2, LW); line(3, 7, 5, 9, LW); line(5, 7, 3, 9, LW);
  // position marks (cannon / pawn points)
  const mark = (x, y) => {
    const o = C * 0.08, l = C * 0.2;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      if ((x === 0 && sx < 0) || (x === 8 && sx > 0)) continue;
      const [px, py] = P(x, y);
      a.lineWidth = LW * 0.7; a.beginPath();
      a.moveTo(px + sx * (o + l), py + sy * o); a.lineTo(px + sx * o, py + sy * o); a.lineTo(px + sx * o, py + sy * (o + l)); a.stroke();
    }
  };
  for (const [x, y] of [[1, 2], [7, 2], [1, 7], [7, 7]]) mark(x, y);
  for (const x of [0, 2, 4, 6, 8]) { mark(x, 3); mark(x, 6); }
  // river calligraphy + wave band
  const [, ry] = P(0, 4.5);
  a.save();
  a.font = `${C * 0.62}px ${KAI}`; a.textAlign = 'center'; a.textBaseline = 'middle';
  const txt = (s, cx, rot) => { a.save(); a.translate(cx, ry); a.rotate(rot); a.fillText(s, 0, C * 0.03); a.restore(); };
  txt('楚', C * 2.0, 0); txt('河', C * 3.0, 0);
  txt('界', C * 6.0, Math.PI); txt('漢', C * 7.0, Math.PI);
  a.restore();
  // thin wave lines along the river banks
  a.lineWidth = LW * 0.45;
  for (const off of [-0.36, 0.36]) {
    a.beginPath();
    for (let px = C * 0.5; px <= C * 8.5; px += 4) {
      const py = ry + off * C + Math.sin(px / C * Math.PI * 2) * C * 0.035;
      px === C * 0.5 ? a.moveTo(px, py) : a.lineTo(px, py);
    }
    a.stroke();
  }
  const artD = a.getImageData(0, 0, W, H).data;

  // gold inlay into colour
  const cd = g.getImageData(0, 0, W, H); const c = cd.data;
  for (let i = 0, p = 0; i < c.length; i += 4, p++) {
    const m = artD[i] / 255;
    if (m <= 0) continue;
    const n = 0.85 + 0.3 * ((p * 2654435761 >>> 0) % 1000) / 1000;
    c[i] = c[i] * (1 - m) + 168 * n * m; c[i + 1] = c[i + 1] * (1 - m) + 124 * n * m; c[i + 2] = c[i + 2] * (1 - m) + 60 * n * m;
  }
  g.putImageData(cd, 0, 0);

  // ---------- height -> normal; roughness/metal ----------
  const hgt = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    // flagstone bevels at every cell edge
    const fx = (x % C) / C, fy = (y % C) / C;
    const e = Math.min(fx, 1 - fx, fy, 1 - fy);
    let h = Math.min(1, e / 0.025) * 0.6 + 0.4;
    h -= (artD[p * 4] / 255) * 0.35;           // inlay sits slightly recessed
    h += (c[p * 4] - 40) / 255 * 0.08;           // speckle micro relief
    hgt[p] = h;
  }
  const nrm = document.createElement('canvas'); nrm.width = W; nrm.height = H;
  const ng = nrm.getContext('2d'); const nd = ng.createImageData(W, H); const nn = nd.data;
  const S = 3.2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    const l = hgt[y * W + Math.max(0, x - 1)], rr = hgt[y * W + Math.min(W - 1, x + 1)];
    const u = hgt[Math.max(0, y - 1) * W + x], dn = hgt[Math.min(H - 1, y + 1) * W + x];
    let nx = (l - rr) * S, ny = (dn - u) * S, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    nn[p * 4] = (nx * 0.5 + 0.5) * 255; nn[p * 4 + 1] = (ny * 0.5 + 0.5) * 255; nn[p * 4 + 2] = (nz * 0.5 + 0.5) * 255; nn[p * 4 + 3] = 255;
  }
  ng.putImageData(nd, 0, 0);

  const orm = document.createElement('canvas'); orm.width = W; orm.height = H;
  const og = orm.getContext('2d'); const od = og.createImageData(W, H); const o = od.data;
  for (let i = 0, p = 0; i < o.length; i += 4, p++) {
    const m = artD[i] / 255;
    const sp = c[i] / 255;
    o[i] = 255;
    o[i + 1] = (0.93 - sp * 0.08) * (1 - m) * 255 + 0.62 * m * 255;   // roughness (honed granite, worn old gold)
    o[i + 2] = m * 255;                                               // metalness
    o[i + 3] = 255;
  }
  og.putImageData(od, 0, 0);

  const aniso = renderer.capabilities.getMaxAnisotropy();
  const mk = (cv, srgb) => {
    const t = new THREE.CanvasTexture(cv);
    t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  return { map: mk(col, true), normalMap: mk(nrm, false), roughMetal: mk(orm, false) };
}

// Glyph medallion textures (colour + normal) for the character discs on pedestals.
const glyphCache = new Map();
export function glyphTextures(ch, side) {
  const key = ch + side;
  if (glyphCache.has(key)) return glyphCache.get(key);
  const N = 256;
  const draw = (fg, bg, ring) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = N;
    const g = cv.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, N, N);
    g.strokeStyle = ring; g.lineWidth = 10; g.beginPath(); g.arc(N / 2, N / 2, N * 0.44, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(N / 2, N / 2, N * 0.37, 0, Math.PI * 2); g.stroke();
    g.fillStyle = fg; g.font = `${N * 0.5}px ${KAI}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(ch, N / 2, N / 2 + N * 0.02);
    return cv;
  };
  const red = side === 'r';
  const colCv = draw(red ? '#e9bf5c' : '#d9dde6', red ? '#5a0f10' : '#0d0e11', red ? '#c99a43' : '#8d96a6');
  const hCv = draw('#fff', '#000', '#fff');
  // normal from height
  const hd = hCv.getContext('2d').getImageData(0, 0, N, N).data;
  const nCv = document.createElement('canvas'); nCv.width = nCv.height = N;
  const ng = nCv.getContext('2d'); const nd = ng.createImageData(N, N);
  const H = (x, y) => hd[(Math.min(N - 1, Math.max(0, y)) * N + Math.min(N - 1, Math.max(0, x))) * 4] / 255;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let nx = (H(x - 1, y) - H(x + 1, y)) * 2.5, ny = (H(x, y + 1) - H(x, y - 1)) * 2.5, nz = 1;
    const l = Math.hypot(nx, ny, nz); const p = (y * N + x) * 4;
    nd.data[p] = (nx / l * 0.5 + 0.5) * 255; nd.data[p + 1] = (ny / l * 0.5 + 0.5) * 255; nd.data[p + 2] = (nz / l * 0.5 + 0.5) * 255; nd.data[p + 3] = 255;
  }
  ng.putImageData(nd, 0, 0);
  const mCv = document.createElement('canvas'); mCv.width = mCv.height = N;
  const mg = mCv.getContext('2d'); const md = mg.createImageData(N, N);
  for (let i = 0; i < md.data.length; i += 4) { const m = hd[i] / 255; md.data[i] = 255; md.data[i + 1] = (0.45 - 0.2 * m) * 255; md.data[i + 2] = m * 255; md.data[i + 3] = 255; }
  mg.putImageData(md, 0, 0);
  const t = (cv, s) => { const x = new THREE.CanvasTexture(cv); x.colorSpace = s ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.anisotropy = 8; return x; };
  const res = { map: t(colCv, true), normalMap: t(nCv, false), rm: t(mCv, false) };
  glyphCache.set(key, res);
  return res;
}
