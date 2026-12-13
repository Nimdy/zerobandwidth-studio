/**
 * Riemann domain adapters (P13): narrow, bounded format parsers that expose a typed view of a supported file to the
 * RESEARCH transforms and restore the whole file exactly. Unsupported inputs pass through opaque. Research only: no
 * adapter is a v1 codec, and nothing here makes a compression claim.
 */
export { ADAPTER_MAX_INPUT_BYTES, STREAM_ADAPTED, STREAM_OPAQUE, adapterTransform, refuse, streamMode } from "./contract.ts";
export type { AdapterCapability, AdapterDomain, AdapterRefusal, Detection, DomainAdapter, RefusalCode } from "./contract.ts";
export { PCM_WAV_CAPABILITY, WAV_MAX_CHUNKS, decodeWavBody, encodeWavBody, parseWav, pcmWavAdapter, sampleExact, wavTransform, wavWindowSamples } from "./pcm-wav.ts";
export type { WavView } from "./pcm-wav.ts";
export { DTYPE_WIDTHS, PLANE_DTYPES, SAFETENSORS_CAPABILITY, SAFETENSORS_MAX_HEADER_BYTES, parseSafetensors, safetensorsAdapter, safetensorsTransform } from "./safetensors.ts";
export type { SafetensorsView, TensorRecord } from "./safetensors.ts";
export { PLY_CAPABILITY, PLY_MAX_HEADER_BYTES, parsePly, plyAdapter, plyTransform } from "./ply.ts";
export type { PlyProperty, PlyView } from "./ply.ts";

import { PCM_WAV_CAPABILITY } from "./pcm-wav.ts";
import { PLY_CAPABILITY } from "./ply.ts";
import { SAFETENSORS_CAPABILITY } from "./safetensors.ts";

/** Every offered adapter's capability record (P13-T01). Signal handoff (P13-T05) is not connected: no Signal3 service exists here. */
export const ADAPTER_CAPABILITIES = [PCM_WAV_CAPABILITY, SAFETENSORS_CAPABILITY, PLY_CAPABILITY] as const;
