/**
 * H-SPEC-1 experiment loop (P09-T04..T06): the declared development grid, selection on development only, then ONE
 * held-out pass with the selected and the matched configurations, then the frozen verdict. Every trial is
 * encode → ledger invariant → independent decode → SHA-256 equality BEFORE its size is recorded; a trial that fails
 * any of those is recorded as failed (never dropped) and stops the run (correctness first).
 */
import { performance } from "node:perf_hooks";

import { encode, decode, checkLedger, sampleBytesLE, sha256Hex, type BasisId, type EncodeParams, type Ledger } from "./codec.ts";
import { H_SPEC_1_PROTOCOL as P, type SpectralSplit } from "./protocol.ts";
import { dctSteps, randomSteps, zetaOrdinates, zetaSteps, type OrdinateTable } from "./ordinates.ts";
import { syntheticFile, type SignalFile } from "./signals.ts";

export const TRIAL_SCHEMA = "riemann-spectral-trial/v1";

export interface Config {
  basis: BasisId;
  k: number;
  blockSize: number;
  /** Frequency scale f (zeta/random only); null otherwise. */
  scale: number | null;
}

export interface SpectralTrial {
  schema: typeof TRIAL_SCHEMA;
  trialIndex: number;
  phase: SpectralSplit;
  purpose: "grid" | "selected" | "matched" | "selected+matched";
  family: string;
  fileId: string;
  origin: SignalFile["origin"];
  sourceGroup: string;
  sampleType: SignalFile["type"];
  sampleCount: number;
  inputBytes: number;
  inputSha256: string;
  config: Config;
  precisionBits: number;
  zstdLevel: number;
  outcome: "ok" | "failed";
  reason: { code: string; detail: string } | null;
  restoredSha256: string | null;
  ledger: Ledger | null;
  totalBytes: number | null;
  encodeMs: number | null;
  decodeMs: number | null;
}

export const configKey = (c: Config) => `${c.basis}|k${c.k}|B${c.blockSize}|f${c.scale ?? "-"}`;

/** The declared development grid, in a fixed order. */
export function declaredGrid(): Config[] {
  const out: Config[] = [{ basis: "raw-zstd", k: 0, blockSize: P.blockSizes[0], scale: null }];
  for (const B of P.blockSizes) out.push({ basis: "none", k: 0, blockSize: B, scale: null });
  for (const k of P.ks) {
    for (const B of P.blockSizes) {
      out.push({ basis: "dct", k, blockSize: B, scale: null });
      out.push({ basis: "fourier", k, blockSize: B, scale: null });
      out.push({ basis: "lpc", k, blockSize: B, scale: null });
      for (const f of P.scales) {
        out.push({ basis: "zeta", k, blockSize: B, scale: f });
        out.push({ basis: "random", k, blockSize: B, scale: f });
      }
    }
  }
  return out;
}

export function paramsFor(c: Config, ordinates: readonly number[]): EncodeParams {
  const base = { basis: c.basis, k: c.k, blockSize: c.blockSize, precisionBits: P.precisionBits, zstdLevel: P.zstdLevel };
  if (c.basis === "zeta") return { ...base, steps: zetaSteps(c.k, c.blockSize, c.scale!, ordinates) };
  if (c.basis === "random") return { ...base, steps: randomSteps(c.k, c.blockSize, c.scale!, P.randomBasisDomain) };
  return base;
}

export function runTrial(file: SignalFile, c: Config, ordinates: readonly number[], phase: SpectralSplit, purpose: SpectralTrial["purpose"], trialIndex: number, inputSha256: string): SpectralTrial {
  const width = file.type === "i16" ? 2 : 4;
  const trial: SpectralTrial = {
    schema: TRIAL_SCHEMA,
    trialIndex,
    phase,
    purpose,
    family: file.family,
    fileId: file.fileId,
    origin: file.origin,
    sourceGroup: file.sourceGroup,
    sampleType: file.type,
    sampleCount: file.samples.length,
    inputBytes: file.samples.length * width,
    inputSha256,
    config: c,
    precisionBits: P.precisionBits,
    zstdLevel: P.zstdLevel,
    outcome: "failed",
    reason: null,
    restoredSha256: null,
    ledger: null,
    totalBytes: null,
    encodeMs: null,
    decodeMs: null,
  };
  try {
    const params = paramsFor(c, ordinates);
    const t0 = performance.now();
    const enc = encode(file.samples, file.type, params);
    const t1 = performance.now();
    try { checkLedger(enc.ledger, enc.bytes); } catch (e) { trial.reason = { code: "size_invariant", detail: String((e as Error).message).slice(0, 300) }; return trial; }
    const t2 = performance.now();
    const back = decode(enc.bytes);
    const t3 = performance.now();
    trial.restoredSha256 = sha256Hex(back.sampleBytes);
    if (trial.restoredSha256 !== inputSha256) { trial.reason = { code: "restoration_mismatch", detail: "decoded samples differ from the input" }; return trial; }
    trial.outcome = "ok";
    trial.ledger = enc.ledger;
    trial.totalBytes = enc.ledger.total;
    trial.encodeMs = t1 - t0;
    trial.decodeMs = t3 - t2;
  } catch (e) {
    trial.reason = { code: (e as { code?: string }).code ?? "encode_error", detail: String((e as Error).message).slice(0, 300) };
  }
  return trial;
}

