/**
 * A SHOT'S TAKES, READ FROM ITS RUNS (spec §3, P4). Every still and every clip a shot has had, the one it holds now, the
 * ones in flight and the ones that failed, numbered t1, t2 … in the order they were made.
 *
 * THE SOURCE IS THE RUN LEDGER, NOT THE SHOT RECORD. The record loses takes: its history of clips is capped
 * (`SHOT_TAKES_LIMIT`), it keeps no history of stills at all, and a new still used to clear the clip without keeping
 * it. Every Run, though, still names the output it wrote and the digest the worker checked; so the stack is the Runs
 * (`TakeStackRun`, read by `take-stack-server.ts`) joined to what the record holds: the current still and clip, which
 * are selected, and the record's past clips, which are the ones `restore-take` can put back (an earlier still a Run wrote
 * with a digest is put back by `restore-still`, which checks the file's bytes against that digest first). A take the record holds
 * with no Run behind it (an upload, a legacy take) is shown with no receipt; a Run the record no longer holds is shown
 * as only in the ledger. Nothing here decides, writes or restores; it imports nothing the browser cannot.
 */
import type { EditSequence } from "./edit-sequence";
import { filmShotNumber } from "./film-multishot";
import type { ComfyRef, Shot } from "./types";

/**
 * How many past clips the shot record keeps. Twelve is the contract's own ceiling: `validateShotPatch` refuses a longer
 * history and the still Run's prior-media snapshot (`parsedPriorMedia`) parses no more, so a higher cap would make the
 * shot's next still refuse. Older takes stay in the ledger, where the stack reads them.
 */
export const SHOT_TAKES_LIMIT = 12;
export type ShotTakeRecord = NonNullable<Shot["takes"]>[number];

/** The record's history with one more clip on the end, the oldest dropped past the limit. */
export function appendShotTake(takes: readonly ShotTakeRecord[] | null | undefined, take: ShotTakeRecord): ShotTakeRecord[] {
  return [...(takes ?? []).slice(-(SHOT_TAKES_LIMIT - 1)), take];
}

export type TakeKind = "still" | "clip";
export type TakeRunStatus = "admitting" | "queued" | "claimed" | "running" | "succeeded" | "failed" | "stopped";

/** One Run of a shot's still or clip, as its ledger row and its receipt record it. */
export interface TakeStackRun {
  readonly runId: string;
  readonly kind: TakeKind;
  readonly status: TakeRunStatus;
  readonly createdAt: string;
  readonly finishedAt: string | null;
  /** The file the Run wrote, and the digest the worker recorded for it. */
  readonly output: ComfyRef | null;
  readonly sha256: string | null;
  readonly byteLength: number | null;
  /** The seed the receipt bound; else the seed the Run was admitted with. */
  readonly seed: number | null;
  /** The seed the Run was admitted with. When the receipt's differs, the QA gate drew the take again with a new seed. */
  readonly admittedSeed: number | null;
  /** The Workflow Package that drew it, when the Run records one. */
  readonly packageId: string | null;
  /** A clip's length as measured from its file. */
  readonly seconds: number | null;
  readonly error: string | null;
  /** A clip's opening still, by the digest the Run froze. */
  readonly fromStillSha256: string | null;
  /** The Run has a generation receipt. */
  readonly receipt: boolean;
}

/** What a compared take's receipt says beyond its Run (`readTakeReceipts`, GET …/takes/receipts). */
export interface TakeReceiptHeadAngle {
  /** The instrument that recorded it, as its measurement names it. */
  readonly instrument: string | null;
  readonly dPitchDeg: number | null;
  readonly dYawDeg: number | null;
  /** The instrument's own flag that the take and its anchor face different ways, so their similarity is not identity. */
  readonly crossAngle: boolean | null;
}
export interface TakeReceiptVerdict {
  readonly verdict: string;
  readonly actor: string | null;
  readonly note: string | null;
  readonly recordedAt: string;
}
export interface TakeReceiptReading {
  readonly runId: string;
  /** The exact text the receipt bound into the graph's `prompt` slot; null when the receipt declares none. */
  readonly words: string | null;
  readonly headAngle: TakeReceiptHeadAngle | null;
  readonly verdict: TakeReceiptVerdict | null;
}

/** ● selected · ◌ queued or rendering · ✕ failed or stopped · kept: a finished take the shot does not hold now. */
export type TakeMark = "selected" | "queued" | "rendering" | "failed" | "stopped" | "kept";

