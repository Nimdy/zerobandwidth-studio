import { currentCompletedEarlyFacePrismTake, readCompletedEarlyFacePrismCertificationRecords, type CompletedEarlyFacePrismTarget } from "@/lib/lab/prism-early-face-parity-reader";
import { earlyFacePrismScopeSummary } from "@/lib/lab/prism-early-face-parity";
import "server-only";

import { createHash } from "node:crypto";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { currentExactPrismTake } from "@/lib/lab/prism-parity-intake-server";
import { readExactPrismRuntimeRecords } from "@/lib/lab/prism-parity-reader-server";
import { exactPrismScopeSummary, parseExactPrismConfiguration, type ExactPrismConfiguration } from "@/lib/lab/prism-exact-configuration";
import { LAB_BENCH_EVENT_KEY } from "@/lib/lab/lab-settle-evidence-server";
import { labPrismTapStampHolds, labPrismTapStampNow, labPrismTapsFromReceipt, readLabPrismTapBytes, type LabPrismTapStamp } from "@/lib/lab/lab-prism-taps-server";
import { readLabRun, readLabRunIntent } from "@/lib/lab/lab-store";
import {
  labPrismCertification,
  labPrismParityRecords,
  type LabPrismCertification,
  type LabPrismParityRecord,
  type ExactPrismDecodedScope,
  type LabPrismStreamStanding,
} from "@/lib/lab/prism-parity-verdicts";
import {
  PRISM_DERIVATION_VERSION,
  asVideoLatent,
  deriveArmStep,
  latentRgb,
  parseSafetensors,
  PrismTensorError,
  prismDerivationSelftest,
  realStepRuler,
  type PrismArmStep,
  type PrismRealRuler,
  type PrismSelftest,
  type VideoLatent,
} from "@/lib/lab/viz/prism-derive";
import { LTXAV_LATENT_RGB_SOURCE } from "@/lib/lab/viz/ltxav-latent-rgb";
import { PRISM_LABELS, prismArmLabel, prismSongLabel, type PrismArmLabel } from "@/lib/lab/viz/prism-labels";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptJsonObject } from "@/lib/receipts/types";
import { refusalText } from "@/lib/server/refusal-text";

/**
 * THE PRISM, DERIVED FROM THE TAKE'S OWN TENSORS
 * (`GET /api/lab/runs/[id]/prism`, Visualize v2 #1, 2026-09-27).
 *
 * A READ. It reads a Prism take's tap files ONLY through
 * `readLabPrismTapBytes` (lib/lab/lab-prism-taps-server.ts), which refuses any
 * file whose bytes do not re-hash to the SHA-256 the Run's receipt records
 * (409), a pruned one (410) and any path the receipt does not list (400); it
 * derives with lib/lab/viz/prism-derive.ts and writes nothing: no cache file,
 * no temporary tensor. Results are kept in memory keyed by the SHA-256s of the
 * exact files they were derived from and the derivation's version, so a
 * cached answer is by construction the answer for those bytes; and a cached
 * answer is served only while every one of those files keeps the size,
 * mtime, change time, inode and device the verified read saw, so a file
 * changed or pruned after it was derived is read again, and refused, even
 * when its mtime was set back (the change time cannot be). One derivation
 * runs at a time.
 *
 * Before its first answer in a process it runs `prismDerivationSelftest`, and
 * while any check fails it refuses every answer but the selftest itself (500,
 * naming the failed checks), a revalidation included.
 *
 * Every answer carries its standing under the lane's recorded parity verdict
 * (lib/lab/prism-parity-verdicts.ts): observational only where that verdict
 * certifies this take's package, revision, pack, memory policy and stream,
 * with its tensors re-hashed at adoption (the receipt's `cockpitVerified`);
 * otherwise an "unverified observation"; the break-test never. And per ARM:
 * an arm the gate never exercised is never observational (the index's
 * `standing.arms`, and the X-Prism-Standing of that arm's step, map and
 * depiction). The standing is read at
 * request time, so the ETag names the verdict records too and every answer is
 * `no-cache` (revalidated, 304 when nothing changed). No prompt, negative or
 * other words are in any answer: the text arms' words never leave the take.
 *
 *   (no kind)             the index: stages, steps, sigmas, every arm's
 *                         scalars per step, the real ruler, labels, standing
 *   kind=step             stage, step, arm: one arm at one step, with the
 *                         per-latent-frame values and the map's statistics
 *   kind=map              the same step's token map, Float32 little-endian,
 *                         frames x height x width (X-Prism-Shape)
 *   kind=depiction        stage, step, of=real|<arm>: that prediction through
 *                         ComfyUI's LTXAV preview table, RGB bytes, frames x
 *                         height x width x 3: a depiction, never a decode
 *   kind=selftest         the derivation's selftest, as run by this process
 */