export interface Selection {
  family: string;
  basis: BasisId;
  config: Config;
  developmentBytes: number;
  developmentInputBytes: number;
}

export interface HeldOutRow {
  family: string;
  basis: BasisId;
  config: Config;
  heldOutBytes: number;
  heldOutInputBytes: number;
  files: number;
}

export interface FamilyVerdict {
  family: string;
  designedControl: boolean;
  zetaConfig: Config;
  zetaBytes: number;
  matched: Array<{ basis: BasisId; config: Config; bytes: number; zetaMinusControl: number; ratio: number; outcome: "zeta_wins" | "zeta_loses" | "tie" }>;
  supported: boolean;
}

export interface SpectralSummary {
  protocol: typeof P;
  ordinates: OrdinateTable;
  frequencyComparison: { k: number; blockSize: number; scale: number; zetaSteps: number[]; dctSteps: number[] };
  families: Array<{ family: string; origin: string; development: string[]; heldOut: string[]; provenance: string[] }>;
  development: { trials: number; failed: number };
  selections: Selection[];
  heldOut: { selected: HeldOutRow[]; matched: HeldOutRow[]; trials: number; failed: number };
  verdicts: FamilyVerdict[];
  outcome: "completed" | "stopped_on_failure" | "truncated";
  stoppedBy: null | "first_correctness_failure" | "wall_budget" | "rss_budget";
  hypothesisResult: "supported_on_some_families" | "not_supported" | "inconclusive";
  heldOutLosses: number;
  timing: { developmentMs: number; heldOutMs: number; generateMs: number; totalMs: number };
}

export interface RunOptions {
  /** Synthetic families to run (default: all declared). */
  families?: readonly string[];
  /** Real files already parsed and split by realFiles(). */
  real?: readonly SignalFile[];
  /** Files per split per synthetic family (default protocol value; smaller only for tests). */
  filesPerSplit?: number;
  deadlineMs?: number;
  maxRssBytes?: number;
  /**
   * Run the ONE held-out pass and the frozen verdict after selection (default true, the full protocol). False stops
   * after selection on development: a development run that reads no held-out file and makes no verdict.
   */
  heldOutPass?: boolean;
  onTrial: (t: SpectralTrial) => void;
}

function better(a: { bytes: number; c: Config }, b: { bytes: number; c: Config }): boolean {
  if (a.bytes !== b.bytes) return a.bytes < b.bytes;
  if (a.c.k !== b.c.k) return a.c.k < b.c.k;
  if (a.c.blockSize !== b.c.blockSize) return a.c.blockSize < b.c.blockSize;
  return a.c.scale === 1 && b.c.scale !== 1;
}