export interface TakeStackEntry {
  readonly key: string;
  readonly kind: TakeKind;
  /** t1 is the first take of its kind, counted in the order they were made. */
  readonly number: number;
  readonly runId: string | null;
  readonly ref: ComfyRef | null;
  readonly sha256: string | null;
  readonly seed: number | null;
  /** The QA gate drew this take again with a new seed (the receipt's seed is not the admitted one). */
  readonly retakenByQa: boolean;
  /** The seed the Run was admitted with (the one the artist set), beside the receipt's `seed`. */
  readonly admittedSeed: number | null;
  readonly packageId: string | null;
  readonly seconds: number | null;
  readonly at: string;
  readonly mark: TakeMark;
  /** An instance of the cut plays these exact bytes. */
  readonly inCut: boolean;
  /** The receipt's reason, for a failed or stopped Run. */
  readonly reason: string | null;
  /** A Run sits behind it, so it has a receipt to open. False for an upload or a legacy take. */
  readonly receipt: boolean;
  /** Where it is: the shot record (its current media or its history), the ledger only, or both. */
  readonly source: "record" | "ledger" | "both";
  /** How `restore-take` puts it back: the record history's own stamp. Null when it is not a past clip of the record. */
  readonly restore: { readonly createdAt: string } | null;
  /**
   * How `restore-still` puts back an earlier still: the Run that wrote it, whose output digest the server checks against
   * the file's bytes before the store adopts it. Null when it is not a finished earlier still with a Run and a digest.
   */
  readonly restoreStill: { readonly runId: string } | null;
  /** Why a finished take that is not the shot's cannot be put back from here; null when it can, or needs no putting back. */
  readonly restoreRefusal: string | null;
  /** A clip made from a still other than the one the shot holds now. */
  readonly fromEarlierStill: boolean;
  /**
   * The one take this clip was cut from, for a piece of a multi-shot take (2026-12-10): the piece has no Run of its own
   * (it is a derivative of the take), so its receipt is the take's Run. Null for every other take.
   */
  readonly origin: TakeStackPieceOrigin | null;
}

/**
 * A PIECE OF A MULTI-SHOT TAKE, as its candidate records it (`readShotTakePieces`, GET …/takes): the exact bytes the cut
 * wrote for this shot and the one take, and its Run, it was cut from. The take stack joins it to the record entry that
 * plays those bytes, so the piece names where it came from instead of standing alone with no receipt.
 */
export interface TakeStackPiece {
  readonly candidateId: string;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
  /** The whole take's candidate and the Run that drew it. */
  readonly takeCandidateId: string;
  readonly takeRunId: string;
  /** The take's Run has a generation receipt. */
  readonly takeReceipt: boolean;
  /** The shots the one take holds, in its order, and this piece's place among them (1 = the first). */
  readonly shotIds: readonly string[];
  readonly position: number;
  /** The piece's length, from the frames its take planned for this shot. */
  readonly seconds: number | null;
}
export interface TakeStackPieceOrigin {
  readonly kind: "multishot-piece";
  readonly takeRunId: string;
  readonly takeReceipt: boolean;
  readonly shotIds: readonly string[];
  readonly position: number;
}

export interface TakeStack {
  /** Newest first. */
  readonly stills: readonly TakeStackEntry[];
  readonly clips: readonly TakeStackEntry[];
  readonly selectedStill: TakeStackEntry | null;
  readonly selectedClip: TakeStackEntry | null;
  /** The Run on the GPU or waiting for it, when there is one. */
  readonly live: TakeStackEntry | null;
}

export const LEDGER_ONLY_REFUSAL = "Only the ledger keeps this take now: the shot's own history no longer holds it, so it cannot be put back from here.";
/** An earlier still with no Run, or a Run that recorded no digest: its bytes cannot be checked, so it is not adopted. */
/**
 * A past clip made from an earlier still (2026-12-01): a new still now keeps the clip it clears as a past take, and that
 * clip must never come back beside a still it was not animated from. Its still first, then the clip.
 */
export const EARLIER_STILL_CLIP_REFUSAL = "This clip was animated from an earlier still than the one this shot holds now. Put that still back first (Use this still), then use this take.";
export const STILL_NO_DIGEST_REFUSAL = "No Run recorded a digest for this still, so its bytes cannot be checked and it cannot be made the shot's still from here.";
/** The still the shot holds now has no Run behind it: once replaced, no stack could show it again, so nothing is swapped. */
export const STILL_UNKEPT_REFUSAL = "The shot's still now has no Run behind it (an upload or an older still), so the stack could not show it again once replaced. Nothing is swapped from here.";

/** The same file: how a record entry joins the Run that wrote it (an absent subfolder is "", an absent type "output"). */
export function sameRef(a: ComfyRef | null | undefined, b: ComfyRef | null | undefined): boolean {
  return !!a && !!b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output");
}

