/**
 * P13-T03 — the tensor-block research adapter: safetensors files, raw-bit transforms only.
 *
 * Profile: `u64 LE N | N bytes of UTF-8 JSON header | data buffer`. The header is a JSON object mapping tensor names to
 * exactly {dtype, shape, data_offsets}, plus an optional "__metadata__" object of string values. Checks, all before any
 * tensor-sized allocation: N ≤ 16 MiB and inside the file; strict UTF-8; JSON object; at most 65,536 tensors; a known
 * fixed-width dtype; a shape of at most 32 non-negative safe integers whose PRODUCT is computed with an overflow bound
 * first; data_offsets [begin, end] with 0 ≤ begin ≤ end ≤ data length and end − begin == product × dtype width; no two
 * tensors overlapping. Anything else is a typed refusal and the file is stored opaque. Nothing is executed: there is no
 * pickle, no code path that evaluates the header, and no other model format is read.
 *
 * The transform is IN PLACE: the header and every byte not inside an eligible tensor (gaps, other dtypes) stay where
 * they are, and each BF16/F16/F32/F64 tensor's bytes are replaced by their byte-plane split (a permutation within its
 * own range). The decoder re-parses the verbatim header and applies the inverse permutation, so the reconstruction
 * boundary is the whole file and no value is ever converted: NaN payloads, ±0, infinities, subnormals and odd tails are
 * moved as raw bytes. Lossy quantization is NOT implemented here (a separate opt-in family per the plan, never in an
 * original/forensic lane).
 */
import type { ResearchTransform } from "../benchmarks/basic-transforms.ts";
import { joinPlanes, readU32, splitPlanes, TransformStreamError } from "../benchmarks/words.ts";
import { ADAPTER_MAX_INPUT_BYTES, adapterTransform, refuse, type AdapterCapability, type Detection, type DomainAdapter } from "./contract.ts";

export const SAFETENSORS_MAX_HEADER_BYTES = 16 * 1024 * 1024;
export const SAFETENSORS_MAX_TENSORS = 65536;
export const SAFETENSORS_MAX_RANK = 32;

export const DTYPE_WIDTHS: Readonly<Record<string, number>> = {
  BOOL: 1, U8: 1, I8: 1, F8_E4M3: 1, F8_E5M2: 1,
  I16: 2, U16: 2, F16: 2, BF16: 2,
  I32: 4, U32: 4, F32: 4,
  I64: 8, U64: 8, F64: 8,
};
/** Float dtypes whose bytes this adapter plane-splits; every other dtype is kept verbatim. */
export const PLANE_DTYPES: readonly string[] = ["BF16", "F16", "F32", "F64"];

export const SAFETENSORS_CAPABILITY: AdapterCapability = {
  adapterId: "safetensors",
  version: 1,
  domain: "tensor",
  accepts: ["safetensors: u64 LE header length, UTF-8 JSON header, contiguous little-endian data buffer"],
  dtypes: PLANE_DTYPES,
  maxInputBytes: ADAPTER_MAX_INPUT_BYTES,
  maxHeaderBytes: SAFETENSORS_MAX_HEADER_BYTES,
  reconstructionBoundary: "whole-file",
  preserves: "The header bytes (including key order, whitespace and __metadata__), every gap between tensors, every non-float tensor and the raw bits of every float tensor.",
  unsupported: "opaque-passthrough",
  lossy: false,
};

export interface TensorRecord {
  readonly name: string;
  readonly dtype: string;
  readonly width: number;
  readonly elements: number;
  /** Absolute file offsets. */
  readonly begin: number;
  readonly end: number;
}