export type LabPrismDeriveKind = "index" | "step" | "map" | "depiction" | "selftest";

export function labPrismDeriveKind(value: string | null): LabPrismDeriveKind | null {
  if (value === null || value === "") return "index";
  return value === "index" || value === "step" || value === "map" || value === "depiction" || value === "selftest" ? value : null;
}

export interface LabPrismDeriveDependencies {
  readTaps: typeof labPrismTapsFromReceipt;
  readTake: (runId: string) => LabPrismTake | null;
  records: (runId: string) => readonly LabPrismParityRecord[];
  selftest: () => PrismSelftest;
  outputDir: string;
  now: () => number;
}

/** What the Prism needs from the take's own records, never its words. */
export interface LabPrismTake {
  readonly completedWorkloadTarget?: CompletedEarlyFacePrismTarget | null;
  readonly earlyFaceObservationRequested?: boolean;
  readonly exactDecodedScope?: ExactPrismDecodedScope | null;
  readonly exactConfiguration?: ExactPrismConfiguration | null;
  readonly packageId: string;
  readonly revisionId: string | null;
  readonly width: number | null;
  readonly height: number | null;
  /** The ComfyUI memory policy the guardian read when the take loaded (its Lab Run's `memoryPolicy.id`). */
  readonly memoryPolicy: string | null;
  /** SHA-256 of the take's decoded video planes, from its receipt's measurements:lab-bench:v1, when that measured this take's output. */
  readonly decodedPlanesSha256: string | null;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * The digest of the take's decoded video planes from its receipt's
 * measurements:lab-bench:v1, only where that measurement names the same
 * output the taps were adopted against (`artifactSha256`).
 */
export function labPrismDecodedPlanesSha256(receipt: ReturnType<typeof readGenerationReceipt>, artifactSha256: string | null): string | null {
  if (receipt.status !== "available" || !artifactSha256) return null;
  const event = receipt.history.find((candidate) => candidate.eventKey === LAB_BENCH_EVENT_KEY && candidate.state === "present");
  const payload = object(event?.payload);
  if (payload?.artifactSha256 !== artifactSha256 || !Array.isArray(payload.measurements)) return null;
  const planes = payload.measurements.map(object).find((measurement) => measurement?.name === "decodedPlanesSha256");
  const sha256 = object(planes?.value)?.sha256;
  return typeof sha256 === "string" && SHA256_HEX.test(sha256) ? sha256 : null;
}

/** The take's package and revision from its receipt, its size from the slot values it was admitted with (numbers only), its memory policy and its decoded planes' digest. */
export function readLabPrismTake(runId: string): LabPrismTake | null {
  const run = readLabRun(runId);
  if (!run) return null;
  const receipt = readGenerationReceipt(runId);
  const packagePayload = object(receipt.links?.["workflow-package"]?.latestEvent?.payload);
  const slots = object(readLabRunIntent(runId)?.slotValues);
  const size = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null);
  const policy = run.memoryPolicy?.id;
  const exact = currentExactPrismTake(runId);
  const source = object(object(packagePayload?.resource)?.sourceSnapshot);
  const opted = source?.version === 2 || Boolean(source && Object.hasOwn(source, "earlyFaceObservation"));
  const completed = opted ? currentCompletedEarlyFacePrismTake(runId) : null;
  return {
    earlyFaceObservationRequested: opted,
    completedWorkloadTarget: completed,
    exactDecodedScope: completed ? { decoder: completed.decoder, frames: completed.frames, pixelFormat: completed.pixelFormat } : exact ? { decoder: exact.facts.decoder as string, frames: exact.facts.frames as number, pixelFormat: exact.facts.pixelFormat as string } : null,
    exactConfiguration: completed ? completed.scope.configuration : exact ? parseExactPrismConfiguration(exact.facts.configuration, exact.gate.lane) : null,
    packageId: run.packageId,
    revisionId: typeof packagePayload?.revisionId === "string" ? packagePayload.revisionId : null,
    width: size(slots?.width),
    height: size(slots?.height),
    memoryPolicy: completed ? completed.memoryPolicy : exact ? exact.facts.memoryPolicy : opted ? null : typeof policy === "string" && policy ? policy : null,
    decodedPlanesSha256: labPrismDecodedPlanesSha256(receipt, labPrismTapsFromReceipt(runId)?.artifactSha256 ?? null),
  };
}