const LIVE: Readonly<Record<TakeRunStatus, TakeMark | null>> = {
  admitting: "queued", queued: "queued", claimed: "queued", running: "rendering", succeeded: null, failed: "failed", stopped: "stopped",
};

interface Draft {
  kind: TakeKind;
  run: TakeStackRun | null;
  ref: ComfyRef | null;
  runId: string | null;
  at: string;
  selected: boolean;
  /** The record history's stamp, for a past clip the record still holds. */
  takeCreatedAt: string | null;
  inRecord: boolean;
}

/** The cut's video sources of this shot, as exact bytes. */
function cutSources(sequence: Pick<EditSequence, "sources" | "instances"> | null | undefined, shotId: string) {
  if (!sequence) return [];
  const used = new Set(sequence.instances.map((instance) => instance.sourceId));
  return sequence.sources.filter((source) => source.kind === "video" && source.shotId === shotId && used.has(source.id));
}

/**
 * THE STACK: the shot's Runs of each kind joined to its record. Pure; `runs` is what the ledger answered (any order),
 * `shot` the record as it stands now, `sequence` the cut when there is one.
 */
export function takeStack(
  shot: Pick<Shot, "id" | "keyframe" | "keyframeRunId" | "clip" | "clipRunId" | "takes" | "updatedAt">,
  runs: readonly TakeStackRun[],
  options: {
    readonly sequence?: Pick<EditSequence, "sources" | "instances"> | null;
    /** This shot's recorded multi-shot pieces (`readShotTakePieces`); a record entry with no Run that plays one names its take. */
    readonly pieces?: readonly TakeStackPiece[] | null;
  } = {},
): TakeStack {
  const drafts: Draft[] = [];
  const byRun = new Map<string, Draft>();
  for (const run of [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.runId.localeCompare(b.runId))) {
    if (byRun.has(run.runId)) continue;
    const draft: Draft = { kind: run.kind, run, ref: run.output, runId: run.runId, at: run.createdAt, selected: false, takeCreatedAt: null, inRecord: false };
    drafts.push(draft);
    byRun.set(run.runId, draft);
  }
  /* A record entry joins its Run by id, else by the file the Run wrote; with neither it stands alone, with no receipt. */
  const claim = (kind: TakeKind, ref: ComfyRef, runId: string | null | undefined, at: string): Draft => {
    const found = (runId ? byRun.get(runId) : undefined)
      ?? drafts.find((draft) => draft.kind === kind && draft.run?.status === "succeeded" && sameRef(draft.ref, ref));
    if (found && found.kind === kind) {
      found.inRecord = true;
      found.ref ??= ref;
      return found;
    }
    const draft: Draft = { kind, run: null, ref, runId: runId ?? null, at, selected: false, takeCreatedAt: null, inRecord: true };
    drafts.push(draft);
    if (runId && !byRun.has(runId)) byRun.set(runId, draft);
    return draft;
  };
  /* The record's past clips, oldest first, so a clip kept twice answers to its latest stamp. */
  for (const take of shot.takes ?? []) {
    const draft = claim("clip", take.clip, take.clipRunId, take.createdAt);
    draft.takeCreatedAt = take.createdAt;
  }
  /* What the shot holds now; with no Run behind it, it is the newest of its kind. */
  const late = "￿";
  if (shot.keyframe) claim("still", shot.keyframe, shot.keyframeRunId, late).selected = true;
  if (shot.clip) {
    const current = claim("clip", shot.clip, shot.clipRunId, late);
    current.selected = true;
    current.takeCreatedAt = null;
  }

  const cut = cutSources(options.sequence, shot.id);
  const heldStill = drafts.find((draft) => draft.kind === "still" && draft.selected) ?? null;
  const stillSha = heldStill?.run?.sha256 ?? null;
  /* An earlier still may replace the shot's own only while the one it replaces stays readable from a Run. */
  const stillKept = !heldStill || heldStill.run !== null;
  const entries = (kind: TakeKind): TakeStackEntry[] => {
    const own = drafts.filter((draft) => draft.kind === kind).sort((a, b) => a.at.localeCompare(b.at));
    return own.map((draft, index): TakeStackEntry => {
      const run = draft.run;
      const live = run ? LIVE[run.status] : null;
      const mark: TakeMark = draft.selected ? "selected" : live ?? "kept";
      /* Only a clip the record holds with no Run of its own can be a piece; a Run's own output is never re-labelled. */
      const piece = kind === "clip" && !run && draft.runId === null && draft.ref
        ? options.pieces?.find((row) => sameRef(row.ref, draft.ref)) ?? null : null;
      const origin: TakeStackPieceOrigin | null = piece
        ? { kind: "multishot-piece", takeRunId: piece.takeRunId, takeReceipt: piece.takeReceipt, shotIds: piece.shotIds, position: piece.position } : null;
      const sha256 = run?.sha256 ?? piece?.sha256 ?? null;
      const inCut = kind === "clip" && cut.some((source) => (sha256 && source.sha256 === sha256) || (draft.ref && sameRef(source.ref, draft.ref)));
      const finished = mark === "kept";
      const fromEarlierStill = kind === "clip" && !!run?.fromStillSha256 && !!stillSha && run.fromStillSha256 !== stillSha;
      const restore = kind === "clip" && finished && draft.takeCreatedAt && !fromEarlierStill ? { createdAt: draft.takeCreatedAt } : null;
      const checkable = kind === "still" && finished && !!draft.ref && !!run && run.status === "succeeded" && !!run.sha256;
      const restoreStill = checkable && stillKept ? { runId: run!.runId } : null;
      return {
        key: draft.runId ?? `record:${kind}:${draft.ref?.subfolder ?? ""}/${draft.ref?.filename ?? index}`,
        kind,
        number: index + 1,
        runId: draft.runId,
        ref: draft.ref,
        sha256,
        seed: run?.seed ?? null,
        retakenByQa: !!run && run.seed !== null && run.admittedSeed !== null && run.seed !== run.admittedSeed,
        admittedSeed: run?.admittedSeed ?? null,
        packageId: run?.packageId ?? null,
        seconds: run?.seconds ?? piece?.seconds ?? null,
        at: run?.createdAt ?? (draft.at === late ? shot.updatedAt : draft.at),
        mark,
        inCut,
        reason: run && (run.status === "failed" || run.status === "stopped") ? run.error ?? (run.status === "failed" ? "The render failed." : "The render was stopped.") : null,
        /* A piece's receipt is its take's Run's. */
        receipt: draft.runId !== null || (origin?.takeReceipt ?? false),
        source: draft.inRecord && run ? "both" : draft.inRecord ? "record" : "ledger",
        restore,
        restoreStill,
        restoreRefusal: !finished || !draft.ref || restore || restoreStill ? null
          : kind === "still" ? checkable ? STILL_UNKEPT_REFUSAL : STILL_NO_DIGEST_REFUSAL : fromEarlierStill && draft.takeCreatedAt ? EARLIER_STILL_CLIP_REFUSAL : LEDGER_ONLY_REFUSAL,
        fromEarlierStill,
        origin,
      };
    }).reverse();
  };
  const stills = entries("still"), clips = entries("clip");
  const live = [...stills, ...clips].filter((entry) => entry.mark === "queued" || entry.mark === "rendering")
    .sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
  return { stills, clips, selectedStill: stills.find((entry) => entry.mark === "selected") ?? null, selectedClip: clips.find((entry) => entry.mark === "selected") ?? null, live };
}

