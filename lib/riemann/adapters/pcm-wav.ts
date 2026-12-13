/**
 * P13-T02 — the PCM/WAV research adapter.
 *
 * Profile (narrow on purpose): a RIFF "WAVE" file whose fmt chunk is WAVE_FORMAT_PCM (1), or WAVE_FORMAT_EXTENSIBLE
 * (0xFFFE) with the PCM sub-format GUID and validBitsPerSample == bitsPerSample; 16-, 24- or 32-bit signed integer
 * samples; 1–8 channels; blockAlign == channels·bytes; byteRate == sampleRate·blockAlign; exactly one fmt chunk, before
 * exactly one data chunk. Everything else is a typed refusal, and the transform stores the file opaque:
 *   unsupported — RF64/RIFX/big-endian, 8-bit (unsigned), float, µ-law/A-law, other codecs, odd bit depths, >8 channels
 *   malformed   — truncated RIFF, a chunk overrunning its parent, a missing/duplicate fmt or data, inconsistent fields
 *   limit       — more than MAX_CHUNKS chunks, an fmt chunk over 1 KiB, a file over the research input bound
 * Bounded parsing: chunk headers are walked once with a chunk-count bound; only the fmt payload (≤ 1 KiB) is read.
 *
 * Reconstruction boundary: WHOLE FILE. The adapted body is
 *   u32 dataOffset | u32 dataBytes | u32 transformedBytes | file[0, dataOffset) | T(data) | file[dataOffset+dataBytes, end)
 * so the RIFF header, fmt, LIST/INFO and every other chunk, pad bytes and trailing bytes after the RIFF chunk are
 * restored verbatim; only the data chunk's sample bytes pass through the (exactly invertible) sample pipeline, which
 * keeps a partial final frame unchanged. 12 bytes of offsets + the mode byte are the adapter's own side information.
 * Sample-exact (the decoded sample words equal the original's) and whole-file-exact (SHA-256 of the restored file) are
 * reported separately by `sampleExact` and by the runner's digest check.
 */
import { checkSpec, forwardSamples, inverseSamples, stagesName, type PipelineStages, type SampleSpec } from "../benchmarks/sample-transforms.ts";
import type { ResearchTransform } from "../benchmarks/basic-transforms.ts";
import { concatBytes, readU32, TransformStreamError, writeU32, type WordWidth } from "../benchmarks/words.ts";
import { ADAPTER_MAX_INPUT_BYTES, adapterTransform, refuse, type AdapterCapability, type Detection, type DomainAdapter } from "./contract.ts";

export const WAV_MAX_CHUNKS = 1024;
export const WAV_MAX_FMT_BYTES = 1024;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;
/** KSDATAFORMAT_SUBTYPE_PCM 00000001-0000-0010-8000-00aa00389b71 as stored (little-endian first three fields). */
const PCM_SUBFORMAT = [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];

export const PCM_WAV_CAPABILITY: AdapterCapability = {
  adapterId: "pcm-wav",
  version: 1,
  domain: "pcm",
  accepts: ["RIFF/WAVE with WAVE_FORMAT_PCM", "RIFF/WAVE with WAVE_FORMAT_EXTENSIBLE and the PCM sub-format (valid bits = container bits)"],
  dtypes: ["s16le", "s24le", "s32le"],
  maxInputBytes: ADAPTER_MAX_INPUT_BYTES,
  maxHeaderBytes: WAV_MAX_FMT_BYTES,
  reconstructionBoundary: "whole-file",
  preserves: "Every byte outside the data chunk's sample bytes, verbatim: RIFF header, fmt, LIST/INFO and all other chunks, pad bytes, and bytes after the RIFF chunk; a partial final sample frame.",
  unsupported: "opaque-passthrough",
  lossy: false,
};

export interface WavView {
  readonly formatTag: number;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly bytesPerSample: WordWidth;
  readonly blockAlign: number;
  readonly dataOffset: number;
  readonly dataBytes: number;
  readonly riffEnd: number;
  readonly chunkIds: readonly string[];
  readonly trailingBytes: number;
}

