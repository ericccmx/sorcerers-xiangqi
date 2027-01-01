// Builds low-memory copies of every model for phones: same meshes, textures shrunk.
// Desktop scene ≈ 1.1 GB of GPU texture memory, which makes iOS kill the tab;
// these copies bring it to roughly a quarter of that.
//   node tools/mobile-assets.mjs        → public/models/m/*.glb
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = 'public/models', DST = 'public/models/m';
const MAX = { castle: 1024, hall: 1024 };      // castle and hall: every texture up to 1024
// pieces and pedestals: colour maps (what you see as sharpness) up to 1024; normal and metal/roughness maps up to 512
const COLOUR_MAX = 1024, DETAIL_MAX = 512;

function readGlb(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binStart);
  return { json, bin: buf.subarray(binStart + 8, binStart + 8 + binLen) };
}

function writeGlb(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  jh.writeUInt32LE(js.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  return Buffer.concat([head, jh, js, bh, bin]);
}

fs.mkdirSync(DST, { recursive: true });
for (const file of fs.readdirSync(SRC).filter(f => f.endsWith('.glb'))) {
  const name = path.basename(file, '.glb');
  const { json, bin } = readGlb(fs.readFileSync(path.join(SRC, file)));
  const colour = new Set();      // image indices used as base colour / emissive
  for (const m of json.materials || []) for (const t of [m.pbrMetallicRoughness?.baseColorTexture, m.emissiveTexture]) {
    if (t) { const tex = json.textures[t.index]; const src = tex.source ?? tex.extensions?.EXT_texture_webp?.source; if (src != null) colour.add(src); }
  }
  const replace = new Map();     // bufferView index → new bytes
  let max = 0;
  for (const [ii, img] of (json.images || []).entries()) {
    const lim = MAX[name] || (colour.has(ii) ? COLOUR_MAX : DETAIL_MAX); max = Math.max(max, lim);
    const bv = json.bufferViews[img.bufferView];
    const data = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const meta = await sharp(data).metadata();
    if (Math.max(meta.width, meta.height) <= lim) continue;
    let s = sharp(data).resize({ width: Math.min(meta.width, lim), height: Math.min(meta.height, lim), fit: 'fill' });
    s = img.mimeType === 'image/png' ? s.png({ compressionLevel: 9 }) : s.webp({ quality: 82 });
    replace.set(img.bufferView, await s.toBuffer());
  }
  // repack the binary chunk with every bufferView 4-byte aligned
  const parts = []; let off = 0;
  json.bufferViews.forEach((bv, i) => {
    const data = replace.get(i) || bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    bv.byteOffset = off; bv.byteLength = data.length;
    parts.push(data); off += data.length;
    const pad = (4 - (off % 4)) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
  });
  json.buffers[0].byteLength = off;
  const out = writeGlb(json, Buffer.concat(parts));
  fs.writeFileSync(path.join(DST, file), out);
  console.log(`${file.padEnd(16)} ${(fs.statSync(path.join(SRC, file)).size / 1048576).toFixed(1)} MB → ${(out.length / 1048576).toFixed(1)} MB  (${replace.size} textures → ≤${max}px)`);
}
