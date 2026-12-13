/**
 * COMPARE, IN EDITOR MODE (spec §3 "Compare in context" and §6.3, P9). Two of a shot's takes side by side, wiped or
 * onion-skinned, with what their Runs and receipts say under them, and the two presses that act on the one in front:
 * Pick (the shot's take) and Use in the cut (the cut's instance of the shot plays it).
 *
 * Everything here is read from the take stack (`takeStack`, the Runs joined to the shot) and the compared Runs' receipts
 * (`readTakeReceipts`): the seed the receipt bound, beside the seed the Run was admitted with (a QA retake when they
 * differ, AGENTS.md §8bl), the package, whether the words the receipt bound are the shot's words now, a head-angle reading
 * only where a face instrument recorded one, and a verdict only where the artist recorded one. Nothing is inferred and
 * nothing is scored. Pure and client-safe.
 */
import { editSpineTrackId, editTakeIsWhole, editTakeSpeaksLine, editTakeSwapCommands, importedEditSource, type EditTakeSwapSound } from "@/lib/projects/edit-sequence-updates";
import { LEDGER_ONLY_REFUSAL, takeName, type TakeReceiptReading, type TakeStackEntry } from "@/lib/projects/take-stack";
import { sampleEditSequence, type EditFit, type EditSequence, type EditSequenceCommand, type EditSequencePlan } from "@/lib/projects/edit-sequence";
import type { EditSourceCandidate, EditSourceImport } from "@/lib/projects/edit-sequence-state";
import type { ComfyRef, Shot, ShotVoiceLine } from "@/lib/projects/types";

export type CompareView = "two-up" | "wipe" | "onion";
export const COMPARE_VIEWS: readonly { readonly id: CompareView; readonly label: string; readonly title: string }[] = [
  { id: "two-up", label: "Two-up", title: "A and B side by side, one clock" },
  { id: "wipe", label: "Wipe", title: "B under A, a line you drag between them" },
  { id: "onion", label: "Onion", title: "A over B, half through: what moved shows twice" },
];
/** C's cycle: two-up, then wipe, then onion. */
export const nextCompareView = (view: CompareView): CompareView => COMPARE_VIEWS[(COMPARE_VIEWS.findIndex((row) => row.id === view) + 1) % COMPARE_VIEWS.length].id;

/** A take Compare can show: one with a file, finished. A queued or failed take is listed, never shown. */
export const viewableTake = (entry: TakeStackEntry) => !!entry.ref && (entry.mark === "selected" || entry.mark === "kept");

/**
 * THE PAIR COMPARE OPENS ON. A is the shot's take; B the take the cut plays when it plays another, else the newest other
 * take with a file. With one take, B is empty; with none, both are.
 */
export function defaultComparePair(takes: readonly TakeStackEntry[]): { readonly a: string | null; readonly b: string | null } {
  const shown = takes.filter(viewableTake);
  const a = shown.find((entry) => entry.mark === "selected") ?? shown[0] ?? null;
  const b = shown.find((entry) => entry !== a && entry.inCut) ?? shown.find((entry) => entry !== a) ?? null;
  return { a: a?.key ?? null, b: b?.key ?? null };
}

/** ◂ and ▸ (`[` and `]`): the next older (−1) or newer (+1) take Compare can show, from `key`, wrapping at either end. */
export function stepCompareTake(takes: readonly TakeStackEntry[], key: string | null, direction: -1 | 1): string | null {
  const shown = takes.filter(viewableTake);
  if (!shown.length) return null;
  const at = shown.findIndex((entry) => entry.key === key);
  /* The stack is newest first, so older is further on. */
  const next = at < 0 ? 0 : (at - direction + shown.length) % shown.length;
  return shown[next].key;
}

/** The words the shot binds now for this kind of take: a still its accepted still direction's, a clip its motion words. */
export function shotWordsNow(shot: Pick<Shot, "prompt" | "motionPrompt" | "stillDirection">, kind: "still" | "clip"): string {
  return kind === "still" ? shot.stillDirection?.exactInstruction ?? shot.prompt : shot.motionPrompt ?? shot.prompt;
}