export interface SafetensorsView {
  readonly headerBytes: number;
  readonly dataStart: number;
  readonly tensors: readonly TensorRecord[];
  readonly metadataKeys: number;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseSafetensors(bytes: Uint8Array): Detection<SafetensorsView> {
  if (bytes.length > ADAPTER_MAX_INPUT_BYTES) return refuse("limit", "The file exceeds the research input bound.");
  if (bytes.length < 8) return refuse("unsupported", "Too short to be a safetensors file.");
  const lo = readU32(bytes, 0);
  const hi = readU32(bytes, 4);
  if (hi !== 0 || lo > SAFETENSORS_MAX_HEADER_BYTES) return refuse("limit", "The declared header exceeds 16 MiB.");
  if (lo < 2 || 8 + lo > bytes.length) return refuse("malformed", "The declared header does not fit in the file.");
  if (bytes[8] !== 0x7b) return refuse("unsupported", "The header does not start with '{'.");
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(8, 8 + lo)));
  } catch {
    return refuse("malformed", "The header is not strict UTF-8 JSON.");
  }
  if (!isPlainObject(header)) return refuse("malformed", "The header is not a JSON object.");
  const dataStart = 8 + lo;
  const dataLength = bytes.length - dataStart;
  const names = Object.keys(header);
  if (names.length > SAFETENSORS_MAX_TENSORS + 1) return refuse("limit", "Too many tensors.");
  let metadataKeys = 0;
  const tensors: TensorRecord[] = [];
  for (const name of names) {
    const v = header[name];
    if (name === "__metadata__") {
      if (!isPlainObject(v) || !Object.values(v).every((x) => typeof x === "string")) return refuse("malformed", "__metadata__ must map strings to strings.");
      metadataKeys = Object.keys(v).length;
      continue;
    }
    if (!isPlainObject(v) || Object.keys(v).sort().join(",") !== "data_offsets,dtype,shape") return refuse("malformed", "A tensor record has missing or unknown fields.");
    const dtype = v.dtype;
    if (typeof dtype !== "string" || !Object.prototype.hasOwnProperty.call(DTYPE_WIDTHS, dtype)) return refuse("unsupported", "A tensor has an unknown dtype.");
    const width = DTYPE_WIDTHS[dtype];
    const shape = v.shape;
    if (!Array.isArray(shape) || shape.length > SAFETENSORS_MAX_RANK) return refuse("malformed", "A tensor shape is not an array of rank ≤ 32.");
    // Shape product BEFORE anything is sized from it, with an overflow bound on every step.
    let elements = 1;
    for (const dim of shape) {
      if (!Number.isSafeInteger(dim) || (dim as number) < 0) return refuse("malformed", "A shape dimension is not a non-negative safe integer.");
      if ((dim as number) !== 0 && elements > Math.floor(Number.MAX_SAFE_INTEGER / 8 / (dim as number))) return refuse("limit", "A shape product overflows.");
      elements *= dim as number;
    }
    const offsets = v.data_offsets;
    if (!Array.isArray(offsets) || offsets.length !== 2 || !offsets.every((x) => Number.isSafeInteger(x) && (x as number) >= 0)) {
      return refuse("malformed", "data_offsets must be two non-negative safe integers.");
    }
    const [b, e] = offsets as number[];
    if (b > e || e > dataLength) return refuse("malformed", "data_offsets lie outside the data buffer.");
    if (e - b !== elements * width) return refuse("malformed", "A tensor's byte span disagrees with its shape and dtype.");
    tensors.push({ name, dtype, width, elements, begin: dataStart + b, end: dataStart + e });
  }
  const sorted = [...tensors].sort((x, y) => x.begin - y.begin || x.end - y.end);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].begin < sorted[i - 1].end) return refuse("unsupported", "Two tensors overlap.");
  }
  return { supported: true, view: { headerBytes: lo, dataStart, tensors: sorted, metadataKeys } };
}

export const safetensorsAdapter: DomainAdapter<SafetensorsView> = {
  capability: SAFETENSORS_CAPABILITY,
  detect: parseSafetensors,
};

function planeTensors(view: SafetensorsView): TensorRecord[] {
  return view.tensors.filter((t) => PLANE_DTYPES.includes(t.dtype) && t.elements > 1);
}

/** `research:safetensors.v1/identity` (adapter cost only) or `research:safetensors.v1/planes`. */
export function safetensorsTransform(mode: "identity" | "planes"): ResearchTransform {
  return adapterTransform<SafetensorsView>({
    transformId: `research:safetensors.v1/${mode}`,
    description: mode === "planes"
      ? "safetensors adapter: each BF16/F16/F32/F64 tensor byte-plane split in place; header, gaps and other dtypes verbatim; unsupported files opaque."
      : "safetensors adapter with no tensor transform (measures the adapter's own side information).",
    adapter: safetensorsAdapter,
    encode(view, bytes) {
      const out = new Uint8Array(bytes);
      if (mode === "planes") for (const t of planeTensors(view)) splitPlanes(bytes.subarray(t.begin, t.end), t.elements, t.width, out, t.begin);
      return out;
    },
    decode(body) {
      const d = parseSafetensors(body);
      if (!d.supported) throw new TransformStreamError("safetensors_body", "The stored safetensors header no longer parses.");
      const out = new Uint8Array(body);
      if (mode === "planes") {
        for (const t of planeTensors(d.view)) {
          const region = new Uint8Array(t.end - t.begin);
          joinPlanes(body, t.begin, t.elements, t.width, region);
          out.set(region, t.begin);
        }
      }
      return out;
    },
  });
}