export function runSpectralExperiment(opts: RunOptions): SpectralSummary {
  const T0 = performance.now();
  const ord = zetaOrdinates(P.zetaOrdinateCount);
  const ordinates = ord.ordinates;
  const families = [...(opts.families ?? P.syntheticFamilies)];
  const perSplit = opts.filesPerSplit ?? P.filesPerSplit;
  const grid = declaredGrid();
  let trialIndex = 0;
  let stoppedBy: SpectralSummary["stoppedBy"] = null;
  let generateMs = 0;
  let devFailed = 0;
  let devTrials = 0;
  const budgetHit = (): boolean => {
    if (opts.deadlineMs !== undefined && performance.now() > opts.deadlineMs) { stoppedBy = "wall_budget"; return true; }
    if (opts.maxRssBytes !== undefined && process.memoryUsage().rss > opts.maxRssBytes) { stoppedBy = "rss_budget"; return true; }
    return false;
  };

  const realByFamily = new Map<string, SignalFile[]>();
  for (const f of opts.real ?? []) {
    const list = realByFamily.get(f.family) ?? [];
    list.push(f);
    realByFamily.set(f.family, list);
  }
  const allFamilies = [...families, ...[...realByFamily.keys()].sort()];
  const filesOf = (family: string, split: SpectralSplit): SignalFile[] => {
    const real = realByFamily.get(family);
    if (real) return real.filter((f) => f.split === split);
    const g0 = performance.now();
    const out: SignalFile[] = [];
    for (let i = 0; i < perSplit; i++) out.push(syntheticFile(family, split, i, ordinates));
    generateMs += performance.now() - g0;
    return out;
  };
  const familyInfo: SpectralSummary["families"] = [];

  // ---- development grid ----
  const tDev = performance.now();
  const devTotals = new Map<string, Map<string, { bytes: number; input: number; c: Config; files: number }>>();
  outer: for (const family of allFamilies) {
    const dev = filesOf(family, "development");
    const sums = new Map<string, { bytes: number; input: number; c: Config; files: number }>();
    devTotals.set(family, sums);
    familyInfo.push({ family, origin: dev[0]?.origin ?? "none", development: dev.map((f) => f.fileId), heldOut: [], provenance: [...new Set(dev.map((f) => f.provenance))] });
    for (const file of dev) {
      const sha = sha256Hex(sampleBytesLE(file.samples, file.type));
      for (const c of grid) {
        if (budgetHit()) break outer;
        const t = runTrial(file, c, ordinates, "development", "grid", trialIndex++, sha);
        devTrials++;
        opts.onTrial(t);
        if (t.outcome !== "ok") { devFailed++; stoppedBy = "first_correctness_failure"; break outer; }
        const key = configKey(c);
        const s = sums.get(key) ?? { bytes: 0, input: 0, c, files: 0 };
        s.bytes += t.totalBytes!;
        s.input += t.inputBytes;
        s.files++;
        sums.set(key, s);
      }
    }
  }
  const developmentMs = performance.now() - tDev;

  // ---- selection (development only) ----
  const selections: Selection[] = [];
  const complete = stoppedBy === null;
  if (complete) {
    for (const family of allFamilies) {
      const sums = devTotals.get(family)!;
      const bases = [...new Set(grid.map((c) => c.basis))];
      for (const basis of bases) {
        let best: { bytes: number; c: Config; input: number } | null = null;
        for (const s of sums.values()) {
          if (s.c.basis !== basis) continue;
          const cand = { bytes: s.bytes, c: s.c, input: s.input };
          if (!best || better(cand, best)) best = cand;
        }
        if (best) selections.push({ family, basis, config: best.c, developmentBytes: best.bytes, developmentInputBytes: best.input });
      }
    }
  }

  // ---- one held-out pass ----
  const tHeld = performance.now();
  const selectedRows: HeldOutRow[] = [];
  const matchedRows: HeldOutRow[] = [];
  let heldTrials = 0;
  let heldFailed = 0;
  if (complete && opts.heldOutPass !== false) {
    heldOut: for (const family of allFamilies) {
      const sel = selections.filter((s) => s.family === family);
      const zeta = sel.find((s) => s.basis === "zeta")!;
      const sums = devTotals.get(family)!;
      // matched configs at zeta's (k, B)
      const matched: Config[] = [];
      for (const basis of ["dct", "fourier", "lpc", "none", "raw-zstd", "random", "zeta"] as BasisId[]) {
        if (basis === "zeta") { matched.push(zeta.config); continue; }
        if (basis === "raw-zstd") { matched.push({ basis, k: 0, blockSize: P.blockSizes[0], scale: null }); continue; }
        if (basis === "none") { matched.push({ basis, k: 0, blockSize: zeta.config.blockSize, scale: null }); continue; }
        if (basis === "random") {
          // random's own development-selected f at zeta's (k, B)
          let best: { bytes: number; c: Config } | null = null;
          for (const s of sums.values()) {
            if (s.c.basis !== "random" || s.c.k !== zeta.config.k || s.c.blockSize !== zeta.config.blockSize) continue;
            if (!best || better({ bytes: s.bytes, c: s.c }, best)) best = { bytes: s.bytes, c: s.c };
          }
          matched.push(best!.c);
          continue;
        }
        matched.push({ basis, k: zeta.config.k, blockSize: zeta.config.blockSize, scale: null });
      }
      const selectedKeys = new Set(sel.map((s) => configKey(s.config)));
      const matchedKeys = new Set(matched.map(configKey));
      const runs = new Map<string, Config>();
      for (const s of sel) runs.set(configKey(s.config), s.config);
      for (const c of matched) runs.set(configKey(c), c);
      const held = filesOf(family, "held-out");
      familyInfo.find((f) => f.family === family)!.heldOut = held.map((f) => f.fileId);
      const totals = new Map<string, { bytes: number; input: number; files: number }>();
      for (const file of held) {
        const sha = sha256Hex(sampleBytesLE(file.samples, file.type));
        for (const [key, c] of runs) {
          if (budgetHit()) break heldOut;
          const purpose = selectedKeys.has(key) && matchedKeys.has(key) ? "selected+matched" : selectedKeys.has(key) ? "selected" : "matched";
          const t = runTrial(file, c, ordinates, "held-out", purpose, trialIndex++, sha);
          heldTrials++;
          opts.onTrial(t);
          if (t.outcome !== "ok") { heldFailed++; stoppedBy = "first_correctness_failure"; break heldOut; }
          const s = totals.get(key) ?? { bytes: 0, input: 0, files: 0 };
          s.bytes += t.totalBytes!;
          s.input += t.inputBytes;
          s.files++;
          totals.set(key, s);
        }
      }
      for (const s of sel) {
        const v = totals.get(configKey(s.config));
        if (v) selectedRows.push({ family, basis: s.basis, config: s.config, heldOutBytes: v.bytes, heldOutInputBytes: v.input, files: v.files });
      }
      for (const c of matched) {
        const v = totals.get(configKey(c));
        if (v) matchedRows.push({ family, basis: c.basis, config: c, heldOutBytes: v.bytes, heldOutInputBytes: v.input, files: v.files });
      }
    }
  }
  const heldOutMs = performance.now() - tHeld;

  // ---- frozen verdict ----
  const verdicts: FamilyVerdict[] = [];
  let heldOutLosses = 0;
  if (stoppedBy === null) {
    for (const family of allFamilies) {
      const rows = matchedRows.filter((r) => r.family === family);
      const z = rows.find((r) => r.basis === "zeta");
      if (!z) continue;
      const designed = (P.designedControls as readonly string[]).includes(family);
      const matched = rows.filter((r) => r.basis !== "zeta").map((r) => {
        const d = z.heldOutBytes - r.heldOutBytes;
        const outcome: "zeta_wins" | "zeta_loses" | "tie" = d < 0 ? "zeta_wins" : d > 0 ? "zeta_loses" : "tie";
        return { basis: r.basis, config: r.config, bytes: r.heldOutBytes, zetaMinusControl: d, ratio: z.heldOutBytes / r.heldOutBytes, outcome };
      });
      const supported = matched.every((m) => m.outcome === "zeta_wins");
      if (!designed) heldOutLosses += matched.filter((m) => m.outcome !== "zeta_wins").length;
      verdicts.push({ family, designedControl: designed, zetaConfig: z.config, zetaBytes: z.heldOutBytes, matched, supported });
    }
  }
  const evidence = verdicts.filter((v) => !v.designedControl);
  const hypothesisResult: SpectralSummary["hypothesisResult"] = stoppedBy !== null || evidence.length === 0
    ? "inconclusive"
    : evidence.some((v) => v.supported) ? "supported_on_some_families" : "not_supported";
  const k = 16;
  const B = 1024;
  return {
    protocol: P,
    ordinates: ord,
    frequencyComparison: { k, blockSize: B, scale: 1, zetaSteps: zetaSteps(k, B, 1, ordinates), dctSteps: dctSteps(k, B) },
    families: familyInfo,
    development: { trials: devTrials, failed: devFailed },
    selections,
    heldOut: { selected: selectedRows, matched: matchedRows, trials: heldTrials, failed: heldFailed },
    verdicts,
    outcome: stoppedBy === "first_correctness_failure" ? "stopped_on_failure" : stoppedBy ? "truncated" : "completed",
    stoppedBy,
    hypothesisResult,
    heldOutLosses,
    timing: { developmentMs, heldOutMs, generateMs, totalMs: performance.now() - T0 },
  };
}