export interface CompareReceiptColumn {
  readonly key: string;
  readonly name: string;
  /** "903306090 (QA retake)": the receipt's seed, marked when the QA gate drew it again with another. */
  readonly seed: string;
  readonly qaRetake: boolean;
  /** The admitted seed, said when the receipt's differs. */
  readonly admittedSeed: number | null;
  readonly lane: string;
  /** "same" when the bound words are the shot's words now, "differ" when not, "not recorded" when the receipt has none. */
  readonly words: "same" | "differ" | "not recorded";
  readonly boundWords: string | null;
  readonly head: string;
  /** True when the instrument flagged the angles apart, so a similarity between them is not identity: read this first. */
  readonly crossAngle: boolean;
  readonly verdict: string;
}

const degrees = (value: number | null) => value === null ? null : `${Math.round(Math.abs(value))}°`;

/** One column per compared take, in the order given (A, then B). `receipts` are the Runs' readings, by Run id. */
export function compareReceiptColumns(takes: readonly (TakeStackEntry | null)[], receipts: readonly TakeReceiptReading[] | null, wordsNow: string): CompareReceiptColumn[] {
  return takes.flatMap((entry) => {
    if (!entry) return [];
    const receipt = entry.runId ? receipts?.find((row) => row.runId === entry.runId) ?? null : null;
    const reading = receipts === null && entry.runId ? "reading…" : null;
    const angle = receipt?.headAngle ?? null;
    const head = !entry.runId ? "no receipt"
      : reading ?? (angle ? [angle.dPitchDeg !== null ? `dPitch ${degrees(angle.dPitchDeg)}` : null, angle.dYawDeg !== null ? `dYaw ${degrees(angle.dYawDeg)}` : null,
        angle.crossAngle ? "cross-angle; read first" : null].filter(Boolean).join(" · ") || "recorded, no angle"
      : "not recorded");
    const verdict = !entry.runId ? "no receipt" : reading ?? (receipt?.verdict ? `${receipt.verdict.verdict}${receipt.verdict.actor ? ` · ${receipt.verdict.actor}` : ""}` : "none recorded");
    return [{
      key: entry.key,
      name: takeName(entry),
      seed: entry.seed === null ? entry.runId ? "not recorded" : "no receipt" : `${entry.seed}${entry.retakenByQa ? " (QA retake)" : ""}`,
      qaRetake: entry.retakenByQa,
      admittedSeed: entry.retakenByQa ? entry.admittedSeed : null,
      lane: entry.packageId ?? (entry.runId ? "not recorded" : "no receipt"),
      words: receipt?.words == null ? "not recorded" : receipt.words === wordsNow ? "same" : "differ",
      boundWords: receipt?.words ?? null,
      head,
      crossAngle: angle?.crossAngle === true,
      verdict,
    }];
  });
}

export interface UseInCutPlan {
  readonly commands: EditSequenceCommand[];
  readonly imports: EditSourceImport[];
  /** How many of the cut's clips of this shot change. */
  readonly instances: number;
  /** What the swap does to their sound: a new take's comes in muted, a line goes to A5 (`editTakeSwapCommands`). */
  readonly sound: EditTakeSwapSound;
}

const sameRef = (a: ComfyRef, b: ComfyRef) => a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output");

/**
 * USE THIS TAKE IN THE CUT (spec §3 "Pick"): every clip of the shot on the cut's picture track that plays other bytes is
 * swapped to this take by the cut's own `swap-source` command, with its linked sound, one history entry and one undo. The
 * take is the one the cut froze already when it did, else imported from the source bin in the same request (the bin holds
 * the shot's own takes: its clip, its past takes and its original). A take only the ledger keeps is not in the bin, and a
 * shot the cut does not play has nothing to swap: each says why instead. The take's sound comes in muted until the artist
 * keeps it, unless the take speaks the shot's `line`, which plays on A5 · Dialogue (owner decision A, 2026-11-23).
 */
