/**
 * P14-T02/T06 — loader for the OPTIONAL native sample-pipeline kernel (native/riemann/, built by
 * scripts/riemann/build-native.mjs). SERVER ONLY. RESEARCH ONLY: it accelerates the reference pipeline in
 * lib/riemann/benchmarks/sample-transforms.ts and defines no format; nothing installs it by default.
 *
 * The kernel is admitted only when EVERY check passes, otherwise the loader returns a typed refusal and the
 * TypeScript reference stays the implementation:
 *  - platform_unqualified  the host is not linux/arm64 (the only architecture it was measured on; P14-T07)
 *  - not_configured        no addon path was given (option or ZB_RIEMANN_NATIVE_KERNEL)
 *  - not_built             the path is not a regular file
 *  - load_failed           the dynamic loader refused it (wrong ABI, wrong architecture, corrupt file)
 *  - abi_mismatch          the addon's ABI version or shape differs from NATIVE_SAMPLE_KERNEL_ABI
 *  - self_test_failed      the addon's bytes differ from the reference on the built-in conformance vectors
 * Installed, the kernel runs inside the caller's own process and resource scope: one synchronous call on the calling
 * thread, no threads, no daemon, output sized exactly. A call it declines (input over 64 MiB, an invalid stream, a
 * spec it does not know) falls back to the reference, which raises the reference's own error.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";

import {
  forwardSamplesReference,
  inverseSamplesReference,
  type SampleKernel,
  type SampleSpec,
} from "./benchmarks/sample-transforms.ts";

export const NATIVE_SAMPLE_KERNEL_ABI = 1;
export const NATIVE_QUALIFIED_HOSTS: readonly string[] = ["linux/arm64"];

export type NativeRefusalReason = "platform_unqualified" | "not_configured" | "not_built" | "load_failed" | "abi_mismatch" | "self_test_failed";

/** The addon's JavaScript surface (native/riemann/zbr_napi.c). A number result is a ZBR_E_* refusal code. */
export interface NativeSampleAddon {
  info(): { abi: number; kernel: string; build: string };
  forward(input: Uint8Array, spec: Int32Array): Uint8Array | number;
  inverse(stream: Uint8Array, spec: Int32Array): Uint8Array | number;
}

export interface NativeKernelStats {
  forwardCalls: number;
  inverseCalls: number;
  declined: number;
}

export interface LoadedNativeKernel extends SampleKernel {
  readonly build: string;
  readonly sha256: string;
  readonly stats: NativeKernelStats;
}

export type NativeLoadResult =
  | { ok: true; kernel: LoadedNativeKernel }
  | { ok: false; reason: NativeRefusalReason; detail: string };

export interface NativeLoadOptions {
  /** Absolute path of the built addon; defaults to process.env.ZB_RIEMANN_NATIVE_KERNEL. */
  path?: string | null;
  /** For tests: the host to qualify (defaults to this process's platform and architecture). */
  platform?: string;
  arch?: string;
  /** For tests: supplies the addon instead of the dynamic loader. */
  loadAddon?: (path: string) => NativeSampleAddon;
}

const INTER: Record<SampleSpec["inter"], number> = { none: 0, modmat: 1 };
const PREDICTOR: Record<SampleSpec["predictor"], number> = { none: 0, delta: 1, lift53: 2 };
const LAYOUT: Record<SampleSpec["layout"], number> = { words: 0, planes: 1 };

function specVector(spec: SampleSpec): Int32Array {
  return Int32Array.of(spec.width, spec.channels, INTER[spec.inter], PREDICTOR[spec.predictor], spec.levels, LAYOUT[spec.layout]);
}

function refuse(reason: NativeRefusalReason, detail: string): NativeLoadResult {
  return { ok: false, reason, detail };
}