let selftestResult: PrismSelftest | null = null;
function processSelftest(): PrismSelftest {
  selftestResult ??= prismDerivationSelftest();
  return selftestResult;
}

const DEFAULTS: LabPrismDeriveDependencies = {
  readTaps: labPrismTapsFromReceipt,
  readTake: readLabPrismTake,
  records: (runId) => [...labPrismParityRecords(), ...readExactPrismRuntimeRecords(runId), ...readCompletedEarlyFacePrismCertificationRecords(runId)],
  selftest: processSelftest,
  outputDir: OUTPUT_DIR,
  now: () => Date.now(),
};

export class LabPrismDeriveError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "LabPrismDeriveError";
    this.status = status;
  }
}

// ---------------------------------------------------------------- the take's files

interface TapFile {
  readonly path: string;
  readonly sha256: string;
  readonly label: string;
  readonly stream: string;
  readonly eval: number;
  readonly step: number | null;
  readonly sigma: number | null;
  readonly arm: string;
}

interface StageLayout {
  readonly label: string;
  readonly sigmas: readonly number[];
  readonly seed: number | null;
  readonly evals: number;
  readonly real: readonly (TapFile | null)[];
  readonly arms: Readonly<Record<string, readonly (TapFile | null)[]>>;
}

interface TakeLayout {
  readonly runId: string;
  readonly value: GenerationReceiptJsonObject;
  readonly artifactSha256: string;
  readonly arms: readonly string[];
  readonly stages: readonly StageLayout[];
  readonly take: LabPrismTake;
  readonly certification: LabPrismCertification;
  readonly records: readonly LabPrismParityRecord[];
  readonly problems: readonly string[];
}

const SAFE_ARM = /^[a-z]{1,32}$/;
/** More steps than any LTX stage runs; a receipt claiming more is read up to here. */
const MAX_STEPS = 256;

function tapFiles(value: GenerationReceiptJsonObject): TapFile[] {
  const files = Array.isArray(value.files) ? value.files : [];
  const out: TapFile[] = [];
  for (const entry of files) {
    const file = object(entry);
    if (!file || typeof file.path !== "string" || typeof file.sha256 !== "string" || typeof file.label !== "string" || typeof file.stream !== "string") continue;
    if (typeof file.arm !== "string" || !Number.isSafeInteger(file.eval)) continue;
    out.push({
      path: file.path,
      sha256: file.sha256,
      label: file.label,
      stream: file.stream,
      eval: file.eval as number,
      step: Number.isSafeInteger(file.step) ? file.step as number : null,
      sigma: typeof file.sigma === "number" ? file.sigma : null,
      arm: file.arm,
    });
  }
  return out;
}

function layoutOf(runId: string, d: LabPrismDeriveDependencies): TakeLayout {
  const taps = d.readTaps(runId);
  if (!taps) throw new LabPrismDeriveError("That Lab Run's receipt holds no Prism taps.", 404);
  const take = d.readTake(runId);
  if (!take) throw new LabPrismDeriveError("No such Lab Run.", 404);
  const value = taps.value;
  const problems: string[] = [];
  const files = tapFiles(value);
  const arms = (Array.isArray(value.arms) ? value.arms : []).filter((arm): arm is string => typeof arm === "string" && SAFE_ARM.test(arm) && arm !== "real");
  const streams = (Array.isArray(value.streams) ? value.streams : []).map(object).filter((stream): stream is Record<string, unknown> => stream !== null);
  const stages: StageLayout[] = [];
  for (const stream of streams) {
    if (stream.kind !== "guider" || stream.arm !== "real" || typeof stream.label !== "string") continue;
    const label = stream.label;
    const evals = Number.isSafeInteger(stream.evals) && (stream.evals as number) > 0 ? Math.min(stream.evals as number, MAX_STEPS) : 0;
    const sigmas = Array.isArray(stream.sigmas) ? (stream.sigmas as unknown[]).filter((sigma): sigma is number => typeof sigma === "number") : [];
    const pick = (arm: string) => Array.from({ length: evals }, (_, index) =>
      files.find((file) => file.label === label && file.arm === arm && file.stream === `arm-${arm}` && file.eval === index) ?? null);
    const real = pick("real");
    real.forEach((file, index) => { if (!file) problems.push(`${label} step ${index}: the receipt lists no real prediction`); });
    const armFiles: Record<string, readonly (TapFile | null)[]> = {};
    for (const arm of arms) {
      armFiles[arm] = pick(arm);
      armFiles[arm].forEach((file, index) => { if (!file) problems.push(`${label} step ${index}: the receipt lists no ${arm} prediction`); });
    }
    if (sigmas.length !== evals + 1) problems.push(`${label}: ${sigmas.length} sigmas for ${evals} steps`);
    stages.push({ label, sigmas, seed: Number.isSafeInteger(stream.seed) ? stream.seed as number : null, evals, real, arms: armFiles });
  }
  if (stages.length === 0) problems.push("the receipt names no real guider stream");
  const tapsPack = object(value.pack);
  const records = d.records(runId);
  const certification = labPrismCertification({
    earlyFaceObservationRequested: take.earlyFaceObservationRequested,
    runId,
    completedWorkloadTarget: take.completedWorkloadTarget,
    exactConfiguration: take.exactConfiguration,
    exactDecodedScope: take.exactDecodedScope,
    packageId: take.packageId,
    revisionId: take.revisionId,
    tapsPackSha256: typeof tapsPack?.sha256 === "string" ? tapsPack.sha256 : null,
    tapsVerified: value.cockpitVerified === true,
    arms,
    memoryPolicy: take.memoryPolicy,
    decodedPlanesSha256: take.decodedPlanesSha256,
  }, records);
  return { runId, value, artifactSha256: taps.artifactSha256, arms, stages, take, certification, records, problems };
}

