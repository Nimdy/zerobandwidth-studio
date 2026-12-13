/**
 * Trusted artifact verification for benchmark trials (P03-T04, T07, T08) and the RESEARCH transform envelope.
 *
 * Every arm's artifact is re-verified here, outside the timed window, by a decoder the arm does not control:
 *  - "zre-v1": the production decoder (lib/riemann/container decodeZre, every check incl. strict EOF);
 *  - "zre-research-transform-v1": the research envelope below, then decodeZre, then the registered exact inverse.
 * The verifier also proves the byte ledger: artifact bytes = stored payload + framing, and framing equals exactly
 * envelope + 288 + manifest + 96 * chunks (05 §2's inner bound with N replaced by the stored payload). An artifact
 * that is not self-contained (payload only, relying on state kept by the arm) fails here.
 *
 * Research envelope (NOT a v1 production format; never stored under a v1 codec id):
 *   8 bytes  magic "ZRRTv1\r\n"
 *   2 bytes  u16 LE transform id length L (1..128)
 *   L bytes  ASCII transform id (must be a registered research: id)
 *   rest     one complete ZRE v1 container of the transformed bytes
 */
import { decodeZre } from "../container/index.ts";
import { FORMAT_CHUNK_HEADER_BYTES, FORMAT_HEADER_BYTES, FORMAT_TERMINAL_BYTES } from "../limits.ts";
import { researchTransform } from "./transforms.ts";

export const ARTIFACT_FORMATS = ["zre-v1", "zre-research-transform-v1"] as const;
export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number];

export const RESEARCH_ENVELOPE_MAGIC = Uint8Array.of(0x5a, 0x52, 0x52, 0x54, 0x76, 0x31, 0x0d, 0x0a);

export class ArtifactCheckError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "ArtifactCheckError";
    this.reason = reason;
  }
}

export function encodeResearchEnvelope(transformId: string, container: Uint8Array): Uint8Array {
  if (!researchTransform(transformId)) throw new ArtifactCheckError("research_transform_unknown", "Unknown research transform.");
  const id = new TextEncoder().encode(transformId);
  const out = new Uint8Array(RESEARCH_ENVELOPE_MAGIC.length + 2 + id.length + container.length);
  out.set(RESEARCH_ENVELOPE_MAGIC, 0);
  out[8] = id.length & 0xff;
  out[9] = id.length >>> 8;
  out.set(id, 10);
  out.set(container, 10 + id.length);
  return out;
}

export function parseResearchEnvelope(artifact: Uint8Array): { transformId: string; envelopeBytes: number; container: Uint8Array } {
  if (artifact.length < 11) throw new ArtifactCheckError("research_envelope_truncated", "Research envelope is truncated.");
  for (let i = 0; i < RESEARCH_ENVELOPE_MAGIC.length; i++) {
    if (artifact[i] !== RESEARCH_ENVELOPE_MAGIC[i]) throw new ArtifactCheckError("research_envelope_magic", "Research envelope magic is wrong.");
  }
  const len = artifact[8] | (artifact[9] << 8);
  if (len < 1 || len > 128 || 10 + len > artifact.length) throw new ArtifactCheckError("research_envelope_id", "Research envelope transform id length is invalid.");
  let transformId: string;
  try {
    transformId = new TextDecoder("utf-8", { fatal: true }).decode(artifact.subarray(10, 10 + len));
  } catch {
    throw new ArtifactCheckError("research_envelope_id", "Research envelope transform id is not text.");
  }
  if (!researchTransform(transformId)) throw new ArtifactCheckError("research_transform_unknown", "Research envelope names an unregistered transform.");
  return { transformId, envelopeBytes: 10 + len, container: artifact.subarray(10 + len) };
}

export interface VerifiedArtifact {
  format: ArtifactFormat;
  restored: Uint8Array;
  artifactBytes: number;
  payloadBytes: number;
  framingBytes: number;
  envelopeBytes: number;
  manifestBytes: number;
  chunkCount: number;
  codec: "raw" | "zstd";
  zstdChunks: number;
  rawChunks: number;
}

async function decodeContainer(container: Uint8Array, maxOriginalBytes: bigint) {
  const parts: Uint8Array[] = [];
  const v = await decodeZre([container], { limits: { maxOriginalBytes }, sink: (b) => { parts.push(b.slice()); } });
  const total = parts.reduce((s, p) => s + p.length, 0);
  const restored = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { restored.set(p, o); o += p.length; }
  return { v, restored };
}

/**
 * Independently restores `artifact` and proves its byte ledger. Throws ArtifactCheckError (instrument reason) or the
 * container's RiemannContractError (decoder reason) on any defect.
 */
export async function verifyArtifact(format: ArtifactFormat, artifact: Uint8Array, maxOriginalBytes: bigint): Promise<VerifiedArtifact> {
  let envelopeBytes = 0;
  let container = artifact;
  let transformId: string | null = null;
  if (format === "zre-research-transform-v1") {
    const env = parseResearchEnvelope(artifact);
    envelopeBytes = env.envelopeBytes;
    container = env.container;
    transformId = env.transformId;
  } else if (format !== "zre-v1") throw new ArtifactCheckError("artifact_format", "Unknown artifact format.");
  const { v, restored: decoded } = await decodeContainer(container, maxOriginalBytes);
  if (v.totalBytes !== BigInt(container.length)) throw new ArtifactCheckError("artifact_length", "Container length differs from its verified total.");
  const payloadBytes = Number(v.storedPayloadBytes);
  const framingBytes = artifact.length - payloadBytes;
  const expectedFraming = envelopeBytes + FORMAT_HEADER_BYTES + v.manifestBytes + FORMAT_TERMINAL_BYTES + FORMAT_CHUNK_HEADER_BYTES * Number(v.chunkCount);
  if (framingBytes !== expectedFraming) throw new ArtifactCheckError("framing_formula", "Framing bytes differ from the format's exact framing formula.");
  let restored: Uint8Array = decoded;
  if (transformId !== null) restored = (researchTransform(transformId) as NonNullable<ReturnType<typeof researchTransform>>).inverse(decoded);
  return {
    format, restored, artifactBytes: artifact.length, payloadBytes, framingBytes, envelopeBytes,
    manifestBytes: v.manifestBytes, chunkCount: Number(v.chunkCount), codec: v.manifest.encoding.codec,
    zstdChunks: v.zstdChunks, rawChunks: v.rawChunks,
  };
}
