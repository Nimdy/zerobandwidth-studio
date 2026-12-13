/**
 * ZRE PROFILE adaptive-pcm/v1 — the explicitly opt-in, scope-limited export profile that H-CMP-2 v1 qualified.
 *
 * Normative owner: docs/riemann/11-profile-adaptive-pcm-v1.md. This module is the TypeScript reference of that contract;
 * scripts/riemann/reference/zre_reference.py holds an independent decoder written from the same document.
 *
 * WHAT IT IS. A profile file is the EXACT byte form the H-CMP-2 qualification measured for its candidate arm
 * `research:adaptive.v1/pcm+zstd/v1@3`: a fixed 34-byte profile prefix, then one complete, unchanged ZRE v1.0 container
 * (05) whose payload is the adaptive stream (lib/riemann/benchmarks/adaptive.ts). Nothing is added to it, so the
 * qualification's byte counts describe these files exactly. It is NOT a v1 codec: the v1 allowlist (raw/v1, zstd/v1)
 * and the v1 manifest codec set (raw, zstd) are unchanged, and a v1.0 reader given a profile file refuses at its first
 * eight bytes with FORMAT_UNSUPPORTED / reason "magic", before it reads further or emits a byte.
 *
 * BYTES ARE FROZEN. The adaptive stream and every candidate transform are the TS reference implementations of
 * lib/riemann/benchmarks/{adaptive,sample-transforms,lifting,modular,basic-transforms}.ts and
 * lib/riemann/adapters/pcm-wav.ts, imported, never restated. A faster implementation (P14) must reproduce these bytes;
 * the golden vectors in tests/fixtures/riemann/zre-adaptive-pcm-v1 are its conformance set.
 *
 * DECODING proves: the exact prefix; the inner container by the production v1 decoder (every 05 check, strict EOF);
 * an inner manifest codec of "zstd"; the adaptive stream's header, candidate and budget; the candidate's exact inverse
 * (whose own refusals are the stream's reasons); and that the recorded sampled-byte count equals
 * min(restored length, the 262,144-byte window). Every failure is a RiemannContractError naming its reason; no
 * restored byte is returned unless every check passed. The file carries NO digest of the restored bytes (the
 * qualification measured none): the container proves the stream, the stream determines the output, and the export
 * record's source digest is compared by the worker before anything is published.
 *
 * Node-only (node:zlib through the container); no `server-only`, so the ZRE provider child can import it.
 */
import { compressChunk, decodeZre, encodeZreBytes, inspectZre, sha256, toHex } from "../container/index.ts";
import { RiemannContractError } from "../contracts.ts";
import { FORMAT_CHUNK_TARGET_DEFAULT, FORMAT_MANIFEST_MAX_BYTES, expectedChunkCount, maxInnerBytes } from "../limits.ts";
import { ADAPTIVE_HEADER_BYTES, ADAPTIVE_PCM_V1, adaptiveChoice, adaptiveTransform, installSelectionCompressor, type Selection } from "../benchmarks/adaptive.ts";
import { TransformStreamError } from "../benchmarks/words.ts";
import { parseWav } from "../adapters/pcm-wav.ts";

export const ADAPTIVE_PCM_PROFILE_ID = "adaptive-pcm/v1" as const;
export type ProfileId = typeof ADAPTIVE_PCM_PROFILE_ID;
export const PROFILE_IDS: readonly ProfileId[] = [ADAPTIVE_PCM_PROFILE_ID];

/** "ZRRTv1\r\n": the research-envelope magic the qualification measured. */
export const PROFILE_MAGIC = Uint8Array.of(0x5a, 0x52, 0x52, 0x54, 0x76, 0x31, 0x0d, 0x0a);
const TRANSFORM_ID = ADAPTIVE_PCM_V1.transformId;

function buildPrefix(): Uint8Array {
  const id = new TextEncoder().encode(TRANSFORM_ID);
  const out = new Uint8Array(PROFILE_MAGIC.length + 2 + id.length);
  out.set(PROFILE_MAGIC, 0);
  out[8] = id.length & 0xff;
  out[9] = id.length >>> 8;
  out.set(id, 10);
  return out;
}

/** The exact 34-byte prefix: magic, u16 LE 24, ASCII "research:adaptive.v1/pcm". */
export const PROFILE_PREFIX = buildPrefix();
export const PROFILE_PREFIX_BYTES = PROFILE_PREFIX.length;

export interface ProfileCaveat { readonly id: string; readonly text: string }