/** Deterministic conformance vectors: every stage combination, widths 2–4, 1–3 channels, partial frames, extremes, ties. */
export function selfTestCases(): { bytes: Uint8Array; spec: SampleSpec }[] {
  const cases: { bytes: Uint8Array; spec: SampleSpec }[] = [];
  let state = 0x9e3779b9;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state; };
  for (const width of [2, 3, 4] as const) {
    for (const channels of [1, 2, 3]) {
      for (const inter of ["none", "modmat"] as const) {
        for (const predictor of ["none", "delta", "lift53"] as const) {
          for (const layout of ["words", "planes"] as const) {
            const frames = 4096 + 37 + channels;
            const bytes = new Uint8Array(frames * width * channels + (width * channels - 1));
            let walk = 0;
            for (let i = 0; i < bytes.length; i++) {
              if (i % width === 0) walk += (next() % 9) - 4;
              bytes[i] = i < width * channels * 3 ? (i % 2 ? 0x80 : 0x7f) : i % width === width - 1 ? (walk >> 8) & 0xff : (walk + (next() & 3)) & 0xff;
            }
            cases.push({ bytes, spec: { width, channels, inter, predictor, levels: predictor === "lift53" ? 4 : 1, layout } });
          }
        }
      }
    }
  }
  // Ties: on silence every modular candidate costs the same, and the reference keeps the first (identity).
  for (const width of [2, 3, 4] as const) {
    for (const channels of [2, 3]) cases.push({ bytes: new Uint8Array((4096 + 5) * width * channels), spec: { width, channels, inter: "modmat", predictor: "delta", levels: 1, layout: "planes" } });
  }
  return cases;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function runSelfTest(addon: NativeSampleAddon): string | null {
  for (const { bytes, spec } of selfTestCases()) {
    const v = specVector(spec);
    const ref = forwardSamplesReference(bytes, spec);
    const got = addon.forward(bytes, v);
    if (!(got instanceof Uint8Array) || !sameBytes(got, ref)) return `forward differs for ${JSON.stringify(spec)}`;
    const back = addon.inverse(ref, v);
    if (!(back instanceof Uint8Array) || !sameBytes(back, bytes)) return `inverse differs for ${JSON.stringify(spec)}`;
    if (spec.inter === "modmat") {
      // A stream the reference refuses must be declined, never decoded: corrupt the side-information version byte.
      const bad = ref.slice();
      bad[0] ^= 0xff;
      if (typeof addon.inverse(bad, v) !== "number") return `a corrupt stream was decoded for ${JSON.stringify(spec)}`;
    }
  }
  return null;
}

/** Loads, checks and wraps the addon. Never throws; never installs anything (see installSampleKernel). */
export function loadNativeSampleKernel(options: NativeLoadOptions = {}): NativeLoadResult {
  const host = `${options.platform ?? process.platform}/${options.arch ?? process.arch}`;
  if (!NATIVE_QUALIFIED_HOSTS.includes(host)) return refuse("platform_unqualified", `${host} is not a qualified host for the native kernel.`);
  const path = options.path === undefined ? process.env.ZB_RIEMANN_NATIVE_KERNEL ?? null : options.path;
  if (!path) return refuse("not_configured", "No native kernel path is configured.");
  let sha256: string;
  try {
    if (!statSync(path).isFile()) return refuse("not_built", "The native kernel path is not a regular file.");
    sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return refuse("not_built", "The native kernel has not been built at the configured path.");
  }
  let addon: NativeSampleAddon;
  try {
    addon = options.loadAddon ? options.loadAddon(path) : (createRequire(import.meta.url)(path) as NativeSampleAddon);
  } catch (error) {
    return refuse("load_failed", `The dynamic loader refused the native kernel: ${String((error as Error)?.message ?? error).slice(0, 200)}`);
  }
  let info: { abi: number; kernel: string; build: string };
  try {
    info = addon.info();
  } catch {
    return refuse("abi_mismatch", "The native kernel has no readable info().");
  }
  if (!info || info.abi !== NATIVE_SAMPLE_KERNEL_ABI || info.kernel !== "zbr_samples" || typeof addon.forward !== "function" || typeof addon.inverse !== "function") {
    return refuse("abi_mismatch", `The native kernel reports ABI ${String(info?.abi)}; this loader requires ${NATIVE_SAMPLE_KERNEL_ABI}.`);
  }
  let problem: string | null;
  try {
    problem = runSelfTest(addon);
  } catch (error) {
    problem = `the self-test threw: ${String((error as Error)?.message ?? error).slice(0, 200)}`;
  }
  if (problem) return refuse("self_test_failed", `The native kernel failed its conformance self-test: ${problem}.`);
  const stats: NativeKernelStats = { forwardCalls: 0, inverseCalls: 0, declined: 0 };
  const kernel: LoadedNativeKernel = {
    kernelId: `native:zbr_samples/abi${info.abi}`,
    build: String(info.build),
    sha256,
    stats,
    forward(bytes, spec) {
      stats.forwardCalls++;
      const r = addon.forward(bytes, specVector(spec));
      if (r instanceof Uint8Array) return r;
      stats.declined++;
      return null;
    },
    inverse(stream, spec) {
      stats.inverseCalls++;
      const r = addon.inverse(stream, specVector(spec));
      if (r instanceof Uint8Array) return r;
      stats.declined++;
      return null;
    },
  };
  return { ok: true, kernel };
}
