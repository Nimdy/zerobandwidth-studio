/**
 * P03-T04 — matched benchmark arms.
 *
 * Arm ids (closed set):
 *   raw/v1                          production v1 container, RAW records
 *   zstd/v1@1 | @3 | @9             production v1 container, dictionary-free Zstd with per-chunk RAW fallback
 *   research:<transform>+zstd/v1@L  RESEARCH ONLY: registered reference transform, then a v1 Zstd container of the
 *                                   transformed bytes, wrapped in the counted research envelope (artifacts.ts). An
 *                                   adaptive transform (one with select/apply) times its selection as a separate
 *                                   "select" stage before "transform", inside the same encode window.
 *
 * Matching rules (enforced by the runner, not trusted from the arm): every arm is built from ONE MatchedConditions
 * value, so all see identical input bytes (a fresh copy of the manifest-verified file per call), the same raw chunk
 * size, a one-thread budget (node:zlib's synchronous Zstd is single-threaded) and the same I/O boundary
 * (memory-to-memory: input bytes in a buffer, the complete artifact out as a buffer; no disk in the timed window).
 *
 * The arm reports stage stamps taken with the runner's clock (ctx.now) so the runner can prove that every declared
 * stage — transform included — happened INSIDE the timed window (the T05/T08 timing-boundary invariant). The arm's
 * reportedBytes is a claim the runner checks against the actual artifact length; it is never used as the size.
 */
import { compressChunk, encodeZreBytes, decodeZre } from "../container/index.ts";
import { RiemannContractError, ZSTD_LEVELS } from "../contracts.ts";
import { FORMAT_CHUNK_TARGET_MAX } from "../limits.ts";
import { encodeResearchEnvelope, parseResearchEnvelope, type ArtifactFormat } from "./artifacts.ts";
import { installSelectionCompressor } from "./adaptive.ts";
import { installSampleKernel, type SampleKernel } from "./sample-transforms.ts";
import { researchTransform } from "./transforms.ts";

// The adaptive selector (P07-T05) estimates with the same dictionary-free v1 Zstd frames the container writes.
installSelectionCompressor(compressChunk);

export const IO_BOUNDARY = "memory-to-memory/v1" as const;
export const ARM_THREADS = 1 as const;

export interface StageStamp {
  stage: string;
  startNs: bigint;
  endNs: bigint;
}

export interface ArmContext {
  /** The runner's monotonic clock. Stage stamps must come from here. */
  now(): bigint;
}

export interface ArmEncodeResult {
  artifact: Uint8Array;
  /** The arm's claimed complete artifact size; checked, never trusted. */
  reportedBytes: number;
  stages: StageStamp[];
}

export interface ArmDecodeResult {
  restored: Uint8Array;
  stages: StageStamp[];
}

export interface ArmDescriptor {
  armId: string;
  lane: "production" | "research";
  codecId: "raw/v1" | "zstd/v1";
  level: 1 | 3 | 9 | null;
  transformId: string | null;
  artifactFormat: ArtifactFormat;
  chunkRawBytes: number;
  threads: number;
  ioBoundary: string;
  encodeStages: string[];
  decodeStages: string[];
}

export interface BenchArm {
  descriptor: ArmDescriptor;
  encode(input: Uint8Array, ctx: ArmContext): Promise<ArmEncodeResult>;
  decode(artifact: Uint8Array, ctx: ArmContext): Promise<ArmDecodeResult>;
  /**
   * Optional (P16-T05): an arm that is an alternative IMPLEMENTATION of another arm's exact bytes checks each artifact
   * against that reference. The runner calls it after the independent verification, OUTSIDE both timed windows, with
   * a fresh copy of the input and the artifact; null means conforming, a string names the difference and fails the
   * trial ("reference_conformance").
   */
  conformance?(input: Uint8Array, artifact: Uint8Array): Promise<string | null>;
}

export interface MatchedConditions {
  chunkRawBytes: number;
}

export interface ParsedArmId {
  codecId: "raw/v1" | "zstd/v1";
  level: 1 | 3 | 9 | null;
  transformId: string | null;
}