/** The profile's fixed identity and scope. A change to any of this is a new profile version, never an edit. */
export const ADAPTIVE_PCM_PROFILE = Object.freeze({
  profileId: ADAPTIVE_PCM_PROFILE_ID,
  label: "adaptive.v1/pcm",
  formatVersion: 1,
  contract: "docs/riemann/11-profile-adaptive-pcm-v1.md",
  transformId: TRANSFORM_ID,
  armId: "research:adaptive.v1/pcm+zstd/v1@3",
  dataClass: "pcm-wav",
  hypothesisId: "H-CMP-2",
  hypothesisVersion: 1,
  codecId: "zstd/v1" as const,
  level: 3 as const,
  prefixBytes: PROFILE_PREFIX_BYTES,
  /** No admission may declare a larger source than this (the qualification's largest file was 1,920,044 bytes). */
  maxInputBytesCeiling: 16 * 1024 * 1024,
  fileExtension: "zrap",
  caveats: Object.freeze([
    { id: "encode-cost", text: "Encoding costs about 12× plain zstd level 3 per file (development measurement): selection plus transforms." },
    { id: "small-corpus", text: "Qualified on 9 held-out real PCM WAV files on one host; nothing is established for other audio or other data." },
    { id: "flac-baseline", text: "FLAC is a meaningful competing baseline and was smaller on speech in development; this profile is not compared to FLAC by its qualification." },
    { id: "not-general-codec", text: "Not a general codec: only in-profile PCM WAV sources (16/24/32-bit integer, 1–8 channels) are eligible, and the v1 raw/zstd defaults are unchanged." },
  ] as readonly ProfileCaveat[]),
});

export const PROFILE_CAVEAT_IDS: readonly string[] = ADAPTIVE_PCM_PROFILE.caveats.map((c) => c.id);

const integrity = (reason: string, message: string) => new RiemannContractError("INTEGRITY_FAILED", message, { reason });
const unsupported = (reason: string, message: string) => new RiemannContractError("FORMAT_UNSUPPORTED", message, { reason });

/**
 * Checks the 34-byte prefix. A file that does not start with the profile magic is FORMAT_UNSUPPORTED "profile_magic";
 * one whose identifier bytes differ (another research envelope, another transform) is FORMAT_UNSUPPORTED
 * "profile_identifier"; a file that ends inside a matching prefix is INTEGRITY_FAILED "truncated".
 */
export function checkProfilePrefix(bytes: Uint8Array): void {
  const n = Math.min(bytes.length, PROFILE_PREFIX_BYTES);
  for (let i = 0; i < n; i++) {
    if (bytes[i] !== PROFILE_PREFIX[i]) {
      if (i < PROFILE_MAGIC.length) throw unsupported("profile_magic", "This is not an adaptive-pcm/v1 profile file (magic).");
      throw unsupported("profile_identifier", "This envelope names another transform; it is not an adaptive-pcm/v1 profile file.");
    }
  }
  if (bytes.length < PROFILE_PREFIX_BYTES) throw integrity("truncated", "The profile prefix is incomplete.");
}

/** True when `bytes` starts with the complete profile prefix (a cheap classifier, not a verification). */
export function hasProfilePrefix(bytes: Uint8Array): boolean {
  if (bytes.length < PROFILE_PREFIX_BYTES) return false;
  for (let i = 0; i < PROFILE_PREFIX_BYTES; i++) if (bytes[i] !== PROFILE_PREFIX[i]) return false;
  return true;
}

/** Upper bound on the adaptive stream for an N-byte source (contract §4): N + 384 + ceil(N / 256). */
export function profileStreamBound(sourceBytes: bigint): bigint {
  return sourceBytes + BigInt(384) + (sourceBytes + BigInt(255)) / BigInt(256);
}

/** Upper bound on a profile file for an N-byte source at chunk target C: prefix + the v1 inner bound of the stream. */
export function profileFileBound(sourceBytes: bigint, chunkTarget: number): bigint {
  const s = profileStreamBound(sourceBytes);
  return BigInt(PROFILE_PREFIX_BYTES) + maxInnerBytes(FORMAT_MANIFEST_MAX_BYTES, expectedChunkCount(s, chunkTarget), s);
}

export interface SourceEligibility {
  readonly eligible: boolean;
  /** null when eligible; otherwise a fixed reason code and a sentence. */
  readonly reason: string | null;
  readonly detail: string | null;
  readonly wav: { readonly channels: number; readonly bitsPerSample: number; readonly sampleRate: number; readonly dataBytes: number } | null;
}

