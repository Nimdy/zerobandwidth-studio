"use client";
import { useRef, useState } from "react";
import { Button, PANEL_2 } from "@/components/ui/primitives";
import {
  applyStoryboardDpChanges,
  applyStoryboardHueRevisions,
  applyStoryboardNegationRevisions,
  type StoryboardDpPreview,
  type StoryboardHuePreview,
  type StoryboardNegationPreview,
} from "@/lib/api-client";
import type { DpChangeSubmission, DpPassPanelChange } from "@/lib/projects/dp-pass";
import type { HueRevisionChange, HueRevisionSubmission } from "@/lib/projects/hue-revision";
import type { NegationRevisionChange, NegationRevisionSubmission } from "@/lib/projects/negation-revision";
import type { PanelRevisionRefusal } from "@/lib/projects/panel-revision";
import { STORYBOARD_CAMERA_MOVES, type StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import { storyboardHueWordRuns } from "@/lib/projects/storyboard-style-contract";
import { cn } from "@/lib/utils";

/**
 * THE DIRECTOR PROPOSES, THE ARTIST ACCEPTS, PER PANEL (#156).
 *
 * Shows what the DP pass or the hue reviser would change on each panel, before
 * beside after, and writes only the panels the artist ticks. Nothing starts
 * ticked. The brain has already run by the time this is shown: this component
 * never runs it, and it never writes anything except through "Apply N selected",
 * which sends each ticked change with the values it was read against, so a panel
 * edited in the meantime is refused by the server rather than overwritten.
 */

export interface PanelRevisionSummary {
  readonly kind: "dp" | "hues" | "negations";
  readonly applied: number;
  readonly refused: number;
  readonly discarded: boolean;
}

export type PanelRevisionReviewProps = {
  readonly projectId: string;
  readonly onBoardChanged: (board: StoryboardBoardV1) => void;
  readonly onDone?: (summary: PanelRevisionSummary) => void;
} & (
  | { readonly kind: "dp"; readonly proposal: Pick<StoryboardDpPreview, "changes" | "notes" | "refused"> }
  | { readonly kind: "hues"; readonly proposal: Pick<StoryboardHuePreview, "changes" | "notes" | "refused"> }
  | { readonly kind: "negations"; readonly proposal: Pick<StoryboardNegationPreview, "changes" | "notes" | "refused"> }
);

/**
 * THE SELECTION KEY, and why it is not the panel id.
 *
 * The DP and the hue reviser change at most one thing per panel, so the panel
 * identified the change. The negation retake does not: `sketchPrompt` and
 * `motion` are separate bound fields reaching different lanes, and one panel can
 * offer a rewrite of both. Keyed by panel alone, ticking one would silently tick
 * and write the other.
 */
type AnyChange = DpPassPanelChange | HueRevisionChange | NegationRevisionChange;
const changeKey = (change: AnyChange): string =>
  "field" in change ? `${change.panelId}:${change.field}` : change.panelId;

const cameraLabel = (id: string) => STORYBOARD_CAMERA_MOVES.find((move) => move.id === id)?.label ?? id;
const arrowCount = (n: number) => (n === 0 ? "none" : n === 1 ? "1 arrow" : `${n} arrows`);

/**
 * Exactly the values shown: the panel, the values read, and the new values.
 * Labels and notes stay here.
 *
 * EVERY FIELD THE DP CAN PROPOSE HAS TO BE NAMED HERE, and `cameraDestination`
 * was not. It is optional on both `DpPassPanelChange` and `DpChangeSubmission`,
 * so leaving it out was type-clean and silent: the DP wrote a destination, the
 * server validated it, `DpDetail` did not show it, and the accept dropped it.
 * The one control §8as and §8bo measured as carrying the whole effect of a
 * camera move was reachable from no human path in the product.
 *
 * That is the defect `8f1c1941` fixed one layer down — "validated, reported as
 * applied, and stored nowhere" — and that audit stopped at the route without
 * following it into the component. The function directly below this one already
 * carries the lesson in its own docstring.
 */
export function dpSubmission(change: DpPassPanelChange): DpChangeSubmission {
  return {
    panelId: change.panelId,
    before: change.before,
    ...(change.motion !== undefined ? { motion: change.motion } : {}),
    ...(change.camera !== undefined ? { camera: change.camera } : {}),
    ...(change.subjectArrows !== undefined ? { subjectArrows: change.subjectArrows } : {}),
    ...(change.cameraDestination !== undefined ? { cameraDestination: change.cameraDestination } : {}),
  };
}

export function hueSubmission(change: HueRevisionChange): HueRevisionSubmission {
  return { panelId: change.panelId, before: change.before, after: change.after };
}

/** Exactly the values shown, WITH the field, so the server writes the one that was read. */
export function negationSubmission(change: NegationRevisionChange): NegationRevisionSubmission {
  return { panelId: change.panelId, field: change.field, before: change.before, after: change.after };
}

function BeforeAfter({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[6rem_1fr]">
      <span className="text-muted">{label}</span>
      <span><span className="text-muted line-through decoration-line">{before}</span> <span aria-hidden="true">→</span> <span className="text-fg">{after}</span></span>
    </div>
  );
}

function DpDetail({ change }: { change: DpPassPanelChange }) {
  return (
    <div className="space-y-1">
      {change.camera !== undefined && <BeforeAfter label="Camera" before={cameraLabel(change.before.camera)} after={cameraLabel(change.camera)} />}
      {change.motion !== undefined && <BeforeAfter label="Motion" before={change.before.motion || "no motion line"} after={change.motion} />}
      {change.subjectArrows !== undefined && (
        <BeforeAfter
          label="Red arrows"
          before={arrowCount(change.before.subjectArrows.length)}
          after={`${arrowCount(change.subjectArrows.length)}${change.subjectArrows.some((arrow) => arrow.note) ? `: ${change.subjectArrows.map((arrow) => arrow.note).filter(Boolean).join("; ")}` : ""}`}
        />
      )}
      {change.cameraDestination !== undefined && (
        <BeforeAfter
          label="Camera lands on"
          before={change.before.cameraDestination || "nothing named"}
          after={change.cameraDestination || "nothing named"}
        />
      )}
      {change.note && <p className="text-muted">The DP says: {change.note}</p>}
    </div>
  );
}

function HueDetail({ change }: { change: HueRevisionChange }) {
  return (
    <div className="space-y-1">
      <p className="text-muted">Colour words taken out: {change.hues.join(", ")}</p>
      <p>
        <span className="text-muted">Now: </span>
        {storyboardHueWordRuns(change.before).map((run, index) => (run.hue
          ? <mark key={index} className="rounded bg-warm/20 px-0.5 text-warm">{run.text}</mark>
          : <span key={index}>{run.text}</span>))}
      </p>
      <p><span className="text-muted">Revised: </span><span className="text-fg">{change.after}</span></p>
      {change.attempts > 1 && <p className="text-muted">The reviser needed {change.attempts} tries to leave every colour word out.</p>}
    </div>
  );
}

function NegationDetail({ change }: { change: NegationRevisionChange }) {
  return (
    <div className="space-y-1 pl-6">
      <p>
        <span className="text-muted">Says what is not there in the {change.fieldLabel}: </span>
        <span className="text-fg">{change.negations.join(", ")}</span>
      </p>
      <p><span className="text-muted">Now: </span><span className="text-fg">{change.before}</span></p>
      <p><span className="text-muted">Rewritten: </span><span className="text-fg">{change.after}</span></p>
      {change.attempts > 1 && <p className="text-muted">The reviser needed {change.attempts} tries to say it positively.</p>}
    </div>
  );
}

export function PanelRevisionReview(props: PanelRevisionReviewProps) {
  const { projectId, kind, onBoardChanged, onDone } = props;
  const changes: readonly AnyChange[] = props.proposal.changes;
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [written, setWritten] = useState<readonly string[]>([]);
  const [refusals, setRefusals] = useState<readonly PanelRevisionRefusal[]>([]);
  const [lastApplied, setLastApplied] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const inFlight = useRef(false);

  const who = kind === "dp" ? "The DP" : "The reviser";
  const open = changes.filter((change) => !written.includes(changeKey(change))).map(changeKey);
  const picked = selected.filter((key) => open.includes(key));
  const allPicked = open.length > 0 && picked.length === open.length;

  const toggle = (key: string) => setSelected((current) => (current.includes(key) ? current.filter((id) => id !== key) : [...current, key]));

  async function apply() {
    if (inFlight.current || picked.length === 0) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = props.kind === "dp"
        ? await applyStoryboardDpChanges(projectId, props.proposal.changes.filter((change) => picked.includes(changeKey(change))).map(dpSubmission))
        : props.kind === "hues"
          ? await applyStoryboardHueRevisions(projectId, props.proposal.changes.filter((change) => picked.includes(changeKey(change))).map(hueSubmission))
          : await applyStoryboardNegationRevisions(projectId, props.proposal.changes.filter((change) => picked.includes(changeKey(change))).map(negationSubmission));
      setWritten((current) => [...current, ...result.applied.map((change) => changeKey(change as AnyChange))]);
      setRefusals(result.refused);
      setLastApplied(result.applied.length);
      setSelected([]);
      if (result.board) onBoardChanged(result.board);
      onDone?.({ kind, applied: result.applied.length, refused: result.refused.length, discarded: false });
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : "The answer could not be read."} Check the board before applying again.`);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function discard() {
    if (inFlight.current) return;
    setDiscarded(true);
    setSelected([]);
    onDone?.({ kind, applied: 0, refused: 0, discarded: true });
  }

  const title = kind === "dp"
    ? "The DP's proposed changes"
    : kind === "hues"
      ? "Colour words the reviser would take out"
      : "Words that say what is NOT there";
  if (discarded) {
    return (
      <section aria-label={title} className={cn(PANEL_2, "p-3 text-xs")}>
        <p role="status" className="text-muted">Proposal put away. {written.length === 0 ? "Nothing was written." : "Panels already written keep their new words."}</p>
      </section>
    );
  }

  const scenes = [...new Set(changes.map((change) => change.sceneNumber))].sort((a, b) => a - b);
  return (
    <section aria-label={title} className={cn(PANEL_2, "space-y-3 p-3 text-xs")}>
      <div className="font-semibold text-fg">{title}</div>
      {changes.length === 0
        ? <p className="text-muted">{who} proposes no changes.</p>
        : <p className="text-muted">Nothing is written until you apply. Tick the panels you want changed; the rest keep their words.</p>}
      {scenes.map((sceneNumber) => (
        <div key={sceneNumber} className="space-y-2">
          <div className="font-medium text-fg">Scene {sceneNumber}</div>
          <ul className="space-y-2">
            {changes.filter((change) => change.sceneNumber === sceneNumber).map((change) => {
              const key = changeKey(change);
              const done = written.includes(key);
              const refusal = refusals.find((entry) => entry.panelId === change.panelId);
              const what = "field" in change ? `${change.beat}, ${change.fieldLabel}` : change.beat;
              return (
                <li key={key} className="space-y-1 rounded border border-line p-2">
                  <label className="flex items-start gap-2">
                    {done
                      ? <span className="text-good">Written</span>
                      : <input type="checkbox" checked={selected.includes(key)} disabled={busy} aria-label={`Change scene ${sceneNumber}: ${what}`} onChange={() => toggle(key)} />}
                    <span className="font-medium text-fg">{what}</span>
                  </label>
                  {props.kind === "dp"
                    ? <DpDetail change={change as DpPassPanelChange} />
                    : props.kind === "hues"
                      ? <HueDetail change={change as HueRevisionChange} />
                      : <NegationDetail change={change as NegationRevisionChange} />}
                  {refusal && <p role="alert" className="text-danger">Not written: {refusal.reason}</p>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {(props.proposal.notes.length > 0 || props.proposal.refused.length > 0) && (
        <div className="space-y-1 text-muted">
          <div>Not proposed</div>
          <ul className="list-disc pl-4">
            {props.proposal.notes.map((note, index) => <li key={`note-${index}`}>{note}</li>)}
            {props.proposal.refused.map((entry, index) => <li key={`refused-${index}`}>{entry.what}: {entry.reason}</li>)}
          </ul>
        </div>
      )}
      {lastApplied !== null && (
        <p role="status" className="text-muted">
          {lastApplied === 0 ? "No panel was written." : lastApplied === 1 ? "1 panel written." : `${lastApplied} panels written.`}
          {refusals.length > 0 ? ` ${refusals.length === 1 ? "1 panel was" : `${refusals.length} panels were`} not written; the reason is under each.` : ""}
        </p>
      )}
      {refusals.filter((entry) => !changes.some((change) => change.panelId === entry.panelId)).map((entry) => (
        <p key={entry.panelId} role="alert" className="text-danger">Not written: scene {entry.sceneNumber ?? "?"}, {entry.beat}: {entry.reason}</p>
      ))}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {open.length > 0 && <Button disabled={busy} onClick={() => setSelected(allPicked ? [] : open)}>{allPicked ? "Clear selection" : "Select all"}</Button>}
        {open.length > 0 && <Button variant="primary" disabled={busy || picked.length === 0} onClick={() => apply()}>Apply {picked.length} selected</Button>}
        <Button disabled={busy} onClick={discard}>Discard</Button>
      </div>
    </section>
  );
}
