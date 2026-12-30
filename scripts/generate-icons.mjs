import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xff];
  }
  return (c ^ -1) >>> 0;
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateTransitIconPng(size) {
  const pixels = Buffer.alloc(size * size * 4);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    pixels[idx] = Math.round(r * alpha + pixels[idx] * inv);
    pixels[idx + 1] = Math.round(g * alpha + pixels[idx + 1] * inv);
    pixels[idx + 2] = Math.round(b * alpha + pixels[idx + 2] * inv);
    pixels[idx + 3] = 255;
  };

  // Gradient rounded-rect background
  const radius = size * 0.22;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size);
      const r = Math.round(15 + t * 12);
      const g = Math.round(23 + t * 48);
      const b = Math.round(42 + t * 68);
      // Rounded corner check
      const dx = Math.max(radius - x, 0, x - (size - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (size - 1 - radius));
      const dist = Math.hypot(dx, dy);
      const idx = (y * size + x) * 4;
      if (dist <= radius) {
        pixels[idx] = r;
        pixels[idx + 1] = g;
        pixels[idx + 2] = b;
        pixels[idx + 3] = 255;
      } else {
        pixels[idx] = 15;
        pixels[idx + 1] = 23;
        pixels[idx + 2] = 42;
        pixels[idx + 3] = 255;
      }
    }
  }

  // Draw transit route curve (3 colorful segments: KMB Red -> Citybus Gold -> MTR Sky)
  const stroke = Math.max(6, Math.round(size * 0.068));
  const samples = 500;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    // Cubic bezier from (0.18, 0.72) -> (0.38, 0.72) -> (0.62, 0.28) -> (0.82, 0.28)
    const p0x = 0.18 * size, p0y = 0.72 * size;
    const p1x = 0.42 * size, p1y = 0.72 * size;
    const p2x = 0.58 * size, p2y = 0.28 * size;
    const p3x = 0.82 * size, p3y = 0.28 * size;
    const u = 1 - t;
    const cx = u * u * u * p0x + 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t * p3x;
    const cy = u * u * u * p0y + 3 * u * u * t * p1y + 3 * u * t * t * p2y + t * t * t * p3y;

    let cr, cg, cb;
    if (t < 0.5) {
      const k = t * 2;
      cr = Math.round(227 + (245 - 227) * k);
      cg = Math.round(30 + (183 - 30) * k);
      cb = Math.round(36 + (0 - 36) * k);
    } else {
      const k = (t - 0.5) * 2;
      cr = Math.round(245 + (56 - 245) * k);
      cg = Math.round(183 + (189 - 183) * k);
      cb = Math.round(0 + (248 - 0) * k);
    }

    for (let dy = -stroke; dy <= stroke; dy++) {
      for (let dx = -stroke; dx <= stroke; dx++) {
        if (dx * dx + dy * dy <= stroke * stroke) {
          setPixel(Math.round(cx + dx), Math.round(cy + dy), cr, cg, cb, 255);
        }
      }
    }
  }

  // Draw 3 station nodes
  const nodes = [
    { x: 0.18 * size, y: 0.72 * size, r: 227, g: 30, b: 36 },
    { x: 0.50 * size, y: 0.50 * size, r: 245, g: 183, b: 0 },
    { x: 0.82 * size, y: 0.28 * size, r: 56, g: 189, b: 248 },
  ];
  const outerR = Math.round(size * 0.088);
  const innerR = Math.round(size * 0.048);
  for (const n of nodes) {
    for (let dy = -outerR; dy <= outerR; dy++) {
      for (let dx = -outerR; dx <= outerR; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= innerR * innerR) {
          setPixel(Math.round(n.x + dx), Math.round(n.y + dy), 255, 255, 255, 255);
        } else if (d2 <= outerR * outerR) {
          setPixel(Math.round(n.x + dx), Math.round(n.y + dy), n.r, n.g, n.b, 255);
        }
      }
    }
  }

  // Build raw PNG scanlines
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter None
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

const outDir = path.resolve(process.cwd(), 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon-192.png'), generateTransitIconPng(192));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), generateTransitIconPng(512));
console.log('Generated public/icons/icon-192.png and icon-512.png');
