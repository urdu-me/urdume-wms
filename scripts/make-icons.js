// Gera os ícones PNG do PWA (192 e 512) sem dependências externas.
// Desenha o símbolo URDUME (quadrado ácido, "U" em tinta e ponto sinal) por SDF com supersampling.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'icons');

const INK = [0x14, 0x16, 0x12];
const ACID = [0xa3, 0xb8, 0x6c];
const SIGNAL = [0xd9, 0x6b, 0x43];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ---------- SDFs em coordenadas 0..512 ---------- */
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay;
  const bax = bx - ax, bay = by - ay;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

const U_LEG = 22;          // meia espessura do traço
const U_LEFT = 178;
const U_RIGHT = 334;
const U_TOP = 142;
const U_CY = 270;
const U_R_OUT = (U_RIGHT - U_LEFT) / 2 + U_LEG; // 100
const U_R_IN = (U_RIGHT - U_LEFT) / 2 - U_LEG;  // 56

function sdU(px, py) {
  const legLeft = sdSegment(px, py, U_LEFT, U_TOP, U_LEFT, U_CY) - U_LEG;
  const legRight = sdSegment(px, py, U_RIGHT, U_TOP, U_RIGHT, U_CY) - U_LEG;
  // semi-anel inferior: só vale para y >= U_CY
  let arc = 1e9;
  if (py >= U_CY) {
    const d = Math.hypot(px - 256, py - U_CY);
    arc = Math.max(d - U_R_OUT, U_R_IN - d);
  }
  return Math.min(legLeft, legRight, arc);
}

function sample(px, py) {
  // fundo
  let rgb = INK;
  // quadrado ácido arredondado
  const dAcid = sdRoundRect(px, py, 256, 256, 192, 192, 88);
  if (dAcid <= 0) {
    rgb = ACID;
    if (sdU(px, py) <= 0) rgb = INK;
    if (sdCircle(px, py, 352, 158, 26) <= 0) rgb = SIGNAL;
  }
  return rgb;
}

function render(size) {
  const out = Buffer.alloc(size * size * 4);
  const SS = 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = ((x + (sx + 0.5) / SS) / size) * 512;
          const py = ((y + (sy + 0.5) / SS) / size) * 512;
          const c = sample(px, py);
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      out[i] = Math.round(r / n);
      out[i + 1] = Math.round(g / n);
      out[i + 2] = Math.round(b / n);
      out[i + 3] = 255;
    }
  }
  return encodePng(size, size, out);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of [192, 512]) {
  const file = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(file, render(size));
  console.log(`gerado ${path.relative(ROOT, file)} (${size}×${size})`);
}