// ---------------------------------------------------------------- reading and caching

/**
 * A cached result and the files it was derived from, as the verified read
 * found them. It is served only while every file still has that size, mtime,
 * change time, inode and device (labPrismTapStampHolds); otherwise it is
 * dropped and the next answer reads the files again, which re-hashes them and
 * refuses a changed or pruned one.
 */
interface Stamped<T> {
  readonly value: T;
  readonly stamps: readonly LabPrismTapStamp[];
}

/** One step of one stage: the real ruler and grid, and (with an arm) that arm's derivation. */
interface StepEntry {
  readonly step: PrismArmStep | null;
  readonly ruler: PrismRealRuler;
  readonly grid: { readonly frames: number; readonly height: number; readonly width: number };
}

const STEP_LRU = 64;
const DEPICTION_LRU = 48;
const stepCache = new Map<string, Stamped<StepEntry>>();
const depictionCache = new Map<string, Stamped<{ rgb: Uint8Array; shape: readonly number[] }>>();
let queue: Promise<unknown> = Promise.resolve();

function remember<T>(cache: Map<string, Stamped<T>>, key: string, value: Stamped<T>, size: number): void {
  cache.set(key, value);
  while (cache.size > size) cache.delete(cache.keys().next().value as string);
}

async function recall<T>(cache: Map<string, Stamped<T>>, key: string, outputDir: string): Promise<T | undefined> {
  const known = cache.get(key);
  if (!known) return undefined;
  for (const stamp of known.stamps) {
    const now = await labPrismTapStampNow(stamp.path, outputDir);
    if (!labPrismTapStampHolds(stamp, now)) {
      cache.delete(key);
      return undefined;
    }
  }
  cache.delete(key);
  cache.set(key, known);
  return known.value;
}

/** One derivation at a time: a second request waits for the first rather than doubling the reads. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work);
  queue = next.catch(() => undefined);
  return next;
}

/** Drop the in-memory results and the process's selftest (tests). */
export function resetLabPrismDeriveCache(): void {
  stepCache.clear();
  depictionCache.clear();
  queue = Promise.resolve();
  selftestResult = null;
}

interface LoadedPrediction {
  readonly video: VideoLatent;
  readonly audio: Float32Array | null;
  readonly stamp: LabPrismTapStamp;
}

/** Reads each tap file at most once per answer, only through the re-hashing reader. */
class PredictionLoader {
  private readonly loaded = new Map<string, LoadedPrediction>();
  private readonly layout: TakeLayout;
  private readonly d: LabPrismDeriveDependencies;

  constructor(layout: TakeLayout, d: LabPrismDeriveDependencies) {
    this.layout = layout;
    this.d = d;
  }

  async get(file: TapFile): Promise<LoadedPrediction> {
    const known = this.loaded.get(file.path);
    if (known) return known;
    const read = await readLabPrismTapBytes(this.layout.value, this.layout.runId, file.path, this.d.outputDir);
    if (!read.ok) throw new LabPrismDeriveError(read.error, read.status);
    let tensors;
    try {
      tensors = parseSafetensors(new Uint8Array(read.bytes.buffer, read.bytes.byteOffset, read.bytes.byteLength));
    } catch (error) {
      if (error instanceof PrismTensorError) throw new LabPrismDeriveError(`${file.path}: ${error.message}`, 422);
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
      console.error("Reading a Prism tap's tensors failed", error);
      throw new LabPrismDeriveError(`${file.path} could not be read as tensors.`, 422);
    }
    const video = tensors.get("pred/video");
    if (!video) throw new LabPrismDeriveError(`${file.path} holds no pred/video tensor.`, 422);
    let latent: VideoLatent;
    try {
      latent = asVideoLatent(video, `${file.path} pred/video`);
    } catch (error) {
      if (error instanceof PrismTensorError) throw new LabPrismDeriveError(error.message, 422);
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
      console.error("Reading a Prism tap's video latent failed", error);
      throw new LabPrismDeriveError(`${file.path} pred/video is not a readable video latent.`, 422);
    }
    const prediction = { video: latent, audio: tensors.get("pred/audio")?.data ?? null, stamp: read.stamp };
    this.loaded.set(file.path, prediction);
    return prediction;
  }