/** Whether a source's bytes are in the profile's data class: a whole-file in-profile PCM WAV within the size limit. */
export function sourceEligibility(bytes: Uint8Array, maxInputBytes: number): SourceEligibility {
  if (bytes.length > maxInputBytes) {
    return { eligible: false, reason: "source_too_large", detail: `The source is ${bytes.length} bytes; this admission covers sources up to ${maxInputBytes} bytes.`, wav: null };
  }
  const parsed = parseWav(bytes);
  if (!parsed.supported) {
    return { eligible: false, reason: "source_not_pcm_wav", detail: `Not an in-profile PCM WAV (${parsed.refusal.code}): ${parsed.refusal.detail}`, wav: null };
  }
  const v = parsed.view;
  return { eligible: true, reason: null, detail: null, wav: { channels: v.channels, bitsPerSample: v.bitsPerSample, sampleRate: v.sampleRate, dataBytes: v.dataBytes } };
}

export interface ProfileCandidate { readonly index: number; readonly name: string; readonly sampledBytes: number }

export interface ProfileEncodeResult {
  readonly artifact: Uint8Array;
  readonly candidate: ProfileCandidate;
  readonly streamBytes: number;
  readonly streamSha256: string;
  readonly estimates: readonly (number | null)[] | null;
}

let estimatorInstalled = false;
function ensureEstimator(): void {
  if (!estimatorInstalled) { installSelectionCompressor(compressChunk); estimatorInstalled = true; }
}

async function wrap(stream: Uint8Array, chunkTarget: number): Promise<Uint8Array> {
  const { container } = await encodeZreBytes(stream, { codec: "zstd", level: ADAPTIVE_PCM_PROFILE.level, chunkTarget });
  const out = new Uint8Array(PROFILE_PREFIX_BYTES + container.length);
  out.set(PROFILE_PREFIX, 0);
  out.set(container, PROFILE_PREFIX_BYTES);
  return out;
}

/**
 * The conforming encoder: the frozen selector chooses one candidate from the file's first 262,144 bytes, the candidate
 * transforms the whole file, and the stream is stored in a zstd/v1 level-3 container behind the prefix — byte for byte
 * what the qualification's candidate arm produced.
 */
export async function encodeAdaptivePcmProfile(input: Uint8Array, options: { chunkTarget?: number } = {}): Promise<ProfileEncodeResult> {
  ensureEstimator();
  const t = adaptiveTransform();
  const selection = (t.select as (x: Uint8Array) => Selection)(input);
  const stream = (t.apply as (x: Uint8Array, p: unknown) => Uint8Array)(input, selection);
  const artifact = await wrap(stream, options.chunkTarget ?? FORMAT_CHUNK_TARGET_DEFAULT);
  return {
    artifact, candidate: { index: selection.index, name: selection.name, sampledBytes: selection.sampledBytes },
    streamBytes: stream.length, streamSha256: toHex(sha256(stream)), estimates: selection.estimates,
  };
}

/**
 * FIXTURES ONLY: a profile file whose candidate is FORCED rather than selected (decoders accept every candidate; the
 * contract binds conforming encoders to the selector). Used to give every inverse branch a golden vector.
 */
export async function encodeAdaptivePcmProfileWithCandidate(input: Uint8Array, index: number, options: { chunkTarget?: number } = {}): Promise<ProfileEncodeResult> {
  if (!Number.isInteger(index) || index < 0 || index >= ADAPTIVE_PCM_V1.candidates.length) throw new RangeError("candidate index out of range");
  const t = adaptiveTransform();
  const sampledBytes = Math.min(input.length, ADAPTIVE_PCM_V1.windowBytes);
  const stream = (t.apply as (x: Uint8Array, p: unknown) => Uint8Array)(input, { index, name: ADAPTIVE_PCM_V1.candidates[index].name, sampledBytes });
  const artifact = await wrap(stream, options.chunkTarget ?? FORMAT_CHUNK_TARGET_DEFAULT);
  return { artifact, candidate: { index, name: ADAPTIVE_PCM_V1.candidates[index].name, sampledBytes }, streamBytes: stream.length, streamSha256: toHex(sha256(stream)), estimates: null };
}

