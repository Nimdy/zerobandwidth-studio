/**
 * P13-T01 — the domain-adapter capability contract. RESEARCH ONLY: adapters feed research transforms; no v1 codec,
 * container field or export ever names one.
 *
 * An adapter does exactly three things:
 *  1. DETECT: decide from the bytes alone, with bounded parsing, whether a file is in its narrow declared profile.
 *     Anything else — another format, an unsupported variant, a malformed or truncated header, a declared size beyond
 *     the adapter's limits — is a typed refusal, never an exception and never a coercion.
 *  2. VIEW: a typed view of the supported file (layout facts only; no value is converted, clipped or re-encoded).
 *  3. INVERT: the adapted stream restores the WHOLE FILE byte for byte. The reconstruction boundary is always
 *     "whole-file": every header, metadata chunk, pad byte, unreferenced gap and trailing byte comes back verbatim.
 *
 * Stream framing shared by every adapter transform (counted in the artifact, it is inside the transformed bytes):
 *   u8 mode — 0 = OPAQUE (the original bytes follow unchanged: the unsupported/refused path), 1 = ADAPTED
 *   rest    — the original bytes (opaque) or the adapter's own body (adapted).
 * A decoder refuses any other mode byte and any body its adapter cannot parse.
 */
import type { ResearchTransform } from "../benchmarks/basic-transforms.ts";
import { TransformStreamError } from "../benchmarks/words.ts";

export const STREAM_OPAQUE = 0;
export const STREAM_ADAPTED = 1;

export type AdapterDomain = "pcm" | "tensor" | "point-record";

export interface AdapterCapability {
  readonly adapterId: string;
  readonly version: number;
  readonly domain: AdapterDomain;
  /** The accepted container versions/variants, in words. */
  readonly accepts: readonly string[];
  /** Sample/element types the adapter interprets (others inside a supported file are kept verbatim). */
  readonly dtypes: readonly string[];
  readonly maxInputBytes: number;
  readonly maxHeaderBytes: number;
  readonly reconstructionBoundary: "whole-file";
  /** What is preserved verbatim. */
  readonly preserves: string;
  /** Unsupported inputs are never refused outright by a transform: they pass through opaque. */
  readonly unsupported: "opaque-passthrough";
  readonly lossy: false;
}

export type RefusalCode = "unsupported" | "malformed" | "limit";

export interface AdapterRefusal {
  readonly code: RefusalCode;
  readonly detail: string;
}

export type Detection<V> = { readonly supported: true; readonly view: V } | { readonly supported: false; readonly refusal: AdapterRefusal };

export interface DomainAdapter<V> {
  readonly capability: AdapterCapability;
  detect(bytes: Uint8Array): Detection<V>;
}

export function refuse<V>(code: RefusalCode, detail: string): Detection<V> {
  return { supported: false, refusal: { code, detail } };
}

/** The research input bound: one benchmark scope is held in memory (64 MiB per run on this host). */
export const ADAPTER_MAX_INPUT_BYTES = 64 * 1024 * 1024;

/**
 * Builds a research transform from an adapter: supported files go through `encode` (mode 1), everything else is stored
 * opaque (mode 0). `decode` receives the adapted body and must restore the whole original file or throw.
 */
export function adapterTransform<V>(input: {
  transformId: string;
  description: string;
  adapter: DomainAdapter<V>;
  encode(view: V, bytes: Uint8Array): Uint8Array;
  decode(body: Uint8Array): Uint8Array;
}): ResearchTransform {
  return {
    transformId: input.transformId,
    description: input.description,
    forward(bytes) {
      const d = bytes.length <= input.adapter.capability.maxInputBytes ? input.adapter.detect(bytes) : null;
      const body = d && d.supported ? input.encode(d.view, bytes) : bytes;
      const out = new Uint8Array(1 + body.length);
      out[0] = d && d.supported ? STREAM_ADAPTED : STREAM_OPAQUE;
      out.set(body, 1);
      return out;
    },
    inverse(stream) {
      if (stream.length < 1) throw new TransformStreamError("adapter_stream_empty", "The adapter stream has no mode byte.");
      const body = stream.subarray(1);
      if (stream[0] === STREAM_OPAQUE) return new Uint8Array(body);
      if (stream[0] === STREAM_ADAPTED) return input.decode(body);
      throw new TransformStreamError("adapter_stream_mode", "The adapter stream has an unknown mode byte.");
    },
  };
}

/** Whether a stream produced by `adapterTransform` took the adapted path (for reports; not used to decode). */
export function streamMode(stream: Uint8Array): "adapted" | "opaque" | "invalid" {
  if (stream.length < 1) return "invalid";
  return stream[0] === STREAM_ADAPTED ? "adapted" : stream[0] === STREAM_OPAQUE ? "opaque" : "invalid";
}