export function parseArmId(armId: string): ParsedArmId | null {
  if (armId === "raw/v1") return { codecId: "raw/v1", level: null, transformId: null };
  let m = /^zstd\/v1@([0-9]+)$/.exec(armId);
  if (m && (ZSTD_LEVELS as readonly number[]).includes(Number(m[1]))) return { codecId: "zstd/v1", level: Number(m[1]) as 1 | 3 | 9, transformId: null };
  m = /^(research:[a-z0-9_.\/]+)\+zstd\/v1@([0-9]+)$/.exec(armId);
  if (m && researchTransform(m[1]) && (ZSTD_LEVELS as readonly number[]).includes(Number(m[2]))) {
    return { codecId: "zstd/v1", level: Number(m[2]) as 1 | 3 | 9, transformId: m[1] };
  }
  return null;
}

function checkConditions(c: MatchedConditions): void {
  if (!Number.isInteger(c.chunkRawBytes) || c.chunkRawBytes < 1 || c.chunkRawBytes > FORMAT_CHUNK_TARGET_MAX) {
    throw new RiemannContractError("SPEC_INVALID", "chunkRawBytes must be an integer from 1 to 16 MiB.", { reason: "chunk_raw_bytes" });
  }
}

async function decodeToBytes(container: Uint8Array): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  await decodeZre([container], { sink: (b) => { parts.push(b.slice()); } });
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Builds an honest arm for `armId` under the shared matched conditions. */
export function createArm(armId: string, conditions: MatchedConditions): BenchArm {
  checkConditions(conditions);
  const parsed = parseArmId(armId);
  if (!parsed) throw new RiemannContractError("CODEC_UNSUPPORTED", "Unknown benchmark arm.", { reason: "arm_id", armId: armId.slice(0, 80) });
  const codec = parsed.codecId === "raw/v1" ? "raw" : "zstd";
  const level = parsed.level ?? undefined;
  const chunkTarget = conditions.chunkRawBytes;
  const research = parsed.transformId !== null;
  const transform = research ? researchTransform(parsed.transformId as string) as NonNullable<ReturnType<typeof researchTransform>> : null;
  const staged = transform !== null && typeof transform.select === "function" && typeof transform.apply === "function";
  const descriptor: ArmDescriptor = {
    armId,
    lane: research ? "research" : "production",
    codecId: parsed.codecId,
    level: parsed.level,
    transformId: parsed.transformId,
    artifactFormat: research ? "zre-research-transform-v1" : "zre-v1",
    chunkRawBytes: chunkTarget,
    threads: ARM_THREADS,
    ioBoundary: IO_BOUNDARY,
    encodeStages: research ? (staged ? ["select", "transform", "container"] : ["transform", "container"]) : ["container"],
    decodeStages: research ? ["container", "inverse_transform"] : ["container"],
  };
  if (!research) {
    return {
      descriptor,
      async encode(input, ctx) {
        const s = ctx.now();
        const { container } = await encodeZreBytes(input, { codec, level, chunkTarget });
        const e = ctx.now();
        return { artifact: container, reportedBytes: container.length, stages: [{ stage: "container", startNs: s, endNs: e }] };
      },
      async decode(artifact, ctx) {
        const s = ctx.now();
        const restored = await decodeToBytes(artifact);
        const e = ctx.now();
        return { restored, stages: [{ stage: "container", startNs: s, endNs: e }] };
      },
    };
  }
  const t = transform as NonNullable<typeof transform>;
  return {
    descriptor,
    async encode(input, ctx) {
      const stages: StageStamp[] = [];
      let t0 = ctx.now();
      let transformed: Uint8Array;
      if (staged) {
        const plan = (t.select as (x: Uint8Array) => unknown)(input);
        const ts = ctx.now();
        stages.push({ stage: "select", startNs: t0, endNs: ts });
        t0 = ts;
        transformed = (t.apply as (x: Uint8Array, p: unknown) => Uint8Array)(input, plan);
      } else transformed = t.forward(input);
      const t1 = ctx.now();
      const { container } = await encodeZreBytes(transformed, { codec, level, chunkTarget });
      const artifact = encodeResearchEnvelope(t.transformId, container);
      const t2 = ctx.now();
      stages.push({ stage: "transform", startNs: t0, endNs: t1 }, { stage: "container", startNs: t1, endNs: t2 });
      return { artifact, reportedBytes: artifact.length, stages };
    },
    async decode(artifact, ctx) {
      const t0 = ctx.now();
      const env = parseResearchEnvelope(artifact);
      const transformed = await decodeToBytes(env.container);
      const t1 = ctx.now();
      const restored = t.inverse(transformed);
      const t2 = ctx.now();
      return { restored, stages: [{ stage: "container", startNs: t0, endNs: t1 }, { stage: "inverse_transform", startNs: t1, endNs: t2 }] };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// P16-T05: a research arm run with an accelerated sample kernel installed (an implementation, never a format)

/** The one kernel an arm may name: the P14 native sample pipeline, ABI 1 (lib/riemann/native-samples-server.ts). */
export const KERNEL_ARM_KERNEL_ID = "native:zbr_samples/abi1" as const;
const KERNEL_ARM_SUFFIX = `+${KERNEL_ARM_KERNEL_ID}`;

/**
 * Where a governed benchmark looks for that kernel, relative to the application root, when an experiment NAMES a
 * kernel arm (H-CMP-3's lane is the only one that admits one). Built there by
 * `node scripts/riemann/build-native.mjs --out <root>/native/riemann/build`; never committed (.gitignore). Nothing
 * else reads this path: exports, profiles and every other arm keep the TypeScript reference.
 */
export const KERNEL_ARM_BUILD_PATH = "native/riemann/build/zbr_samples.node" as const;

/** A kernel plus the counters the arm reads to prove the kernel, not the reference, ran (native-samples-server). */
export interface CountedSampleKernel extends SampleKernel {
  readonly stats: { readonly forwardCalls: number; readonly inverseCalls: number; readonly declined: number };
}

/** `<research arm id>+native:zbr_samples/abi1` → the reference arm it must reproduce byte for byte; else null. */
export function parseKernelArmId(armId: string): { baseArmId: string; kernelId: typeof KERNEL_ARM_KERNEL_ID } | null {
  if (typeof armId !== "string" || !armId.endsWith(KERNEL_ARM_SUFFIX)) return null;
  const baseArmId = armId.slice(0, -KERNEL_ARM_SUFFIX.length);
  const parsed = parseArmId(baseArmId);
  if (!parsed || parsed.transformId === null) return null;
  return { baseArmId, kernelId: KERNEL_ARM_KERNEL_ID };
}

/**
 * The research arm `armId` names, with `kernel` installed for exactly the duration of each encode and decode call
 * (and removed before the call returns, so no other arm ever runs with it). Every artifact is checked against the
 * reference arm's bytes by `conformance` (the runner fails a trial that differs), and a call the kernel declines
 * fails the trial instead of silently timing the reference.
 */
export function createKernelArm(armId: string, conditions: MatchedConditions, kernel: CountedSampleKernel): BenchArm {
  const parsed = parseKernelArmId(armId);
  if (!parsed) throw new RiemannContractError("CODEC_UNSUPPORTED", "Unknown kernel benchmark arm.", { reason: "arm_id", armId: String(armId).slice(0, 80) });
  if (!kernel || kernel.kernelId !== parsed.kernelId) throw new RiemannContractError("PROVIDER_UNAVAILABLE", "The arm names a kernel that is not the one supplied.", { reason: "kernel_id" });
  const reference = createArm(parsed.baseArmId, conditions);
  // A function declaration, not a generic arrow: the worker's compiled build (tests/gpu-worker-compiled-successor) parses
  // `async <T>(...) =>` as JSX and fails.
  async function withKernel<T>(side: string, run: () => Promise<T>): Promise<T> {
    const declined = kernel.stats.declined;
    const previous = installSampleKernel(kernel);
    let out: T;
    try { out = await run(); } finally { installSampleKernel(previous); }
    if (kernel.stats.declined !== declined) {
      throw new RiemannContractError("PROVIDER_UNAVAILABLE", `The ${kernel.kernelId} kernel declined a ${side} call, so the reference would have been timed.`, { reason: "kernel_declined" });
    }
    return out;
  }
  return {
    descriptor: { ...reference.descriptor, armId },
    encode: (input, ctx) => withKernel("forward", () => reference.encode(input, ctx)),
    decode: (artifact, ctx) => withKernel("inverse", () => reference.decode(artifact, ctx)),
    async conformance(input, artifact) {
      const previous = installSampleKernel(null);
      let expected: Uint8Array;
      try { expected = (await reference.encode(input, { now: () => BigInt(0) })).artifact; } finally { installSampleKernel(previous); }
      if (expected.length !== artifact.length) return `${armId} wrote ${artifact.length} bytes where ${parsed.baseArmId} writes ${expected.length}.`;
      for (let i = 0; i < expected.length; i++) {
        if (expected[i] !== artifact[i]) return `${armId} differs from ${parsed.baseArmId} at byte ${i}.`;
      }
      return null;
    },
  };
}