  /** Forget every prediction but these paths: a stage-2 prediction is 16.7 MB. */
  keepOnly(paths: readonly (string | null | undefined)[]): void {
    for (const key of [...this.loaded.keys()]) if (!paths.includes(key)) this.loaded.delete(key);
  }
}

function requireSelftest(d: LabPrismDeriveDependencies): void {
  const selftest = d.selftest();
  if (!selftest.ok) {
    const failed = selftest.checks.filter((entry) => !entry.ok).map((entry) => `${entry.name} (${entry.detail})`).join("; ");
    throw new LabPrismDeriveError(`The Prism's derivation failed its own selftest and derives nothing: ${failed}.`, 500);
  }
}

function stageOf(layout: TakeLayout, label: string | null): StageLayout {
  const stage = layout.stages.find((candidate) => candidate.label === label);
  if (!stage) throw new LabPrismDeriveError(`stage must be one of ${layout.stages.map((candidate) => candidate.label).join(", ") || "none"}.`, 400);
  return stage;
}

function stepIndex(stage: StageLayout, raw: string | null): number {
  const index = raw !== null && /^\d{1,3}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(index) || index < 0 || index >= stage.evals) throw new LabPrismDeriveError(`step must be 0 to ${stage.evals - 1} for ${stage.label}.`, 400);
  return index;
}

function armOf(layout: TakeLayout, raw: string | null): string {
  if (!raw || !layout.arms.includes(raw)) throw new LabPrismDeriveError(`arm must be one this take recorded: ${layout.arms.join(", ") || "none"}.`, 400);
  return raw;
}

function fileAt(files: readonly (TapFile | null)[], index: number, what: string): TapFile {
  const file = files[index];
  if (!file) throw new LabPrismDeriveError(`The receipt lists no ${what}.`, 404);
  return file;
}

interface StepFiles {
  readonly real: TapFile;
  readonly arm: TapFile | null;
  readonly previous: TapFile | null;
  readonly next: TapFile | null;
}

function stepFiles(stage: StageLayout, index: number, arm: string | null): StepFiles {
  return {
    real: fileAt(stage.real, index, `real prediction at ${stage.label} step ${index}`),
    arm: arm === null ? null : fileAt(stage.arms[arm], index, `${arm} prediction at ${stage.label} step ${index}`),
    previous: index > 0 ? stage.real[index - 1] : null,
    next: index + 1 < stage.evals ? stage.real[index + 1] : null,
  };
}

/** The derivation's inputs by SHA-256, and its version: a cached answer is the answer for exactly these bytes. */
const stepKey = (files: StepFiles): string =>
  [PRISM_DERIVATION_VERSION, files.real.sha256, files.arm?.sha256 ?? "ruler", files.previous?.sha256 ?? "-", files.next?.sha256 ?? "-"].join(":");

/** One step: the real ruler, and with an arm its derivation against the real prediction and its neighbours. */
async function stepEntry(stage: StageLayout, index: number, arm: string | null, d: LabPrismDeriveDependencies, loader: PredictionLoader): Promise<StepEntry> {
  const files = stepFiles(stage, index, arm);
  const key = stepKey(files);
  const known = await recall(stepCache, key, d.outputDir);
  if (known) return known;
  const real = await loader.get(files.real);
  const previous = files.previous ? await loader.get(files.previous) : null;
  const next = files.next ? await loader.get(files.next) : null;
  const armed = files.arm ? await loader.get(files.arm) : null;
  const entry: StepEntry = {
    ruler: realStepRuler(previous?.video ?? null, real.video, next?.video ?? null),
    step: armed
      ? deriveArmStep({ real: real.video, arm: armed.video, realAudio: real.audio, armAudio: armed.audio, previousReal: previous?.video ?? null, nextReal: next?.video ?? null })
      : null,
    grid: { frames: real.video.frames, height: real.video.height, width: real.video.width },
  };
  const stamps = [real, previous, next, armed].filter((entry): entry is LoadedPrediction => entry !== null).map((entry) => entry.stamp);
  remember(stepCache, key, { value: entry, stamps }, STEP_LRU);
  return entry;
}