/**
 * Where a piece came from, in words: "Cut from the one take of shots 01–02 (this shot's piece is 01), Run 0c2818e0; its
 * receipt is that Run's." Shots are named by their place in the film (`filmShotNumber`), never by `shot.index`.
 */
export function takeOriginWords(origin: TakeStackPieceOrigin, shots: readonly Pick<Shot, "id" | "index">[]): string {
  const numbers = origin.shotIds.map((id) => filmShotNumber(shots, id));
  const span = numbers.length > 1 ? `shots ${numbers[0]}–${numbers[numbers.length - 1]}` : `shot ${numbers[0] ?? "??"}`;
  return `Cut from the one take of ${span} (this shot's piece is ${numbers[origin.position - 1] ?? "??"}), Run ${origin.takeRunId.slice(0, 8)}; `
    + (origin.takeReceipt ? "its receipt is that Run's." : "that Run has no receipt.");
}

/** "t3", the take's name in its stack. */
export const takeName = (entry: Pick<TakeStackEntry, "number">) => `t${entry.number}`;

/** The take's marks in words, for its label: "t3 · selected · in the cut · QA retake". */
export function takeWords(entry: TakeStackEntry): string {
  const mark = { selected: "the shot's take", queued: "queued", rendering: "on the GPU", failed: "failed", stopped: "stopped", kept: "earlier take" }[entry.mark];
  return [takeName(entry), mark, entry.inCut ? "in the cut" : null, entry.retakenByQa ? "re-drawn by the QA gate with a new seed" : null,
    entry.origin ? "cut from one take of several shots" : null, entry.receipt ? null : "no receipt"]
    .filter(Boolean).join(" · ");
}
