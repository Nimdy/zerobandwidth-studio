import { RECONSTRUCTION_MAX_GAUSSIANS } from "./reconstruction-limits";

/** Fixed-layout Gaussian PLY decoder (the LEGO 30K derivative, and a case reconstruction's splat in the same 62-field SH3
 * layout, forensics-server/reference_reconstruction/incremental.py PLY_PROPERTIES); this module never creates a renderer or worker. */
const LEGO_GAUSSIANS = 286285, SH_C0 = .28209479177387814;
/** The most Gaussians the reconstruction job can export (reconstruction-limits.ts, from its derived-artifact limit). */
const MAX_GAUSSIANS = RECONSTRUCTION_MAX_GAUSSIANS;

/** Spark's documented shared-exponent RGB layout. Select the CEILING exponent
 * so the largest component fits its 8-bit mantissa. Spark 2.3.1's public JS and
 * Rust encoders use floor(), which saturates e.g. 0.19 to 0.125. Its existing
 * GPU decoder accepts this non-saturating representation without modification.
 * This remains explicitly lossy display packing; the PLY stays bit-exact. */
export function encodeResearchShCoefficient(r: number, g: number, b: number): number {
  const values = [r, g, b], maximum = Math.max(...values.map(Math.abs));
  if (values.some(n => !Number.isFinite(n)) || maximum > 65536) throw new Error("SH coefficient exceeds the browser display encoding range.");
  if (!maximum) return 0;
  const exponent = Math.max(0, Math.min(31, Math.ceil(Math.log2(maximum)) + 15)), quantum = 2 ** (exponent - 15) / 255;
  const packed = values.map(n => Math.round(Math.abs(n) / quantum));
  if (packed.some(n => n > 255)) throw new Error("SH coefficient would saturate in browser display encoding.");
  const signs = (r < 0 ? 1 : 0) | (g < 0 ? 2 : 0) | (b < 0 ? 4 : 0);
  return (packed[0] | packed[1] << 8 | packed[2] << 16 | (exponent << 3 | signs) << 24) >>> 0;
}

/** Thin fixed-format PLY adapter. Spark supplies projection, SH evaluation,
 * sorting and rasterization. Constructing its public ExtSplats directly avoids
 * retaining a second, global loader-worker pool after this workspace closes.
 * `gaussians` is the count the caller bound before downloading (the registered LEGO count by default); a header naming any
 * other count, or bytes of any other length, is refused. */
export async function decodeResearchBrowserPly(bytes: ArrayBuffer, spark: typeof import("@sparkjsdev/spark"), signal: AbortSignal, progress: (fraction: number) => void, gaussians = LEGO_GAUSSIANS) {
  if (!Number.isSafeInteger(gaussians) || gaussians < 1 || gaussians > MAX_GAUSSIANS) throw new Error("The bound Gaussian count is outside the browser display range.");
  const GAUSSIANS = gaussians;
  const header = new TextDecoder("ascii", { fatal: true }).decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16384)));
  const end = header.indexOf("end_header\n");
  if (end < 0 || !header.startsWith("ply\nformat binary_little_endian 1.0\n")) throw new Error("Research asset is not the registered float32 PLY format.");
  const lines = header.slice(0, end).split("\n"), properties: string[] = [];
  let vertex = false;
  for (const line of lines.slice(2)) {
    if (!line || line.startsWith("comment ")) continue;
    if (line === `element vertex ${GAUSSIANS}` && !vertex) { vertex = true; continue; }
    if (line.startsWith("property float ") && vertex) { properties.push(line.slice(15)); continue; }
    throw new Error("Research PLY contains an unexpected element or property.");
  }
  const required = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", ...Array.from({ length: 45 }, (_, i) => `f_rest_${i}`), "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"];
  const allowed = new Set([...required, "nx", "ny", "nz"]);
  if (!vertex || new Set(properties).size !== properties.length || properties.some(p => !allowed.has(p)) || required.some(p => !properties.includes(p))
    || ![59, 62].includes(properties.length) || properties.length === 62 && ["nx", "ny", "nz"].some(p => !properties.includes(p))) throw new Error("Research PLY omits a required Gaussian/SH3 field.");
  const offset = end + "end_header\n".length, stride = properties.length * 4;
  if (bytes.byteLength !== offset + GAUSSIANS * stride) throw new Error("Research PLY cardinality or byte length differs.");
  const indices = Object.fromEntries(properties.map((name, i) => [name, i * 4]));
  const view = new DataView(bytes), capacity = spark.utils.getTextureSize(GAUSSIANS).maxSplats;
  const extArrays: [Uint32Array, Uint32Array] = [new Uint32Array(capacity * 4), new Uint32Array(capacity * 4)];
  const sh1 = new Uint32Array(capacity * 4), sh2 = new Uint32Array(capacity * 4), sh3a = new Uint32Array(capacity * 4), sh3b = new Uint32Array(capacity * 4);
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let start = 0; start < GAUSSIANS; start += 4096) {
    if (signal.aborted) throw new DOMException("Viewer closed", "AbortError");
    for (let i = start; i < Math.min(start + 4096, GAUSSIANS); i++) {
      const base = offset + i * stride, read = (name: string) => view.getFloat32(base + indices[name], true);
      for (let j = 0; j < properties.length; j++) if (!Number.isFinite(view.getFloat32(base + j * 4, true))) throw new Error("Research PLY contains a non-finite field.");
      const xyz = [read("x"), read("y"), read("z")], q = [read("rot_0"), read("rot_1"), read("rot_2"), read("rot_3")], norm = Math.hypot(...q);
      if (norm <= 1e-6) throw new Error("Research PLY contains a degenerate quaternion.");
      const scales = [0, 1, 2].map(k => Math.exp(read(`scale_${k}`))), dc = [0, 1, 2].map(k => .5 + SH_C0 * read(`f_dc_${k}`));
      if (scales.some(n => !Number.isFinite(n) || n <= 0) || dc.some(n => Math.abs(n) > 65504)) throw new Error("Gaussian attributes exceed the browser display encoding range.");
      for (let k = 0; k < 3; k++) { bounds.min[k] = Math.min(bounds.min[k], xyz[k]); bounds.max[k] = Math.max(bounds.max[k], xyz[k]); }
      spark.utils.encodeExtSplat(extArrays, i, xyz[0], xyz[1], xyz[2], scales[0], scales[1], scales[2],
        q[1] / norm, q[2] / norm, q[3] / norm, q[0] / norm, 1 / (1 + Math.exp(-read("opacity"))),
        dc[0], dc[1], dc[2]);
      // Graphdeco PLY is channel-major; all fifteen RGB coefficients are
      // transferred into Spark's documented SH1/SH2/SH3a/SH3b layout.
      for (let k = 0; k < 15; k++) {
        const encoded = encodeResearchShCoefficient(read(`f_rest_${k}`), read(`f_rest_${15 + k}`), read(`f_rest_${30 + k}`));
        if (k < 4) sh1[i * 4 + k] = encoded;
        else if (k < 8) sh2[i * 4 + k - 4] = encoded;
        else if (k < 12) sh3a[i * 4 + k - 8] = encoded;
        else sh3b[i * 4 + k - 12] = encoded;
      }
    }
    progress(Math.min(1, (start + 4096) / GAUSSIANS));
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return { splats: new spark.ExtSplats({ extArrays, numSplats: GAUSSIANS, extra: { sh1, sh2, sh3a, sh3b }, lod: false }), bounds,
    accountedBytes: extArrays[0].byteLength + extArrays[1].byteLength + sh1.byteLength + sh2.byteLength + sh3a.byteLength + sh3b.byteLength };
}