// ---------------------------------------------------------------- answers

const round = (value: number | null | undefined, places = 6): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(places)) : null;

function standingOf(standing: LabPrismStreamStanding) {
  return { standing: standing.standing, label: standing.label, reason: standing.reason };
}

/** Every standing the answer carries: the real pass, the audio stream and each arm. */
function standingsOf(certification: LabPrismCertification) {
  return {
    video: standingOf(certification.video),
    audio: standingOf(certification.audio),
    arms: Object.fromEntries(Object.entries(certification.arms).map(([arm, standing]) => [arm, standingOf(standing)])),
  };
}

/** An arm's own standing; an arm the certification does not name is an unverified observation, never observational. */
function armStanding(layout: TakeLayout, arm: string): LabPrismStreamStanding {
  return layout.certification.arms[arm] ?? { standing: "unverified-observation", label: "unverified observation", reason: `No standing was derived for ${arm}.` };
}

function verdictOf(record: LabPrismParityRecord | null) {
  if (!record) return null;
  return {
    completedWorkload: record.completedWorkloadScope ? earlyFacePrismScopeSummary(record.completedWorkloadScope) : null,
    lane: record.lane,
    state: record.state,
    verdict: record.verdict,
    scope: record.scope,
    streams: record.streams,
    audio: record.audioStatement,
    certifies: record.certifies,
    certifiedRevision: record.certifiedRevision,
    cockpitTapsSha256: record.cockpitTapsSha256,
    exercisedArms: record.exercisedArms,
    memoryPolicy: record.memoryPolicy,
    runs: record.runs.map((run) => ({ role: run.role, runId: run.runId, revision: run.revision, video: run.videoDigest, audio: run.audioDigest, seeds: run.seeds, memoryPolicy: run.memoryPolicy })),
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    verdictFile: record.verdictFile,
    pending: record.pending,
    exactScope: record.exactConfiguration ? exactPrismScopeSummary(record.exactConfiguration) : null,
    receiptEvidence: record.receiptEvidence ?? null,
    exactDecodedScope: record.exactDecodedScope ?? null,
  };
}

function stepScalars(step: PrismArmStep, audioStanding: LabPrismStreamStanding) {
  return {
    relL2: round(step.relL2),
    audioRel: round(step.audioRel),
    audioStanding: audioStanding.label,
    channelConstant: step.channelConstant ? { normShare: round(step.channelConstant.normShare), energyShare: round(step.channelConstant.energyShare) } : null,
    map: { scale: round(step.map.scale), max: round(step.map.max), median: round(step.map.median), p995: round(step.map.p995), top10EnergyShare: round(step.map.top10EnergyShare) },
    direction: { intoStep: round(step.direction.intoStep), outOfStep: round(step.direction.outOfStep) },
  };
}

function rulerOf(ruler: PrismRealRuler) {
  return { intoStep: round(ruler.intoStep), outOfStep: round(ruler.outOfStep) };
}

/** Everything the answer's words depend on: the files, the derivation, and the verdicts read at request time. */
function etagOf(layout: TakeLayout, extra: readonly string[]): string {
  const hash = createHash("sha256");
  hash.update(PRISM_DERIVATION_VERSION);
  hash.update(layout.runId);
  hash.update(`${layout.take.earlyFaceObservationRequested === true}:${layout.take.completedWorkloadTarget?.scope.sha256 ?? "none"}:${layout.take.completedWorkloadTarget?.evidenceSha256 ?? "none"}`);
  for (const record of layout.records) hash.update(`${record.lane}:${record.state}:${record.verdictFile?.sha256 ?? "none"}:${record.receiptEvidence?.sequence ?? "-"}:${record.exactConfiguration?.sha256 ?? "-"}:${record.completedWorkloadScope?.sha256 ?? "v1"}:${record.receiptEvidence?.eventId ?? "none"}`);
  const pack = object(layout.value.pack)?.sha256;
  hash.update(`${layout.take.packageId}:${layout.take.revisionId ?? "-"}:${typeof pack === "string" ? pack : "-"}:${layout.value.cockpitVerified === true}`);
  hash.update(JSON.stringify(standingsOf(layout.certification)));
  for (const part of extra) hash.update(`|${part}`);
  return `"prism-${hash.digest("hex").slice(0, 40)}"`;
}

