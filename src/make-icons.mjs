// Genera los PNG de los iconos (192, 512, maskable, apple-touch) sin dependencias.
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/icons');
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(size, { maskable = false, square = false } = {}) {
  const S = 3, N = size * S; // supersampling para bordes suaves
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const inner = maskable ? 0.62 : 1; // zona segura en maskable
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const u = (x * S + sx + 0.5) / N, v = (y * S + sy + 0.5) / N; // 0..1
        const rr = 0.2188, cx = Math.abs(u - 0.5), cy = Math.abs(v - 0.5);
        let inside = true;
        if (!(maskable || square)) { const dx = Math.max(cx - (0.5 - rr), 0), dy = Math.max(cy - (0.5 - rr), 0); inside = dx * dx + dy * dy <= rr * rr; }
        if (!inside) continue;
        const t = (u + v) / 2; let pr = 20 + (15 - 20) * t, pg = 184 + (118 - 184) * t, pb = 166 + (110 - 166) * t;
        const du = (u - 0.5) / inner, dv = (v - 0.5) / inner, d = Math.hypot(du, dv);
        const ring = d < 0.293 + 0.03 && d > 0.293 - 0.03; const bar = Math.abs(du) < 0.03 && Math.abs(dv) < 0.293 + 0.03; const dot = d < 0.082;
        if (ring || bar || dot) { pr = pg = pb = 255; }
        r += pr; g += pg; b += pb; a += 255;
      }
      const n = S * S, o = y * (size * 4 + 1) + 1 + x * 4;
      const cov = a / (255 * n);
      raw[o] = cov ? r / (n * cov) : 0; raw[o + 1] = cov ? g / (n * cov) : 0; raw[o + 2] = cov ? b / (n * cov) : 0; raw[o + 3] = Math.round(cov * 255);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, { maskable: true }));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), png(180, { square: true })); // iOS aplica sus propias esquinas
console.log('iconos generados');
