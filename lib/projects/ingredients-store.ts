import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ComfyRef } from "./types";

/**
 * Record of every LTX Ingredients render composed in the Canvas Studio, so a
 * render survives closing the composer and shows up in the Renders gallery. The
 * clip itself is a ComfyUI file; this is the cockpit's index of them (sheet +
 * prompt + the in-flight/completed status). Own JSON store + lock, mirroring the
 * character/item/location libraries.
 */
const DATA_DIR =
  process.env.NODE_TEST_CONTEXT && process.env.ZB_TEST_INGREDIENTS_DATA_DIR
    ? path.resolve(process.env.ZB_TEST_INGREDIENTS_DATA_DIR)
    : path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "ingredients-renders.json");
const MAX_RECORDS = 100;

export interface IngredientsRender {
  id: string;
  promptId: string;
  prompt: string;
  /**
   * Safety lane for records that share this historical store. Legacy records
   * remain readable, but only explicit candidate-lane records may use the new
   * LTX clip-candidate adoption route.
   */
  lane?: "legacy-ingredients" | "legacy-effect" | "ltx-clip-candidate";
  /** Candidate operation that created this record, when lane=ltx-clip-candidate. */
  candidateKind?: "v2v-retake" | "extend-previous-clip" | "clip-effect" | "extend-take" | "retake-stretch" | "multishot-take" | "multishot-piece";
  /**
   * ONE SHOT'S PIECE OF A MULTI-SHOT TAKE (2026-12-10, lib/projects/film-multishot-take-server.ts): the whole take's
   * Run (its own `multishot-take` record, keyed by the Run id), which shot of it this is (from 1), the frames of the take
   * it was cut from, and the exact bytes of the cut. Written COMPLETE by the split; the Shot is untouched until the
   * artist uses it. Absent on every other record.
   */
  multishotPiece?: { parentId: string; shot: number; inFrame: number; outFrame: number; sha256: string; byteLength: number } | null;
  /** The project whose Shot a candidate belongs to; copied projects can share Shot ids. Absent on older records. */
  projectId?: string | null;
  /**
   * A LONG CLIP'S WINDOWS (2026-09-14): present when the candidate is made in
   * windows, one guarded Run each, joined at the end. `promptId` is then the
   * candidate's own id, not a Run; each window names its Run.
   */
  windows?: LtxClipCandidateWindows | null;
  /**
   * A CANDIDATE MADE BY THE R&D LAB (2026-09-26): an Upscale or Video -> Video
   * chain whose source was this Shot's clip. It has no single Run (a chain is
   * windows and a CPU master), so it is adopted against the chain's own record
   * and these exact bytes instead (useShotClipEffectCandidate). Absent on every
   * other record.
   */
  labChain?: { chainId: string; sha256: string; byteLength: number } | null;
  /** Ingredients (composer) renders carry a reference sheet. */
  sheet?: ComfyRef | null;
  /** Clip EFFECT (Retake) renders carry the source clip they edited. */
  sourceClip?: ComfyRef | null;
  /** Effect id (ingredients | water | deblur | …). Absent legacy = ingredients. */
  effectId?: string;
  effectLabel?: string;
  /** The shot a Retake belongs to (effects); null for composer renders. */
  shotId?: string | null;
  /**
   * Chunk count for a LONG-clip effect (>1): the effect is split into native-resolution frame
   * windows rendered in sequence server-side, then concatenated. The record settles when the
   * whole batch finishes — so its GET must NOT poll ComfyUI per-chunk (the orchestrator owns
   * settlement). Absent/1 = a normal single-pass effect. See effect-chunk-server.
   */
  chunkTotal?: number;
  video: ComfyRef | null;
  status: "rendering" | "completed" | "failed";
  error?: string | null;
  characterName?: string | null;
  panels?: number;
  /**
   * Legacy "exact" composes are two-stage: a Qwen-conditioned keyframe →
   * an LTX i2v clip. `stage` tracks which is in flight; `keyframe` is the stage-1 output
   * (also the stage-2 input); `seed` is reused for the clip. Absent on FAST (Ingredients
   * IC-LoRA) composes, which are single-stage.
   */
  stage?: "keyframe" | "clip";
  keyframe?: ComfyRef | null;
  seed?: number;
  /** Rendered clip length (LTX frames, 8n+1) + fps — re-render reproduces these EXACTLY. */
  frames?: number;
  fps?: number;
  /**
   * The composer's raw inputs, kept so "Edit" can re-open the composer pre-filled
   * (the reference sheet + prompt are derived from these). Absent on legacy records
   * and on clip EFFECT renders (which edit a shot's clip, not composed assets).
   */
  compose?: {
    characterId?: string | null;
    itemIds?: string[];
    locationId?: string | null;
    action?: string;
    strength?: number;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface LtxClipCandidateWindowEntry {
  index: number;
  startFrame: number;
  frames: number;
  runId: string | null;
  status: "pending" | "rendering" | "completed" | "failed";
  video: ComfyRef | null;
  error: string | null;
}

export interface LtxClipCandidateWindows {
  totalFrames: number;
  fpsNumerator: number;
  fpsDenominator: number;
  windowFrames: number;
  overlapFrames: number;
  shortSide: number;
  loraStrength: number;
  /** The whole clip's exact bytes, which every window is cut from and the join takes its audio from. */
  clipSha256: string;
  clipByteLength: number;
  clipRunId: string | null;
  outputPrefix: string;
  /**
   * The Workflow Package EVERY window executes, frozen when the candidate was
   * admitted (2026-09-26): the effect's first graph or its CRF-12 master
   * encode, never a mix of the two in one joined clip. Absent on candidates
   * recorded before it was frozen; their earlier windows' Runs name it.
   */
  packageId?: string;
  entries: LtxClipCandidateWindowEntry[];
  /** The joined clip, recorded once every window finished. */
  join: { output: ComfyRef; sha256: string; byteLength: number; recipe: string } | null;
  stopRequested: boolean;
}

export interface IngredientsRenderDeletionCommit {
  outcome: "deleted" | "busy" | "not-found";
  /** Exact record observed by the locked deletion decision. */
  render: IngredientsRender | null;
}

export type LtxClipCandidateRenderClaimOutcome =
  | "claimed"
  | "already-owned"
  | "busy"
  | "diverged"
  | "missing";

export type LtxClipCandidateRenderAdoptionOutcome =
  | "adopted"
  | "already-adopted"
  | "stale"
  | "diverged"
  | "missing";

export type LtxClipCandidateRenderFailureOutcome =
  | "failed"
  | "already-failed"
  | "stale"
  | "missing";

export type ShotTakeRenderDeletionOutcome =
  | IngredientsRenderDeletionCommit["outcome"]
  | "shot-mismatch"
  | "paused-legacy-take";

export interface ShotTakeRenderDeletionCommit {
  readonly outcome: ShotTakeRenderDeletionOutcome;
  readonly render: IngredientsRender | null;
}

export interface LtxClipCandidateRenderFailureCommit {
  readonly outcome: LtxClipCandidateRenderFailureOutcome;
  readonly render: IngredientsRender | null;
  readonly exactRunOwnerReleased: boolean;
}

interface Db {
  renders: IngredientsRender[];
}

let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

async function readDb(): Promise<Db> {
  try {
    const parsed = JSON.parse(await fs.readFile(FILE, "utf8")) as Db;
    if (!parsed || !Array.isArray(parsed.renders)) return { renders: [] };
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { renders: [] };
    throw error;
  }
}

async function writeDb(db: Db): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = path.join(DATA_DIR, `.ingredients-renders.${randomUUID()}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, FILE);
}

const now = () => new Date().toISOString();

function sameRef(left: ComfyRef | null | undefined, right: ComfyRef | null | undefined): boolean {
  return Boolean(
    left
    && right
    && left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type,
  );
}

export async function listIngredientsRenders(): Promise<IngredientsRender[]> {
  const db = await readDb();
  return [...db.renders].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/*
 * `createLtxClipCandidateRender` was deleted on 2026-08-23, when a retake on
 * LTX 2.5 was simply another i2v Run and no lane needed a clip candidate.
 *
 * It is back (2026-09-14) for the Creative Lab clip effects, which ARE
 * clip-to-clip: an IC-LoRA regenerates a Shot's clip with the clip as its
 * guide, and the result is a candidate beside the Shot until the artist uses
 * it. The ledger shape (`ltx-clip-candidate`, stage `clip`, the candidate id as
 * the resource id) and the four SQLite trigger arms that keep other Runs off
 * the Shot were kept for exactly this, so no schema changes.
 */

/** Create the candidate a clip effect Run owns, keyed by the Run's own id. Replaying the same admission is idempotent. */
export async function createLtxClipCandidateRender(input: {
  readonly id: string;
  readonly runId: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly candidateKind: NonNullable<IngredientsRender["candidateKind"]>;
  readonly sourceClip: ComfyRef;
  readonly prompt: string;
  readonly effectId: string;
  readonly effectLabel: string;
  readonly seed: number;
}): Promise<{
  readonly outcome: "claimed" | "already-owned" | "diverged";
  readonly render: IngredientsRender;
}> {
  return withLock(async () => {
    const db = await readDb();
    const existing = db.renders.find((r) => r.id === input.id) ?? null;
    if (existing) {
      const same = ltxClipCandidateMatches(existing, input)
        && existing.promptId === input.runId
        && existing.projectId === input.projectId
        && existing.effectId === input.effectId;
      return { outcome: same && existing.status === "rendering" ? "already-owned" : "diverged", render: existing };
    }
    const ts = now();
    const record: IngredientsRender = {
      id: input.id,
      promptId: input.runId,
      prompt: input.prompt,
      lane: "ltx-clip-candidate",
      candidateKind: input.candidateKind,
      projectId: input.projectId,
      sourceClip: { filename: input.sourceClip.filename, subfolder: input.sourceClip.subfolder, type: input.sourceClip.type },
      effectId: input.effectId,
      effectLabel: input.effectLabel,
      shotId: input.shotId,
      seed: input.seed,
      video: null,
      status: "rendering",
      error: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.renders.unshift(record);
    // Trim oldest completed/failed beyond the cap (never drop in-flight).
    if (db.renders.length > MAX_RECORDS) {
      const keep = db.renders.filter((r) => r.status === "rendering");
      const rest = db.renders.filter((r) => r.status !== "rendering").slice(0, Math.max(0, MAX_RECORDS - keep.length));
      db.renders = [...keep, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    await writeDb(db);
    return { outcome: "claimed", render: record };
  });
}

function trimRecords(db: Db): void {
  if (db.renders.length > MAX_RECORDS) {
    const keep = db.renders.filter((r) => r.status === "rendering");
    const rest = db.renders.filter((r) => r.status !== "rendering").slice(0, Math.max(0, MAX_RECORDS - keep.length));
    db.renders = [...keep, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

/**
 * A LAB TOOL'S RESULT, BESIDE THE SHOT (2026-09-26). When an Upscale or Video
 * -> Video chain's source was a Shot's clip, its finished, browser-playable
 * file becomes a clip-effect candidate on that Shot: the same list the shot's
 * clip effects show, the same "Use as the shot's clip". It is written
 * COMPLETE (the chain already finished) and names the chain and the file's
 * digest; the Shot itself is not touched until the artist uses it.
 * Idempotent per chain id.
 */
export async function createLabChainShotCandidate(input: {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly sourceClip: ComfyRef;
  readonly video: ComfyRef;
  readonly prompt: string;
  readonly effectId: string;
  readonly effectLabel: string;
  readonly labChain: { readonly chainId: string; readonly sha256: string; readonly byteLength: number };
}): Promise<{ readonly outcome: "created" | "already" | "diverged"; readonly render: IngredientsRender }> {
  return withLock(async () => {
    const db = await readDb();
    const existing = db.renders.find((r) => r.id === input.id) ?? null;
    if (existing) {
      const same = existing.labChain?.chainId === input.labChain.chainId
        && existing.labChain?.sha256 === input.labChain.sha256
        && existing.projectId === input.projectId
        && existing.shotId === input.shotId
        && sameRef(existing.video, input.video);
      return { outcome: same ? "already" : "diverged", render: existing };
    }
    const ts = now();
    const record: IngredientsRender = {
      id: input.id,
      promptId: input.id,
      prompt: input.prompt,
      lane: "ltx-clip-candidate",
      candidateKind: "clip-effect",
      projectId: input.projectId,
      sourceClip: { filename: input.sourceClip.filename, subfolder: input.sourceClip.subfolder, type: input.sourceClip.type },
      effectId: input.effectId,
      effectLabel: input.effectLabel,
      shotId: input.shotId,
      labChain: { ...input.labChain },
      video: { filename: input.video.filename, subfolder: input.video.subfolder, type: input.video.type },
      status: "completed",
      error: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.renders.unshift(record);
    trimRecords(db);
    await writeDb(db);
    return { outcome: "created", render: record };
  });
}

/**
 * ONE SHOT'S PIECE OF A FINISHED MULTI-SHOT TAKE (2026-12-10), beside that shot: written COMPLETE (the split already
 * cut and identified it), naming the take's Run and the exact bytes. The Shot is not touched until the artist uses it.
 * Idempotent per id: the same piece again is "already"; anything else under the id is "diverged".
 */
export async function createMultishotPieceCandidate(input: {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly sourceClip: ComfyRef;
  readonly video: ComfyRef;
  readonly prompt: string;
  readonly seed: number;
  readonly multishotPiece: NonNullable<IngredientsRender["multishotPiece"]>;
}): Promise<{ readonly outcome: "created" | "already" | "diverged"; readonly render: IngredientsRender }> {
  return withLock(async () => {
    const db = await readDb();
    const existing = db.renders.find((r) => r.id === input.id) ?? null;
    if (existing) {
      const piece = existing.multishotPiece;
      const same = existing.candidateKind === "multishot-piece"
        && existing.projectId === input.projectId
        && existing.shotId === input.shotId
        && sameRef(existing.video, input.video)
        && piece?.parentId === input.multishotPiece.parentId
        && piece?.shot === input.multishotPiece.shot
        && piece?.sha256 === input.multishotPiece.sha256
        && piece?.byteLength === input.multishotPiece.byteLength;
      return { outcome: same ? "already" : "diverged", render: existing };
    }
    const ts = now();
    const record: IngredientsRender = {
      id: input.id,
      /* Its own id, never the take's Run: a lookup by Run id finds the whole take's record, not a piece. */
      promptId: input.id,
      prompt: input.prompt,
      lane: "ltx-clip-candidate",
      candidateKind: "multishot-piece",
      projectId: input.projectId,
      sourceClip: { filename: input.sourceClip.filename, subfolder: input.sourceClip.subfolder, type: input.sourceClip.type },
      effectId: "multishot",
      effectLabel: "One take of several shots",
      shotId: input.shotId,
      seed: input.seed,
      multishotPiece: { ...input.multishotPiece },
      video: { filename: input.video.filename, subfolder: input.video.subfolder, type: input.video.type },
      status: "completed",
      error: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.renders.unshift(record);
    trimRecords(db);
    await writeDb(db);
    return { outcome: "created", render: record };
  });
}

/** Create a windowed candidate: the durable cursor its orchestrator advances, one window Run at a time. */
export async function createLtxClipCandidateWindowedRender(input: {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly candidateKind: NonNullable<IngredientsRender["candidateKind"]>;
  readonly sourceClip: ComfyRef;
  readonly prompt: string;
  readonly effectId: string;
  readonly effectLabel: string;
  readonly seed: number;
  readonly windows: Omit<LtxClipCandidateWindows, "join" | "stopRequested" | "packageId"> & { readonly packageId: string };
}): Promise<IngredientsRender> {
  return withLock(async () => {
    const db = await readDb();
    if (db.renders.some((r) => r.id === input.id)) throw new Error("A candidate already holds this id.");
    const ts = now();
    const record: IngredientsRender = {
      id: input.id,
      promptId: input.id,
      prompt: input.prompt,
      lane: "ltx-clip-candidate",
      candidateKind: input.candidateKind,
      projectId: input.projectId,
      sourceClip: { filename: input.sourceClip.filename, subfolder: input.sourceClip.subfolder, type: input.sourceClip.type },
      effectId: input.effectId,
      effectLabel: input.effectLabel,
      shotId: input.shotId,
      seed: input.seed,
      windows: { ...structuredClone(input.windows), join: null, stopRequested: false },
      video: null,
      status: "rendering",
      error: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.renders.unshift(record);
    trimRecords(db);
    await writeDb(db);
    return record;
  });
}

type WindowOutcome = "applied" | "already" | "stale" | "missing";

async function withWindowedCandidate(
  id: string,
  change: (record: IngredientsRender & { windows: LtxClipCandidateWindows }) => WindowOutcome,
): Promise<{ readonly outcome: WindowOutcome; readonly render: IngredientsRender | null }> {
  return withLock(async () => {
    const db = await readDb();
    const record = db.renders.find((r) => r.id === id) ?? null;
    if (!record || record.lane !== "ltx-clip-candidate" || !record.windows) return { outcome: "missing", render: record };
    const outcome = change(record as IngredientsRender & { windows: LtxClipCandidateWindows });
    if (outcome === "applied") {
      record.updatedAt = now();
      await writeDb(db);
    }
    return { outcome, render: record };
  });
}

/**
 * Give a pending window its Run. Only the first window not yet finished may
 * take one, only while every earlier window has finished, the candidate is
 * rendering and no stop is asked: the order and the one-at-a-time rule live
 * in the record as well as in the ledger.
 */
export function assignLtxClipCandidateWindowRun(input: { readonly id: string; readonly index: number; readonly runId: string }) {
  return withWindowedCandidate(input.id, (record) => {
    const entry = record.windows.entries[input.index];
    if (!entry) return "missing";
    if (entry.runId === input.runId && entry.status === "rendering") return "already";
    if (
      record.status !== "rendering"
      || record.windows.stopRequested
      || entry.status !== "pending"
      || record.windows.entries.some((other) => other.index < input.index ? other.status !== "completed" : other.status === "rendering")
    ) return "stale";
    entry.runId = input.runId;
    entry.status = "rendering";
    return "applied";
  });
}

/** The worker's claim: this Run owns this window while it renders. */
export async function claimLtxClipCandidateWindow(input: { readonly id: string; readonly index: number; readonly runId: string }): Promise<{ readonly outcome: LtxClipCandidateRenderClaimOutcome }> {
  const db = await readDb();
  const record = db.renders.find((r) => r.id === input.id) ?? null;
  const entry = record?.windows?.entries[input.index] ?? null;
  if (!record || !entry) return { outcome: "missing" };
  if (entry.runId !== input.runId) return { outcome: "busy" };
  if (entry.status !== "rendering" || record.status !== "rendering") return { outcome: "diverged" };
  return { outcome: "already-owned" };
}

/** Settle a window with its Run's output. Never touches the Shot. */
export function settleLtxClipCandidateWindow(input: { readonly id: string; readonly index: number; readonly runId: string; readonly video: ComfyRef }) {
  return withWindowedCandidate(input.id, (record) => {
    const entry = record.windows.entries[input.index];
    if (!entry || entry.runId !== input.runId) return "stale";
    if (entry.status === "completed") return sameRef(entry.video, input.video) ? "already" : "stale";
    if (entry.status !== "rendering") return "stale";
    entry.status = "completed";
    entry.video = { filename: input.video.filename, subfolder: input.video.subfolder, type: input.video.type };
    entry.error = null;
    return "applied";
  });
}

/** Fail a window and with it the candidate: a joined clip needs every window. */
export function failLtxClipCandidateWindow(input: { readonly id: string; readonly index: number; readonly runId: string; readonly reason: string }) {
  return withWindowedCandidate(input.id, (record) => {
    const entry = record.windows.entries[input.index];
    if (!entry || entry.runId !== input.runId) return "stale";
    if (entry.status === "failed") return "already";
    if (entry.status !== "rendering") return "stale";
    entry.status = "failed";
    entry.error = input.reason;
    record.status = "failed";
    record.error = `Window ${input.index + 1} of ${record.windows.entries.length}: ${input.reason}`;
    return "applied";
  });
}

/** Fail a windowed candidate for a reason outside any one window Run (a cut, a join, a stop between windows). */
export function failLtxClipCandidateWindowed(input: { readonly id: string; readonly reason: string }) {
  return withWindowedCandidate(input.id, (record) => {
    if (record.status === "failed") return "already";
    if (record.status !== "rendering") return "stale";
    record.status = "failed";
    record.error = input.reason;
    return "applied";
  });
}

export function requestStopLtxClipCandidateWindows(id: string) {
  return withWindowedCandidate(id, (record) => {
    if (record.status !== "rendering") return "stale";
    if (record.windows.stopRequested) return "already";
    record.windows.stopRequested = true;
    return "applied";
  });
}

/** Record the joined clip once every window finished; the candidate is then complete. */
export function commitLtxClipCandidateJoin(input: { readonly id: string; readonly join: NonNullable<LtxClipCandidateWindows["join"]> }) {
  return withWindowedCandidate(input.id, (record) => {
    if (record.windows.join) return sameRef(record.windows.join.output, input.join.output) && record.windows.join.sha256 === input.join.sha256 ? "already" : "stale";
    if (record.status !== "rendering" || record.windows.entries.some((entry) => entry.status !== "completed")) return "stale";
    record.windows.join = structuredClone(input.join);
    record.video = { ...input.join.output };
    record.status = "completed";
    record.error = null;
    return "applied";
  });
}

/** One Shot's clip candidates of one kind, newest first; exact project scope, since copied projects can share Shot ids. */
export async function listLtxClipCandidatesForShot(input: {
  readonly projectId: string;
  readonly shotId: string;
  readonly candidateKind: NonNullable<IngredientsRender["candidateKind"]>;
}): Promise<IngredientsRender[]> {
  const db = await readDb();
  return db.renders
    .filter((r) => r.lane === "ltx-clip-candidate"
      && r.projectId === input.projectId
      && r.shotId === input.shotId
      && r.candidateKind === input.candidateKind)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * The project's finished multi-shot pieces as exact files, each with its shot: takes already cut to their shot by the split
 * (`createMultishotPieceCandidate` is their only writer), so the cut's source bin lets them enter whole.
 */
export async function listMultishotPieceRefs(projectId: string): Promise<{ readonly shotId: string; readonly ref: ComfyRef }[]> {
  const db = await readDb();
  return db.renders.flatMap((r) => r.lane === "ltx-clip-candidate" && r.candidateKind === "multishot-piece" && r.multishotPiece
    && r.projectId === projectId && r.shotId && r.status === "completed" && r.video ? [{ shotId: r.shotId, ref: r.video }] : []);
}

function ltxClipCandidateMatches(
  record: IngredientsRender,
  input: {
    readonly shotId: string;
    readonly candidateKind: NonNullable<IngredientsRender["candidateKind"]>;
    readonly sourceClip: ComfyRef;
  },
): boolean {
  return record.lane === "ltx-clip-candidate"
    && record.shotId === input.shotId
    && record.candidateKind === input.candidateKind
    && sameRef(record.sourceClip, input.sourceClip);
}

/** Claim an existing guarded LTX clip candidate for an exact Workflow Package Run. */
export async function claimLtxClipCandidateRender(input: {
  readonly id: string;
  readonly runId: string;
  readonly shotId: string;
  readonly candidateKind: NonNullable<IngredientsRender["candidateKind"]>;
  readonly sourceClip: ComfyRef;
}): Promise<{
  readonly outcome: LtxClipCandidateRenderClaimOutcome;
  readonly render: IngredientsRender | null;
}> {
  return withLock(async () => {
    const db = await readDb();
    const record = db.renders.find((r) => r.id === input.id) ?? null;
    if (!record) return { outcome: "missing", render: null };
    if (!ltxClipCandidateMatches(record, input)) {
      return { outcome: "diverged", render: record };
    }
    if (record.promptId !== input.runId) {
      return { outcome: "busy", render: record };
    }
    if (record.status !== "rendering") {
      return { outcome: "diverged", render: record };
    }
    return { outcome: "already-owned", render: record };
  });
}

/** Settle an exact guarded LTX clip candidate. This never promotes the Shot. */
export async function settleLtxClipCandidateRender(input: {
  readonly id: string;
  readonly runId: string;
  readonly shotId: string;
  readonly candidateKind: NonNullable<IngredientsRender["candidateKind"]>;
  readonly sourceClip: ComfyRef;
  readonly video: ComfyRef;
}): Promise<{
  readonly outcome: LtxClipCandidateRenderAdoptionOutcome;
  readonly render: IngredientsRender | null;
}> {
  return withLock(async () => {
    const db = await readDb();
    const record = db.renders.find((r) => r.id === input.id) ?? null;
    if (!record) return { outcome: "missing", render: null };
    if (!ltxClipCandidateMatches(record, input)) {
      return { outcome: "diverged", render: record };
    }
    if (record.promptId !== input.runId) {
      return { outcome: "stale", render: record };
    }
    if (record.status === "completed") {
      return {
        outcome: sameRef(record.video, input.video) ? "already-adopted" : "diverged",
        render: record,
      };
    }
    if (record.status === "failed") {
      return { outcome: "stale", render: record };
    }
    record.status = "completed";
    record.video = input.video;
    record.error = null;
    record.updatedAt = now();
    await writeDb(db);
    return { outcome: "adopted", render: record };
  });
}

/** Fail/stop an exact guarded LTX clip candidate Run without touching completed output. */
export async function failLtxClipCandidateRender(input: {
  readonly id: string;
  readonly runId: string;
  readonly reason: string;
  readonly shotId?: string;
  readonly candidateKind?: NonNullable<IngredientsRender["candidateKind"]>;
  readonly sourceClip?: ComfyRef;
}): Promise<LtxClipCandidateRenderFailureCommit> {
  return withLock(async () => {
    const db = await readDb();
    const record = db.renders.find((r) => r.id === input.id) ?? null;
    if (!record || record.lane !== "ltx-clip-candidate") {
      return { outcome: "missing", render: record, exactRunOwnerReleased: true };
    }
    if (
      input.shotId
      && input.candidateKind
      && input.sourceClip
      && !ltxClipCandidateMatches(record, {
        shotId: input.shotId,
        candidateKind: input.candidateKind,
        sourceClip: input.sourceClip,
      })
    ) {
      return { outcome: "stale", render: record, exactRunOwnerReleased: true };
    }
    if (record.promptId !== input.runId) {
      return { outcome: "stale", render: record, exactRunOwnerReleased: true };
    }
    if (record.status === "failed") {
      return { outcome: "already-failed", render: record, exactRunOwnerReleased: true };
    }
    if (record.status === "completed") {
      return { outcome: "stale", render: record, exactRunOwnerReleased: true };
    }
    record.status = "failed";
    record.error = input.reason;
    record.updatedAt = now();
    await writeDb(db);
    return { outcome: "failed", render: record, exactRunOwnerReleased: true };
  });
}

/** Finalize a render by promptId. No-op if the record is already terminal. */
export async function settleIngredientsRender(
  promptId: string,
  patch: { status: IngredientsRender["status"]; video?: ComfyRef | null; error?: string | null },
): Promise<IngredientsRender | null> {
  return withLock(async () => {
    const db = await readDb();
    const record = db.renders.find((r) => r.promptId === promptId);
    if (!record) return null;
    if (record.status !== "rendering") return record;
    record.status = patch.status;
    if (patch.video !== undefined) record.video = patch.video;
    if (patch.error !== undefined) record.error = patch.error;
    record.updatedAt = now();
    await writeDb(db);
    return record;
  });
}

/** Look up an in-flight (or any) render by its CURRENT promptId. */
export async function getRenderByPromptId(promptId: string): Promise<IngredientsRender | null> {
  const db = await readDb();
  return db.renders.find((r) => r.promptId === promptId) ?? null;
}

/** Look up a render by its durable Cockpit record id. */
export async function getRenderById(id: string): Promise<IngredientsRender | null> {
  const db = await readDb();
  return db.renders.find((r) => r.id === id) ?? null;
}

/**
 * EXACT-mode stage transition: the Qwen keyframe (stage "keyframe") finished — record its
 * output as the keyframe, swap the tracked promptId to the LTX i2v clip render, and move to
 * stage "clip". The record stays `rendering` (the clip is now in flight). No-op if the record
 * is missing or already past the keyframe stage.
 */
export async function advanceToClip(
  keyframePromptId: string,
  patch: { keyframe: ComfyRef; clipPromptId: string },
): Promise<IngredientsRender | null> {
  return withLock(async () => {
    const db = await readDb();
    const record = db.renders.find((r) => r.promptId === keyframePromptId);
    if (!record || record.stage !== "keyframe") return record ?? null;
    record.stage = "clip";
    record.keyframe = patch.keyframe;
    record.promptId = patch.clipPromptId;
    record.updatedAt = now();
    await writeDb(db);
    return record;
  });
}

export async function deleteIngredientsRender(
  id: string,
): Promise<IngredientsRenderDeletionCommit> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.renders.findIndex((render) => render.id === id);
    if (index < 0) return { outcome: "not-found", render: null };
    const render = db.renders[index];
    // A rendering record is the durable settlement key for single-pass polling
    // and detached chunk orchestration. Removing it can orphan the prompt and
    // leave the LTX slot held until its stale timeout.
    if (render.status === "rendering") return { outcome: "busy", render };
    db.renders.splice(index, 1);
    await writeDb(db);
    return { outcome: "deleted", render };
  });
}

export async function deleteShotTakeRender(input: {
  readonly id: string;
  readonly shotId: string;
  readonly allowLegacyTakes: boolean;
}): Promise<ShotTakeRenderDeletionCommit> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.renders.findIndex((render) => render.id === input.id);
    if (index < 0) return { outcome: "not-found", render: null };
    const render = db.renders[index];
    if (render.shotId !== input.shotId) {
      return { outcome: "shot-mismatch", render };
    }
    if (!input.allowLegacyTakes && render.lane !== "ltx-clip-candidate") {
      return { outcome: "paused-legacy-take", render };
    }
    // A rendering record is the durable settlement key for single-pass polling,
    // detached chunk orchestration, and packaged candidate settlement. Removing
    // it can orphan the prompt and leave the heavy slot held until stale cleanup.
    if (render.status === "rendering") return { outcome: "busy", render };
    db.renders.splice(index, 1);
    await writeDb(db);
    return { outcome: "deleted", render };
  });
}

/** One render by id (for re-render — reuses its reference sheet + prompt). */
export async function getIngredientsRender(id: string): Promise<IngredientsRender | null> {
  const db = await readDb();
  return db.renders.find((r) => r.id === id) ?? null;
}