function armLabels(layout: TakeLayout): PrismArmLabel[] {
  return layout.arms.map((arm) => prismArmLabel(arm, layout.certification.lane));
}

function takeLabels(layout: TakeLayout) {
  const seeds = layout.stages.map((stage) => ({ stage: stage.label, seed: stage.seed }));
  return {
    oneStep: PRISM_LABELS.oneStep,
    depiction: PRISM_LABELS.depiction,
    depictionFrameZero: PRISM_LABELS.depictionFrameZero,
    latentSpace: PRISM_LABELS.latentSpace,
    words: PRISM_LABELS.words,
    map: PRISM_LABELS.map,
    ruler: PRISM_LABELS.ruler,
    direction: PRISM_LABELS.direction,
    channelConstant: PRISM_LABELS.channelConstant,
    seed: PRISM_LABELS.oneSeed(seeds),
    song: prismSongLabel(layout.certification.lane),
  };
}

async function indexOf(layout: TakeLayout, d: LabPrismDeriveDependencies) {
  const started = d.now();
  const stages = [];
  for (const stage of layout.stages) {
    const loader = new PredictionLoader(layout, d);
    const steps = [];
    let grid: StepEntry["grid"] | null = null;
    for (let index = 0; index < stage.evals; index += 1) {
      const real = stage.real[index];
      let ruler: PrismRealRuler | null = null;
      const arms: Record<string, unknown> = {};
      if (real) {
        const present = layout.arms.filter((arm) => stage.arms[arm][index]);
        for (const arm of present) {
          const entry = await stepEntry(stage, index, arm, d, loader);
          ruler ??= entry.ruler;
          grid ??= entry.grid;
          arms[arm] = {
            sha256: stage.arms[arm][index]!.sha256,
            ...stepScalars(entry.step!, layout.certification.audio),
            perLatentFrame: entry.step!.perLatentFrame.map((value) => round(value)),
          };
        }
        if (!ruler) {
          const entry = await stepEntry(stage, index, null, d, loader);
          ruler = entry.ruler;
          grid ??= entry.grid;
        }
      }
      for (const arm of layout.arms) if (!(arm in arms)) arms[arm] = null;
      loader.keepOnly([real?.path, stage.real[index + 1]?.path]);
      steps.push({
        step: index,
        sigma: round(stage.sigmas[index] ?? null, 8),
        sigmaNext: round(stage.sigmas[index + 1] ?? null, 8),
        real: real ? { path: real.path, sha256: real.sha256 } : null,
        ruler: ruler ? rulerOf(ruler) : null,
        arms,
      });
    }
    stages.push({
      stage: stage.label,
      seed: stage.seed,
      sigmas: stage.sigmas,
      grid,
      cellPixels: grid && layout.take.width && layout.take.width % grid.width === 0 && layout.take.height && layout.take.height % grid.height === 0
        ? { width: layout.take.width / grid.width, height: layout.take.height / grid.height }
        : null,
      steps,
    });
  }
  return {
    runId: layout.runId,
    schema: PRISM_DERIVATION_VERSION,
    artifactSha256: layout.artifactSha256,
    packageId: layout.take.packageId,
    revisionId: layout.take.revisionId,
    lane: layout.certification.lane,
    standing: standingsOf(layout.certification),
    verdict: verdictOf(layout.certification.record),
    labels: takeLabels(layout),
    arms: armLabels(layout),
    stages,
    latentFrames: "latent frame 0 is the take's frame 0 alone (the keyframe's); latent frame k is frames 8k-7..8k",
    depictionTable: LTXAV_LATENT_RGB_SOURCE,
    problems: layout.problems,
    computedMs: d.now() - started,
  };
}

export interface LabPrismDeriveQuery {
  readonly kind: LabPrismDeriveKind;
  readonly stage: string | null;
  readonly step: string | null;
  readonly arm: string | null;
  readonly of: string | null;
}

