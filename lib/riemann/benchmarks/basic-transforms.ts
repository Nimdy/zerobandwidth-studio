/**
 * The research transform interface and the P07-T01/T02 reference transforms (byte shuffle, modular delta, XOR with the
 * previous word). RESEARCH ONLY: ids live in the `research:` namespace and are registered in transforms.ts.
 *
 *  - byte_shuffle.v1/wW: group byte b of every complete W-byte element; the partial tail is appended unchanged.
 *  - delta_mod.v1/u16le|u32le: r[0] = x[0], r[i] = (x[i] - x[i-1]) mod 2^w on little-endian words; tail unchanged.
 *  - xor_prev.v1/u32|u64: r[0] = x[0], r[i] = x[i] XOR x[i-1] on raw words (floats are never converted); tail unchanged.
 * Integer arithmetic only, so NaN payloads, signed zeros and every bit pattern are preserved.
 *
 * Every output starts as a COPY made with `new Uint8Array(x)`, never `x.slice()`: a Node Buffer is a Uint8Array whose
 * `slice` returns a VIEW, so a Buffer input was modified in place and `new DataView(out.buffer)` wrote at offset 0 of
 * Node's shared allocation pool (found by the P16-T02 fuzzer; tests/riemann-fuzz-codecs.test.mjs holds it).
 */
export interface ResearchTransform {
  transformId: string;
  description: string;
  forward(input: Uint8Array): Uint8Array;
  inverse(input: Uint8Array): Uint8Array;
  /**
   * Adaptive transforms only (P07-T05): a bounded selection step the arm times as its own "select" stage, then
   * `apply` performs the chosen transform. `forward(x)` must equal `apply(x, select(x))`.
   */
  select?(input: Uint8Array): unknown;
  apply?(input: Uint8Array, plan: unknown): Uint8Array;
}

export function byteShuffle(width: number): ResearchTransform {
  return {
    transformId: `research:byte_shuffle.v1/w${width}`,
    description: `Byte shuffle of ${width}-byte elements; tail appended unchanged.`,
    forward(input) {
      const n = Math.floor(input.length / width);
      const out = new Uint8Array(input.length);
      for (let b = 0; b < width; b++) for (let i = 0; i < n; i++) out[b * n + i] = input[i * width + b];
      out.set(input.subarray(n * width), n * width);
      return out;
    },
    inverse(input) {
      const n = Math.floor(input.length / width);
      const out = new Uint8Array(input.length);
      for (let b = 0; b < width; b++) for (let i = 0; i < n; i++) out[i * width + b] = input[b * n + i];
      out.set(input.subarray(n * width), n * width);
      return out;
    },
  };
}

export function deltaMod(width: 2 | 4): ResearchTransform {
  const get = (v: DataView, o: number) => (width === 2 ? v.getUint16(o, true) : v.getUint32(o, true));
  const set = (v: DataView, o: number, x: number) => (width === 2 ? v.setUint16(o, x & 0xffff, true) : v.setUint32(o, x >>> 0, true));
  return {
    transformId: `research:delta_mod.v1/u${width * 8}le`,
    description: `Modular delta on u${width * 8} little-endian words; tail appended unchanged.`,
    forward(input) {
      const out = new Uint8Array(input);
      const src = new DataView(input.buffer, input.byteOffset, input.byteLength);
      const dst = new DataView(out.buffer);
      const n = Math.floor(input.length / width);
      for (let i = 1; i < n; i++) set(dst, i * width, get(src, i * width) - get(src, (i - 1) * width));
      return out;
    },
    inverse(input) {
      const out = new Uint8Array(input);
      const dst = new DataView(out.buffer);
      const n = Math.floor(input.length / width);
      for (let i = 1; i < n; i++) set(dst, i * width, get(dst, i * width) + get(dst, (i - 1) * width));
      return out;
    },
  };
}

export function xorPrev(width: 4 | 8): ResearchTransform {
  return {
    transformId: `research:xor_prev.v1/u${width * 8}`,
    description: `XOR with the previous raw ${width * 8}-bit word; tail appended unchanged.`,
    forward(input) {
      const out = new Uint8Array(input);
      const n = Math.floor(input.length / width);
      // Bytewise XOR of word i with word i-1 is exactly the word XOR; process from the end so sources are unmodified.
      for (let i = n - 1; i >= 1; i--) for (let b = 0; b < width; b++) out[i * width + b] = input[i * width + b] ^ input[(i - 1) * width + b];
      return out;
    },
    inverse(input) {
      const out = new Uint8Array(input);
      const n = Math.floor(input.length / width);
      for (let i = 1; i < n; i++) for (let b = 0; b < width; b++) out[i * width + b] = input[i * width + b] ^ out[(i - 1) * width + b];
      return out;
    },
  };
}