function fourcc(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

/**
 * Parses `bytes`, which is either the whole file (`totalLength` = bytes.length) or a PREFIX of a file of
 * `totalLength` bytes (header-only mode: the walk stops at the data chunk, whose header must lie inside the prefix).
 */
export function parseWav(bytes: Uint8Array, totalLength: number = bytes.length): Detection<WavView> {
  const prefixMode = totalLength !== bytes.length;
  if (totalLength > ADAPTER_MAX_INPUT_BYTES) return refuse("limit", "The file exceeds the research input bound.");
  if (bytes.length < 12) return refuse("unsupported", "Too short to be a RIFF/WAVE file.");
  const magic = fourcc(bytes, 0);
  if (magic === "RF64" || magic === "RIFX" || magic === "BW64") return refuse("unsupported", `${magic} is outside the profile.`);
  if (magic !== "RIFF" || fourcc(bytes, 8) !== "WAVE") return refuse("unsupported", "Not a RIFF/WAVE file.");
  const riffEnd = 8 + readU32(bytes, 4);
  if (riffEnd > totalLength) return refuse("malformed", "The RIFF chunk is longer than the file (truncated).");
  let fmt: { tag: number; channels: number; rate: number; byteRate: number; align: number; bits: number } | null = null;
  let data: { offset: number; bytes: number } | null = null;
  const ids: string[] = [];
  let o = 12;
  while (o < riffEnd) {
    if (ids.length >= WAV_MAX_CHUNKS) return refuse("limit", `More than ${WAV_MAX_CHUNKS} chunks.`);
    if (o + 8 > riffEnd) return refuse("malformed", "A chunk header overruns the RIFF chunk.");
    if (o + 8 > bytes.length) return refuse("malformed", "A chunk header lies beyond the parsed prefix.");
    const id = fourcc(bytes, o);
    const size = readU32(bytes, o + 4);
    const contentEnd = o + 8 + size;
    if (contentEnd > riffEnd) return refuse("malformed", `Chunk ${JSON.stringify(id)} overruns the RIFF chunk.`);
    ids.push(id);
    if (id === "fmt ") {
      if (fmt) return refuse("malformed", "Duplicate fmt chunk.");
      if (size < 16) return refuse("malformed", "The fmt chunk is shorter than 16 bytes.");
      if (size > WAV_MAX_FMT_BYTES) return refuse("limit", "The fmt chunk exceeds 1 KiB.");
      if (contentEnd > bytes.length) return refuse("malformed", "The fmt chunk lies beyond the parsed prefix.");
      const p = o + 8;
      fmt = { tag: u16(bytes, p), channels: u16(bytes, p + 2), rate: readU32(bytes, p + 4), byteRate: readU32(bytes, p + 8), align: u16(bytes, p + 12), bits: u16(bytes, p + 14) };
      if (fmt.tag === WAVE_FORMAT_EXTENSIBLE) {
        if (size < 40 || u16(bytes, p + 16) < 22) return refuse("malformed", "WAVE_FORMAT_EXTENSIBLE without its 22-byte extension.");
        if (u16(bytes, p + 18) !== fmt.bits) return refuse("unsupported", "validBitsPerSample differs from the container size.");
        for (let i = 0; i < 16; i++) if (bytes[p + 24 + i] !== PCM_SUBFORMAT[i]) return refuse("unsupported", "The extensible sub-format is not integer PCM.");
      } else if (fmt.tag !== WAVE_FORMAT_PCM) return refuse("unsupported", `Format tag ${fmt.tag} is not integer PCM.`);
    } else if (id === "data") {
      if (data) return refuse("malformed", "Duplicate data chunk.");
      if (!fmt) return refuse("unsupported", "The data chunk precedes the fmt chunk.");
      data = { offset: o + 8, bytes: size };
      if (prefixMode) break;
    }
    o = contentEnd + (size & 1);
    // The final chunk's pad byte may be missing (o === riffEnd + 1); any other overrun was refused above.
  }
  if (!fmt) return refuse("malformed", "No fmt chunk.");
  if (!data) return refuse("malformed", "No data chunk.");
  if (fmt.bits !== 16 && fmt.bits !== 24 && fmt.bits !== 32) return refuse("unsupported", `${fmt.bits}-bit samples are outside the profile.`);
  const width = (fmt.bits / 8) as WordWidth;
  if (fmt.channels < 1 || fmt.channels > 8) return refuse("unsupported", `${fmt.channels} channels are outside the profile.`);
  if (fmt.align !== fmt.channels * width) return refuse("malformed", "blockAlign disagrees with channels and bit depth.");
  if (fmt.byteRate !== fmt.rate * fmt.align) return refuse("malformed", "byteRate disagrees with sampleRate and blockAlign.");
  return {
    supported: true,
    view: {
      formatTag: fmt.tag, channels: fmt.channels, sampleRate: fmt.rate, bitsPerSample: fmt.bits, bytesPerSample: width,
      blockAlign: fmt.align, dataOffset: data.offset, dataBytes: data.bytes, riffEnd, chunkIds: ids,
      trailingBytes: Math.max(0, totalLength - riffEnd),
    },
  };
}

export const pcmWavAdapter: DomainAdapter<WavView> = {
  capability: PCM_WAV_CAPABILITY,
  detect: (bytes) => parseWav(bytes),
};

export function wavSpec(view: WavView, stages: PipelineStages): SampleSpec {
  return { width: view.bytesPerSample, channels: view.channels, ...stages };
}

/** The adapted body for a supported file (see the module comment). */
export function encodeWavBody(view: WavView, bytes: Uint8Array, stages: PipelineStages | null): Uint8Array {
  const data = bytes.subarray(view.dataOffset, view.dataOffset + view.dataBytes);
  const t = stages ? forwardSamples(data, wavSpec(view, stages)) : data;
  const head = new Uint8Array(12);
  writeU32(head, 0, view.dataOffset);
  writeU32(head, 4, view.dataBytes);
  writeU32(head, 8, t.length);
  return concatBytes([head, bytes.subarray(0, view.dataOffset), t, bytes.subarray(view.dataOffset + view.dataBytes)]);
}

export function decodeWavBody(body: Uint8Array, stages: PipelineStages | null): Uint8Array {
  if (body.length < 12) throw new TransformStreamError("wav_body_truncated", "The WAV body is truncated.");
  const dataOffset = readU32(body, 0);
  const dataBytes = readU32(body, 4);
  const tBytes = readU32(body, 8);
  if (12 + dataOffset + tBytes > body.length) throw new TransformStreamError("wav_body_bounds", "The WAV body's regions overrun it.");
  const prefix = body.subarray(12, 12 + dataOffset);
  const transformed = body.subarray(12 + dataOffset, 12 + dataOffset + tBytes);
  const suffix = body.subarray(12 + dataOffset + tBytes);
  const total = dataOffset + dataBytes + suffix.length;
  const parsed = parseWav(prefix, total);
  if (!parsed.supported || parsed.view.dataOffset !== dataOffset || parsed.view.dataBytes !== dataBytes) {
    throw new TransformStreamError("wav_body_header", "The stored WAV header does not describe the stored regions.");
  }
  const data = stages ? inverseSamples(transformed, wavSpec(parsed.view, stages)) : transformed;
  if (data.length !== dataBytes) throw new TransformStreamError("wav_body_samples", "The restored sample bytes have the wrong length.");
  return concatBytes([prefix, data, suffix]);
}

/** `research:wav.v1/identity` (stages null: the adapter's own cost) or `research:wav.v1/<inter>/<predictor>/<layout>`. */
export function wavTransform(stages: PipelineStages | null): ResearchTransform {
  if (stages) checkSpec({ width: 2, channels: 1, ...stages });
  const name = stages ? stagesName(stages) : "identity";
  return adapterTransform<WavView>({
    transformId: `research:wav.v1/${name}`,
    description: stages
      ? `PCM/WAV adapter: data-chunk samples through ${name}; every other byte verbatim; unsupported files opaque.`
      : "PCM/WAV adapter with no sample transform (measures the adapter's own side information).",
    adapter: pcmWavAdapter,
    encode: (view, bytes) => encodeWavBody(view, bytes, stages),
    decode: (body) => decodeWavBody(body, stages),
  });
}

/**
 * Bounded sample window for selection (P07-T05): parses a PREFIX `window` of a file of `totalLength` bytes in
 * header-only mode and returns the whole frames of sample data that lie inside the window.
 */
export function wavWindowSamples(window: Uint8Array, totalLength: number): { view: WavView; samples: Uint8Array } | null {
  const d = parseWav(window, totalLength);
  if (!d.supported) return null;
  const end = Math.min(window.length, d.view.dataOffset + d.view.dataBytes);
  if (end <= d.view.dataOffset) return null;
  const frames = Math.floor((end - d.view.dataOffset) / d.view.blockAlign);
  if (frames < 1) return null;
  return { view: d.view, samples: window.subarray(d.view.dataOffset, d.view.dataOffset + frames * d.view.blockAlign) };
}

/** Sample-exact comparison: both files parse in-profile and carry identical sample words (format included). */
export function sampleExact(original: Uint8Array, restored: Uint8Array): boolean | null {
  const a = parseWav(original);
  const b = parseWav(restored);
  if (!a.supported || !b.supported) return null;
  if (a.view.channels !== b.view.channels || a.view.bitsPerSample !== b.view.bitsPerSample || a.view.dataBytes !== b.view.dataBytes) return false;
  const x = original.subarray(a.view.dataOffset, a.view.dataOffset + a.view.dataBytes);
  const y = restored.subarray(b.view.dataOffset, b.view.dataOffset + b.view.dataBytes);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
