import "server-only";

import { inflateSync } from "node:zlib";

/**
 * A GREYSCALE PNG'S SAMPLES, EXACTLY (server-only). The Arrival Map is a
 * 16-bit PNG of frame indices; a browser decodes a 16-bit PNG to 8 bits and
 * would read frame 200 as frame 0, so the route hands the page the samples
 * themselves. Greyscale only (colour type 0), 8 or 16 bits, not interlaced,
 * every row filter PNG defines; anything else is refused, never guessed.
 */

export interface GreyPng {
  readonly width: number;
  readonly height: number;
  readonly depth: 8 | 16;
  readonly samples: Uint16Array | Uint8Array;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodeGreyPng(bytes: Buffer): GreyPng {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  const idat: Buffer[] = [];
  while (at + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (kind === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      const colour = body[9];
      const interlace = body[12];
      if (colour !== 0 || (depth !== 8 && depth !== 16) || interlace !== 0) throw new Error("only a non-interlaced 8- or 16-bit greyscale PNG is read here");
    } else if (kind === "IDAT") {
      idat.push(body);
    } else if (kind === "IEND") {
      break;
    }
    at += 12 + length;
  }
  if (!width || !height || !idat.length) throw new Error("the PNG has no image");
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = depth / 8;
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) throw new Error("the PNG's image data is short");
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = rows.subarray(y * stride, (y + 1) * stride);
    const above = y > 0 ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = above ? above[x] : 0;
      const c = above && x >= bpp ? above[x - bpp] : 0;
      const value = line[x];
      if (filter === 0) out[x] = value;
      else if (filter === 1) out[x] = (value + a) & 0xff;
      else if (filter === 2) out[x] = (value + b) & 0xff;
      else if (filter === 3) out[x] = (value + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out[x] = (value + paeth(a, b, c)) & 0xff;
      else throw new Error(`unknown PNG row filter ${filter}`);
    }
  }
  if (depth === 8) return { width, height, depth: 8, samples: new Uint8Array(rows) };
  const samples = new Uint16Array(width * height);
  for (let index = 0; index < samples.length; index += 1) samples[index] = rows.readUInt16BE(index * 2);
  return { width, height, depth: 16, samples };
}