/** Inverts an adaptive stream under the profile's rules; every refusal is INTEGRITY_FAILED naming the stream's reason. */
export function invertProfileStream(stream: Uint8Array): { restored: Uint8Array; candidate: ProfileCandidate } {
  let restored: Uint8Array;
  try {
    restored = adaptiveTransform().inverse(stream);
  } catch (error) {
    if (error instanceof TransformStreamError) throw integrity(error.reason, `The adaptive stream is invalid (${error.reason}).`);
    throw integrity("profile_stream", "The adaptive stream could not be inverted.");
  }
  const choice = adaptiveChoice(stream);
  if (!choice) throw integrity("adaptive_header", "The adaptive stream header is invalid.");
  if (choice.sampledBytes !== Math.min(restored.length, ADAPTIVE_PCM_V1.windowBytes)) {
    throw integrity("adaptive_sampled_bytes", "The recorded sampled-byte count is not min(restored length, the selection window).");
  }
  return { restored, candidate: { index: choice.index, name: choice.name, sampledBytes: choice.sampledBytes } };
}

export interface ProfileDecodeResult {
  readonly profileId: ProfileId;
  readonly restored: Uint8Array;
  readonly restoredSha256: string;
  readonly candidate: ProfileCandidate;
  readonly streamBytes: number;
  readonly streamSha256: string;
  readonly containerBytes: number;
  readonly chunkCount: number;
  readonly fileBytes: number;
}

/**
 * Verifies and decodes a whole profile file held in memory. `maxStreamBytes` bounds the inner container's declared
 * original (the stream) before anything is allocated for it; default: the profile ceiling's stream bound.
 */
export async function decodeAdaptivePcmProfile(file: Uint8Array, options: { maxStreamBytes?: bigint } = {}): Promise<ProfileDecodeResult> {
  checkProfilePrefix(file);
  const parts: Uint8Array[] = [];
  const container = file.subarray(PROFILE_PREFIX_BYTES);
  const v = await decodeZre([container], {
    limits: { maxOriginalBytes: options.maxStreamBytes ?? profileStreamBound(BigInt(ADAPTIVE_PCM_PROFILE.maxInputBytesCeiling)) },
    sink: (b) => { parts.push(b.slice()); },
  });
  if (v.manifest.encoding.codec !== "zstd") throw integrity("profile_inner_codec", "The profile's inner container must be a zstd container.");
  const stream = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { stream.set(p, o); o += p.length; }
  const { restored, candidate } = invertProfileStream(stream);
  return {
    profileId: ADAPTIVE_PCM_PROFILE_ID, restored, restoredSha256: toHex(sha256(restored)), candidate,
    streamBytes: stream.length, streamSha256: v.originalSha256, containerBytes: container.length, chunkCount: Number(v.chunkCount), fileBytes: file.length,
  };
}

/**
 * Header-only inspection (prefix and the inner container's header and manifest): the bound on the restored length,
 * which is at most the stream length minus the 6-byte adaptive header. Verifies nothing past the manifest.
 */
export async function inspectAdaptivePcmProfile(source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, options: { maxStreamBytes?: bigint } = {}): Promise<{ streamBytes: bigint; restoredBytesBound: bigint }> {
  const head: Uint8Array[] = [];
  let have = 0;
  async function* rest(): AsyncGenerator<Uint8Array> {
    for await (const chunk of source) {
      if (have < PROFILE_PREFIX_BYTES) {
        const take = Math.min(PROFILE_PREFIX_BYTES - have, chunk.length);
        head.push(chunk.subarray(0, take));
        have += take;
        if (have === PROFILE_PREFIX_BYTES) {
          const prefix = new Uint8Array(PROFILE_PREFIX_BYTES);
          let o = 0;
          for (const h of head) { prefix.set(h, o); o += h.length; }
          checkProfilePrefix(prefix);
        }
        if (take < chunk.length) yield chunk.subarray(take);
      } else yield chunk;
    }
    if (have < PROFILE_PREFIX_BYTES) {
      const prefix = new Uint8Array(have);
      let o = 0;
      for (const h of head) { prefix.set(h, o); o += h.length; }
      checkProfilePrefix(prefix);
    }
  }
  const inspection = await inspectZre(rest(), { limits: { maxOriginalBytes: options.maxStreamBytes ?? profileStreamBound(BigInt(ADAPTIVE_PCM_PROFILE.maxInputBytesCeiling)) } });
  if (inspection.manifest.encoding.codec !== "zstd") throw integrity("profile_inner_codec", "The profile's inner container must be a zstd container.");
  const streamBytes = inspection.originalBytes;
  const bound = streamBytes > BigInt(ADAPTIVE_HEADER_BYTES) ? streamBytes - BigInt(ADAPTIVE_HEADER_BYTES) : BigInt(0);
  return { streamBytes, restoredBytesBound: bound };
}