export function takeInCutPlan(sequence: EditSequence, candidates: readonly EditSourceCandidate[], shotId: string,
  take: Pick<TakeStackEntry, "ref" | "runId" | "sha256" | "number">, fit: EditFit, newId: () => string, line: ShotVoiceLine | null = null): UseInCutPlan | { readonly refusal: string } {
  if (!take.ref) return { refusal: "This take has no file, so the cut cannot play it." };
  const spine = editSpineTrackId(sequence);
  const ofShot = (sourceId: string) => sequence.sources.find((source) => source.id === sourceId && source.kind === "video" && source.shotId === shotId);
  const instances = sequence.instances.filter((instance) => instance.trackId === spine && ofShot(instance.sourceId));
  if (!instances.length) return { refusal: "The cut does not play this shot yet. Add it on the Edit lens (Sources, then Insert), or from Plan moved." };
  const frozen = sequence.sources.find((source) => source.kind === "video" && source.shotId === shotId
    && (take.sha256 ? source.sha256 === take.sha256 : sameRef(source.ref, take.ref!) && (source.clipRunId ?? null) === take.runId));
  const candidate = frozen ? null : candidates.find((row) => row.kind === "video" && row.shotId === shotId && sameRef(row.ref, take.ref!) && row.takeRunId === take.runId) ?? null;
  if (!frozen && !candidate) return { refusal: LEDGER_ONLY_REFUSAL };
  const already = frozen ?? (candidate ? importedEditSource(sequence, candidate) : null);
  const imports: EditSourceImport[] = [];
  let sourceId = already?.id ?? null;
  if (!sourceId) { sourceId = newId(); imports.push({ sourceKey: candidate!.key, sourceId }); }
  const targets = instances.filter((instance) => instance.sourceId !== sourceId);
  if (!targets.length) return { refusal: `The cut already plays t${take.number}.` };
  const speaks = editTakeSpeaksLine(line, take.runId);
  /* A multi-shot piece is already cut to this shot: it enters whole, not at the In of the take it replaces. */
  const whole = editTakeIsWhole(candidates, shotId, take.ref, take.runId);
  const swap = editTakeSwapCommands(sequence, targets.map((instance) => ({ instanceId: instance.id, sourceId: sourceId!, fit, linked: !!instance.linkedId, speaks, whole })));
  return { commands: swap.commands, imports, instances: targets.length, sound: swap.sound };
}

/** What lies under the cut's playhead on its picture track: the shot, the exact bytes it plays and where in them. */
export interface CutMatchFrame {
  readonly shotId: string;
  readonly instanceId: string;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly clipRunId: string | null;
  /** The moment in the take, in its own seconds. */
  readonly sourceSeconds: number;
}

/**
 * MATCH FRAME (spec §4.7): the picture track's top clip at `frame`, read with the cut's own sampler, so a retimed or held
 * clip names the source moment the monitor shows. Null over a gap, a title or a clip of no shot.
 */
export function cutMatchFrame(sequence: EditSequence, plan: EditSequencePlan, frame: number): CutMatchFrame | null {
  if (plan.durationFrames <= 0) return null;
  const spine = editSpineTrackId(sequence);
  const layer = sampleEditSequence(plan, Math.max(0, Math.min(plan.durationFrames - 1, Math.floor(frame)))).video.find((row) => row.trackId === spine)?.layers.at(-1);
  const source = layer ? sequence.sources.find((row) => row.id === layer.sourceId) : undefined;
  if (!layer || !source?.shotId || source.kind !== "video") return null;
  return { shotId: source.shotId, instanceId: layer.instanceId, ref: source.ref, sha256: source.sha256, clipRunId: source.clipRunId ?? null, sourceSeconds: layer.sourceSeconds };
}

/** The take of a stack that is exactly these bytes: by digest, else by file and Run. */
export function takeOfBytes(takes: readonly TakeStackEntry[], bytes: Pick<CutMatchFrame, "ref" | "sha256" | "clipRunId">): TakeStackEntry | null {
  return takes.find((entry) => entry.sha256 !== null && entry.sha256 === bytes.sha256)
    ?? takes.find((entry) => !!entry.ref && sameRef(entry.ref, bytes.ref) && entry.runId === bytes.clipRunId) ?? null;
}

/** The cut's clip of this shot that a new take is asked for from: the first on the picture track. */
export function cutInstanceOfShot(sequence: EditSequence, plan: EditSequencePlan, shotId: string): string | null {
  const spine = editSpineTrackId(sequence);
  return plan.tracks.find((row) => row.track.id === spine)?.entries.find((entry) => entry.source.shotId === shotId)?.instance.id ?? null;
}