/** What the route answers. A read: nothing is written, and every refusal names its reason. */
export async function labPrismDeriveResponse(
  runId: string,
  query: LabPrismDeriveQuery,
  ifNoneMatch: string | null,
  overrides: Partial<LabPrismDeriveDependencies> = {},
): Promise<Response> {
  const d: LabPrismDeriveDependencies = { ...DEFAULTS, ...overrides };
  if (query.kind === "selftest") return Response.json(d.selftest(), { headers: { "cache-control": "no-store" } });
  try {
    const layout = layoutOf(runId, d);
    const matches = (etag: string) => Boolean(ifNoneMatch && ifNoneMatch.split(",").map((entry) => entry.trim()).includes(etag));
    const headersFor = (etag: string) => ({ ETag: etag, "Cache-Control": "private, no-cache" });
    requireSelftest(d);
    if (query.kind === "index") {
      const etag = etagOf(layout, ["index", ...layout.stages.flatMap((stage) => [...stage.real, ...Object.values(stage.arms).flat()].map((file) => file?.sha256 ?? "-"))]);
      if (matches(etag)) return new Response(null, { status: 304, headers: headersFor(etag) });
      const body = await serial(() => indexOf(layout, d));
      return Response.json(body, { headers: headersFor(etag) });
    }
    const stage = stageOf(layout, query.stage);
    const index = stepIndex(stage, query.step);
    if (query.kind === "depiction") {
      const of = query.of === "real" ? "real" : armOf(layout, query.of);
      const file = fileAt(of === "real" ? stage.real : stage.arms[of], index, `${of} prediction at ${stage.label} step ${index}`);
      const etag = etagOf(layout, ["depiction", LTXAV_LATENT_RGB_SOURCE.fileSha256, file.sha256]);
      const headers = { ...headersFor(etag), "X-Prism-Depiction": PRISM_LABELS.depiction, "X-Prism-Standing": (of === "real" ? layout.certification.video : armStanding(layout, of)).label };
      if (matches(etag)) return new Response(null, { status: 304, headers });
      const key = [PRISM_DERIVATION_VERSION, "depiction", file.sha256].join(":");
      const depiction = await serial(async () => {
        const known = await recall(depictionCache, key, d.outputDir);
        if (known) return known;
        const prediction = await new PredictionLoader(layout, d).get(file);
        const { frames, height, width } = prediction.video;
        const value = { rgb: latentRgb(prediction.video), shape: Object.freeze([frames, height, width, 3]) };
        remember(depictionCache, key, { value, stamps: [prediction.stamp] }, DEPICTION_LRU);
        return value;
      });
      return new Response(new Uint8Array(depiction.rgb), {
        headers: { ...headers, "Content-Type": "application/octet-stream", "X-Prism-Shape": depiction.shape.join(","), "X-Tap-Sha256": file.sha256 },
      });
    }
    const arm = armOf(layout, query.arm);
    const files = stepFiles(stage, index, arm);
    const etag = etagOf(layout, [query.kind, stepKey(files)]);
    const standingHeaders = { "X-Prism-Standing": armStanding(layout, arm).label, "X-Prism-One-Step": PRISM_LABELS.oneStep };
    if (matches(etag)) return new Response(null, { status: 304, headers: { ...headersFor(etag), ...standingHeaders } });
    const entry = await serial(() => stepEntry(stage, index, arm, d, new PredictionLoader(layout, d)));
    const step = entry.step!;
    if (query.kind === "map") {
      const { values, frames, height, width, scale } = step.map;
      const bytes = new Uint8Array(values.length * 4);
      const view = new DataView(bytes.buffer);
      values.forEach((value, i) => view.setFloat32(4 * i, value, true));
      return new Response(bytes, {
        headers: {
          ...headersFor(etag),
          ...standingHeaders,
          "Content-Type": "application/octet-stream",
          "X-Prism-Shape": `${frames},${height},${width}`,
          "X-Prism-Scale": String(scale),
        },
      });
    }
    return Response.json({
      runId,
      schema: PRISM_DERIVATION_VERSION,
      stage: stage.label,
      step: index,
      sigma: round(stage.sigmas[index] ?? null, 8),
      sigmaNext: round(stage.sigmas[index + 1] ?? null, 8),
      arm: prismArmLabel(arm, layout.certification.lane),
      standing: { ...standingsOf(layout.certification), arm: standingOf(armStanding(layout, arm)) },
      labels: takeLabels(layout),
      sources: {
        real: { path: files.real.path, sha256: files.real.sha256 },
        arm: { path: files.arm!.path, sha256: files.arm!.sha256 },
        previousReal: files.previous ? { path: files.previous.path, sha256: files.previous.sha256 } : null,
        nextReal: files.next ? { path: files.next.path, sha256: files.next.sha256 } : null,
      },
      grid: entry.grid,
      ruler: rulerOf(entry.ruler),
      ...stepScalars(step, layout.certification.audio),
      perLatentFrame: step.perLatentFrame.map((value) => round(value)),
    }, { headers: { ...headersFor(etag), ...standingHeaders } });
  } catch (error) {
    const status = error instanceof LabPrismDeriveError ? error.status : 500;
    /* A typed refusal keeps its words; an unexpected failure's text goes to the server log (P0 #18). */
    return Response.json({ error: refusalText(error, "The Prism could not derive that.", "A Prism derivation failed") }, { status });
  }
}
