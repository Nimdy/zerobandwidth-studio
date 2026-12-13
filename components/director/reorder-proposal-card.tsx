"use client";
import { useRef, useState, type ReactNode } from "react";
import { Badge, Button, PANEL_2, PanelTitle, SectionLabel } from "@/components/ui/primitives";
import type { DirectorReorderProposalV1, DirectorReorderProposalView, DirectorReorderRow, ShotOrderBinRow, ShotOrderConsequenceKind, ShotOrderProposal, ShotOrderRow } from "@/lib/director/reorder-proposal";
import type { FilmPlanConsequenceKind, FilmPlanReview, FilmPlanRowPlace, FilmPlanRowText } from "@/lib/projects/planning/film-structure-edit";
import { planEditedTimeline, type TimelineEditPlanEntry } from "@/lib/projects/timeline-edit";
import { cn } from "@/lib/utils";

/** One before → after cell, shared by every reorder review (the cut's and the plan's); what changes is lit, what stays is quiet. */
function Change({ before, after }: { before: string | null; after: string | null }) {
  return <span data-changed={before !== after || undefined} className={before === after ? "text-muted" : "font-semibold text-fg"}>{before ?? "—"} → {after ?? "—"}</span>;
}

const windowText = (row: DirectorReorderRow, slot?: TimelineEditPlanEntry) => slot
  ? `${slot.start.toFixed(3)}–${(slot.start + slot.seconds).toFixed(3)} s`
  : row.audioStart === null || row.audioEnd === null ? "Unscored" : `${row.audioStart}–${row.audioEnd} s`;
const durationText = (row: DirectorReorderRow, slot?: TimelineEditPlanEntry) => `${slot ? slot.seconds.toFixed(3) : row.durationSeconds} s`;

/** When a decision was saved, as the rest of the studio says a time (it showed the raw ISO stamp, "2026-12-08T09:41:19.661Z"). */
export function savedAt(iso: string): string {
  const when = new Date(iso);
  return Number.isNaN(when.getTime()) ? `at ${iso}` : `on ${when.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`;
}

type Decide = (proposalId: string, decision: "accept" | "refuse") => Promise<unknown>;

/** One press at a time: a click in flight cannot dispatch twice, and a failed read says how to recover. */
function useDecision(proposalId: string, onDecision: Decide) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  async function decide(choice: "accept" | "refuse") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(null);
    try { await onDecision(proposalId, choice); }
    catch (error) { setError(`${error instanceof Error ? error.message : "The decision response could not be read."} Retry this proposal to read its saved decision.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return { busy, error, decide };
}

/**
 * A SHOT ORDER PROPOSAL'S REVIEW: the Director's earlier/later as it was recorded (version 1), or the generalised Shot
 * order proposal (version 2, P3). Viewing never decides; Accept and Refuse are the artist's two presses.
 */
export function DirectorReorderProposalCard({ view, onDecision }: {
  view: DirectorReorderProposalView;
  onDecision: Decide;
}) {
  return view.proposal.version === 2
    ? <ShotOrderProposalCard proposal={view.proposal} historySyncPending={view.historySyncPending} onDecision={onDecision} />
    : <ReorderProposalV1Card proposal={view.proposal} historySyncPending={view.historySyncPending} onDecision={onDecision} />;
}

function ReorderProposalV1Card({ proposal, historySyncPending, onDecision }: {
  proposal: DirectorReorderProposalV1;
  historySyncPending: boolean;
  onDecision: Decide;
}) {
  const { busy, error, decide } = useDecision(proposal.id, onDecision);
  const decision = proposal.decision;
  const byId = new Map(proposal.source.shots.map(row => [row.id, row]));
  const savedOrder = proposal.preview.originalShotOrder?.map(id => byId.get(id)?.label ?? id).join(" → ");
  const mode = proposal.source.timelineEditMode;
  const cutSlots = (rows: DirectorReorderRow[]) => new Map(mode ? planEditedTimeline(rows.map(row => ({
    id: row.id, clip: row.clipEdit!.source.ref, clipRunId: row.clipEdit!.source.clipRunId, clipEdit: row.clipEdit,
  })), mode).map(entry => [entry.shotId, entry]) : []);
  const beforeSlots = cutSlots(proposal.source.shots);
  const afterSlots = cutSlots(proposal.preview.shots);

  return (
    <section aria-label="Shot reorder proposal" className={cn(PANEL_2, "space-y-3 p-3 text-xs")}>
      <div className="font-semibold text-fg">{decision?.kind === "accepted" ? "Reorder applied" : decision?.kind === "refused" ? "Reorder refused" : decision?.kind === "stale" ? "Preview is out of date" : "Review shot reorder"}</div>
      <p className="text-muted">{proposal.reason}</p>
      {decision?.kind === "stale" && <p className="text-warm">{decision.reason} No shots were changed.</p>}
      {decision?.kind === "refused" && <p className="text-muted">No shots were changed.</p>}
      {decision && <p className="text-muted">{decision.actor === "producer" ? "Your decision" : "Source check"} saved {savedAt(decision.at)}.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-meta">
          <caption className="pb-2 text-left text-muted">Complete cut: before → after</caption>
          <thead><tr>{["Shot", "Position", "Scene", mode ? "Cut window" : "Audio window", mode ? "Edited duration" : "Duration", ...(mode ? ["Source selection"] : [])].map(label => <th key={label} className="whitespace-nowrap p-1 font-medium">{label}</th>)}</tr></thead>
          <tbody>{proposal.preview.shots.map(after => {
            const before = byId.get(after.id)!;
            return <tr key={after.id} className="border-t border-line align-top">
              <td className="p-1"><span>{after.label}</span><span className="block font-mono text-3xs text-muted">{after.id}</span></td>
              <td className="whitespace-nowrap p-1"><Change before={String(proposal.source.shots.findIndex(row => row.id === after.id) + 1)} after={String(after.index + 1)} /></td>
              <td className="whitespace-nowrap p-1"><Change before={String(before.sceneNumber ?? "None")} after={String(after.sceneNumber ?? "None")} /></td>
              <td className="whitespace-nowrap p-1"><Change before={windowText(before, beforeSlots.get(before.id))} after={windowText(after, afterSlots.get(after.id))} /></td>
              <td className="whitespace-nowrap p-1"><Change before={durationText(before, beforeSlots.get(before.id))} after={durationText(after, afterSlots.get(after.id))} /></td>
              {mode && after.clipEdit && <td className="whitespace-nowrap p-1">{after.clipEdit.inFrame}–{after.clipEdit.outFrame - 1} · {after.clipEdit.holdFrames} hold frames</td>}
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="text-muted">{proposal.source.originalShotOrder?.length ? "Saved original order stays: " : "Original order will be saved: "}{savedOrder}.</p>
      {!decision && <p className="text-muted">Keeps the existing media attached to each shot. This changes the cut only; it does not render.</p>}
      {historySyncPending && <p role="status" className="text-warm">{decision ? "Your decision is saved; history needs syncing." : "Your preview is saved; history needs syncing. Accepting or refusing also retries that sync."}</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {!decision ? <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => decide("accept")}>Accept reorder</Button>
        <Button disabled={busy} onClick={() => decide("refuse")}>Refuse reorder</Button>
      </div> : historySyncPending && <Button disabled={busy} onClick={() => decide(decision.kind === "refused" ? "refuse" : "accept")}>Retry history sync</Button>}
    </section>
  );
}


const SHOT_ORDER_GROUPS: readonly { readonly title: string; readonly kinds: readonly ShotOrderConsequenceKind[] }[] = [
  { title: "Into and out of the film", kinds: ["leaves", "returns", "new", "song"] },
  { title: "Holds and clips", kinds: ["hold"] },
  { title: "Bridges and landing stills", kinds: ["bridge", "landing"] },
  { title: "The board and the plan", kinds: ["panels", "approval", "plan"] },
];
const orderWindow = (row: ShotOrderRow) => row.audioStart === null || row.audioEnd === null ? "Unscored" : `${row.audioStart}–${row.audioEnd} s`;
const orderMedia = (row: { still: boolean; clip: boolean; takes: number }) => [row.still ? "still" : null, row.clip ? "clip" : null, row.takes ? `${row.takes} take${row.takes === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ") || "nothing yet";

/**
 * THE SHOT ORDER PROPOSAL (P3): the whole film before and after, every Shot's place, scene, slot and hold, what each
 * carries (kept wherever it goes), the Shots going into and out of the "Out of the film" bin, and every consequence,
 * each kept and marked, never cleared. The server planned all of it; nothing here decides.
 */
function ShotOrderProposalCard({ proposal, historySyncPending, onDecision }: {
  proposal: ShotOrderProposal;
  historySyncPending: boolean;
  onDecision: Decide;
}) {
  const { busy, error, decide } = useDecision(proposal.id, onDecision);
  const decision = proposal.decision;
  const before = new Map(proposal.source.shots.map((row) => [row.id, row]));
  const after = new Map(proposal.preview.shots.map((row) => [row.id, row]));
  const leaving = proposal.source.shots.filter((row) => !after.has(row.id));
  const rows: { readonly key: string; readonly was: ShotOrderRow | null; readonly now: ShotOrderRow | null; readonly bin: ShotOrderBinRow | null }[] = [
    ...proposal.preview.shots.map((row) => ({ key: row.id, was: before.get(row.id) ?? null, now: row, bin: null })),
    ...leaving.map((row) => ({ key: row.id, was: row, now: null, bin: proposal.preview.bin.find((entry) => entry.id === row.id) ?? null })),
  ];
  const fromBin = new Set(proposal.source.bin.map((row) => row.id));
  const place = (row: ShotOrderRow | null) => row ? String(row.index + 1).padStart(2, "0") : null;
  const scene = (row: ShotOrderRow | null) => row ? String(row.sceneNumber ?? "None") : null;
  const held = (row: ShotOrderRow | null) => row ? `${Math.round(row.durationSeconds * 100) / 100} s` : null;
  const slotText = (row: ShotOrderRow | null) => row ? orderWindow(row) : null;
  /* A shot MOVES when its order among the shots that stay changes; one whose number shifts only because a shot came
     or went keeps its order, and is folded with the shots that stay. */
  const kept = (ids: readonly string[]) => ids.filter((id) => before.has(id) && after.has(id));
  const rankBefore = new Map(kept(proposal.source.shots.map((row) => row.id)).map((id, at) => [id, at]));
  const rankAfter = new Map(kept(proposal.preview.shots.map((row) => row.id)).map((id, at) => [id, at]));
  const changes = (entry: (typeof rows)[number]) => !entry.was || !entry.now || rankBefore.get(entry.key) !== rankAfter.get(entry.key)
    || entry.was.durationSeconds !== entry.now.durationSeconds || entry.was.sceneNumber !== entry.now.sceneNumber;
  const moving = rows.filter(changes), staying = rows.filter((entry) => !changes(entry));
  const shifted = staying.filter((entry) => entry.was!.index !== entry.now!.index).length;
  /* The audio window column only where the cut is laid on a song. */
  const scored = [...proposal.source.shots, ...proposal.preview.shots].some((row) => row.audioStart !== null && row.audioEnd !== null);
  const binAfter = proposal.preview.bin;
  const title = decision?.kind === "accepted" ? "Shot order change applied" : decision?.kind === "refused" ? "Shot order change refused" : decision?.kind === "stale" ? "Preview is out of date" : "Review the Shot order change";
  const table = (entries: typeof rows) => <div className="overflow-x-auto">
    <table className="w-full text-left text-meta">
      <caption className="sr-only">The film before → after</caption>
      <thead><tr>{["Shot", "Place", "Scene", ...(scored ? ["Audio window"] : []), "Hold", "Carries"].map((label) => <th key={label} className="whitespace-nowrap p-1 font-medium">{label}</th>)}</tr></thead>
      <tbody>{entries.map((entry) => {
        const shown = entry.now ?? entry.was!;
        return <tr key={entry.key} data-shot-order-row={entry.now ? entry.was ? "kept" : entry.now.made ? "new" : "returns" : "leaves"} className={cn("border-t border-line align-top", !entry.now && "zb-bin-leaving", entry.now && !entry.was && "zb-bin-arriving")}>
          <td className="p-1"><span>{shown.label}</span>
            {entry.now?.made && <Badge tone="accent" className="ml-1">new</Badge>}
            {entry.now && !entry.was && !entry.now.made && fromBin.has(entry.key) && <Badge tone="good" className="ml-1">back from the bin</Badge>}
            {!entry.now && <Badge tone="warm" className="ml-1">to the bin</Badge>}</td>
          <td className="whitespace-nowrap p-1"><Change before={place(entry.was)} after={place(entry.now)} /></td>
          <td className="whitespace-nowrap p-1"><Change before={scene(entry.was)} after={scene(entry.now)} /></td>
          {scored && <td className="whitespace-nowrap p-1"><Change before={slotText(entry.was)} after={slotText(entry.now)} /></td>}
          <td className="whitespace-nowrap p-1 tabular-nums"><Change before={held(entry.was)} after={held(entry.now)} /></td>
          <td className="whitespace-nowrap p-1 text-muted">{orderMedia(shown)}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
  return (
    <section aria-label="Shot order proposal" data-shot-order-proposal={decision?.kind ?? "pending"} className={cn(PANEL_2, "zb-bin-proposal space-y-3 p-3 text-xs")}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <PanelTitle as="h4">{title}</PanelTitle>
        <span className="text-muted">{`${moving.length} of ${rows.length} shot${rows.length === 1 ? "" : "s"} change${binAfter.length ? ` · ${binAfter.length} out of the film` : ""}`}</span>
      </div>
      <p className="text-muted">{proposal.reason}</p>
      {decision?.kind === "stale" && <p className="text-warm">{decision.reason} No shots were changed.</p>}
      {decision?.kind === "refused" && <p className="text-muted">No shots were changed.</p>}
      {decision && <p className="text-muted">{decision.actor === "producer" ? "Your decision" : "Source check"} saved {savedAt(decision.at)}.</p>}
      {moving.length > 0 && <div className="space-y-1"><SectionLabel>What changes</SectionLabel>{table(moving)}</div>}
      {staying.length > 0 && <details>
        <summary className="cursor-pointer text-muted hover:text-fg">{`${staying.length} other shot${staying.length === 1 ? " keeps its" : "s keep their"} order, hold and scene${shifted ? `; ${shifted} shift${shifted === 1 ? "s" : ""} along by the shots that come and go` : ""}`}</summary>
        <div className="mt-1">{table(staying)}</div>
      </details>}
      {SHOT_ORDER_GROUPS.map((group) => {
        const lines = proposal.preview.consequences.filter((row) => group.kinds.includes(row.kind));
        return lines.length ? <div key={group.title} className="space-y-1"><SectionLabel>{group.title}</SectionLabel>
          <ul className="space-y-1 text-fg/85">{lines.map((row, at) => <li key={at} className="flex gap-2"><span aria-hidden className="text-warm">•</span><span>{row.text}</span></li>)}</ul></div> : null;
      })}
      {binAfter.length > 0 && <div className="space-y-1">
        <SectionLabel>Out of the film, after</SectionLabel>
        <p className="text-muted">{binAfter.map((row) => `${row.label} (${orderMedia(row)})`).join(" · ")}</p>
      </div>}
      {!decision && <p className="text-muted">Keeps every still, clip, take and Run of every Shot; nothing is deleted and nothing renders.</p>}
      {historySyncPending && <p role="status" className="text-warm">{decision ? "Your decision is saved; history needs syncing." : "Your preview is saved; history needs syncing. Accepting or refusing also retries that sync."}</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {!decision ? <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => decide("accept")}>Accept this change</Button>
        <Button disabled={busy} onClick={() => decide("refuse")}>Refuse it</Button>
      </div> : historySyncPending && <Button disabled={busy} onClick={() => decide(decision.kind === "refused" ? "refuse" : "accept")}>Retry the history sync</Button>}
    </section>
  );
}

const CONSEQUENCE_GROUPS: readonly { readonly title: string; readonly kinds: readonly FilmPlanConsequenceKind[] }[] = [
  { title: "Built Shots", kinds: ["built", "clip"] },
  { title: "Bridges and landing stills", kinds: ["bridge", "landing"] },
  { title: "Sketches", kinds: ["sketch"] },
  { title: "New and leaving", kinds: ["new", "removed"] },
  { title: "The board", kinds: ["approval", "hand-edited", "busy"] },
];
/** The Review's two tables: what changes, shown; the shots that stay as they are, folded (each read the same way). */
function PlanRows({ quiet, count, children }: { quiet: boolean; count: number; children: ReactNode }) {
  if (!quiet) return <div className="space-y-1"><SectionLabel>What changes</SectionLabel>{children}</div>;
  return <details className="group/rows">
    <summary className="cursor-pointer text-muted hover:text-fg">{`${count} other shot${count === 1 ? " stays" : "s stay"} as ${count === 1 ? "it is" : "they are"}: place, scene, hold and words`}</summary>
    <div className="mt-1">{children}</div>
  </details>;
}
const FIELD_WORDS: Readonly<Record<FilmPlanRowText["field"], string>> ={ sketch: "Sketch words", still: "Still instruction", motion: "Motion instruction", seed: "Sketch seed" };

/**
 * THE PLAN DRAFT'S REVIEW (spec §2.2), the same before → after reading as the cut's reorder above, for the plan: every
 * shot's place, scene, hold and where its scene's length comes from, the exact recomposed words wherever they change,
 * the consequences (each kept and marked, never cleared) and what refuses. Accept is the one press that writes, and
 * only when nothing refuses and every hand-edited panel is confirmed. The server answered all of it; nothing here
 * decides.
 */
export function FilmPlanDraftReview({ mode, review, loading, error, busy, confirmed, onConfirm, onAccept, onBack }: {
  mode: "draft" | "undo";
  review: FilmPlanReview | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  confirmed: readonly string[];
  onConfirm: (panelId: string, on: boolean) => void;
  onAccept: () => void;
  onBack: () => void;
}) {
  const fps = review?.fps ?? 24;
  const seconds = (frames: number | null | undefined) => frames === null || frames === undefined ? null : `${Math.round((frames / fps) * 10) / 10} s`;
  const clock = (frames: number) => { const tenths = Math.round((frames / fps) * 10), minutes = Math.floor(tenths / 600), rest = tenths - minutes * 600;
    return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, "0")}${rest % 10 ? `.${rest % 10}` : ""}`; };
  const scene = (place: FilmPlanRowPlace | null) => place ? `${place.sceneNumber}${place.sceneTitle ? ` ${place.sceneTitle}` : ""}` : null;
  const origin = (place: FilmPlanRowPlace | null) => place ? (place.timing === "declared" ? "your story" : "the Director") : null;
  const nth = (place: FilmPlanRowPlace | null) => place ? String(place.number).padStart(2, "0") : null;
  const unconfirmed = review?.confirm.filter((row) => !confirmed.includes(row.panelId)) ?? [];
  const canAccept = !!review && !loading && !busy && review.refusals.length === 0 && unconfirmed.length === 0;
  const moves = (row: FilmPlanReview["rows"][number]) => !row.before || !row.after || row.before.number !== row.after.number || row.before.frames !== row.after.frames || row.before.sceneId !== row.after.sceneId || row.text.length > 0;
  const changed = review?.rows.filter(moves).length ?? 0, still = review?.rows.filter((row) => !moves(row)) ?? [];
  const sceneChanges = review?.scenes.filter((row) => row.before !== row.after || row.numberBefore !== row.numberAfter) ?? [];
  return <section aria-label={mode === "undo" ? "Review: undo the last plan change" : "Review the plan draft"} data-film-draft-review={mode} className={cn(PANEL_2, "zb-draft-review space-y-3 p-3 text-xs")}>
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <PanelTitle as="h4">{mode === "undo" ? "Undo the last plan change" : "Review the plan draft"}</PanelTitle>
      {review && <span className="text-muted">{`${changed} of ${review.rows.length} shot${review.rows.length === 1 ? "" : "s"} change${review.afterFrames !== null ? ` · film ${clock(review.beforeFrames)} → ${clock(review.afterFrames)}` : ""}${review.targetFrames !== null ? ` · your target ${clock(review.targetFrames)}` : ""}`}</span>}
    </div>
    <p className="text-muted">{mode === "undo"
      ? "Accepting restores the scene timing and the shot lists as they were before the last change, as new versions. Nothing is deleted; the change stays in the history."
      : "Accepting records the new scene timing and every shot list as your edit, together, and writes the board again in the new order. Built Shots, stills and clips are never moved or cleared here."}</p>
    {loading && <p role="status" className="text-muted">Reading the change against your plan…</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
    {review && <>
      {sceneChanges.length > 0 && <p className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {sceneChanges.map((row) => <span key={row.id}>Scene{row.title ? ` “${row.title}”` : ""}: <Change before={row.before === null ? null : `${row.numberBefore === row.numberAfter ? "" : `#${row.numberBefore} · `}${clock(row.before)}`}
          after={row.after === null ? null : `${row.numberBefore === row.numberAfter ? "" : `#${row.numberAfter} · `}${clock(row.after)}`} /></span>)}
      </p>}
      {[review.rows.filter(moves), still].map((rows, at) => rows.length === 0 ? null : <PlanRows key={at} quiet={at === 1} count={rows.length}>
        <div className="overflow-x-auto">
        <table className="w-full text-left text-meta">
          <caption className="sr-only">{at === 0 ? "What changes: before → after" : "Shots that stay as they are"}</caption>
          <thead><tr>{["Shot", "Place", "Scene", "Hold", "Length from", "Words"].map((label) => <th key={label} className="whitespace-nowrap p-1 font-medium">{label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.key} data-plan-row={row.after ? "kept" : "leaving"} className={cn("border-t border-line align-top", (!row.before || !row.after) && "bg-warm/5")}>
            <td className="p-1"><span className="font-mono text-accent">{nth(row.after ?? row.before)}</span> {row.title ?? "Untitled"}{!row.before && <Badge tone="accent" className="ml-1">new</Badge>}{!row.after && <Badge tone="warm" className="ml-1">leaves</Badge>}</td>
            <td className="whitespace-nowrap p-1"><Change before={nth(row.before)} after={nth(row.after)} /></td>
            <td className="p-1"><Change before={scene(row.before)} after={scene(row.after)} /></td>
            <td className="whitespace-nowrap p-1 tabular-nums"><Change before={seconds(row.before?.frames)} after={seconds(row.after?.frames)} /></td>
            <td className="whitespace-nowrap p-1"><Change before={origin(row.before)} after={origin(row.after)} /></td>
            <td className="p-1">{row.text.length === 0 ? <span className="text-muted">unchanged, byte for byte</span> : <details>
              <summary className="cursor-pointer text-warm">{row.text.map((entry) => FIELD_WORDS[entry.field].toLowerCase()).join(", ")}</summary>
              <dl className="mt-1 space-y-1.5">{row.text.map((entry) => <div key={entry.field}><dt className="text-3xs uppercase tracking-wider text-muted">{FIELD_WORDS[entry.field]}</dt>
                {entry.before !== null && <dd className="text-muted line-through decoration-danger/60">{entry.before}</dd>}<dd className="text-fg">{entry.after}</dd></div>)}</dl>
            </details>}</td>
          </tr>)}</tbody>
        </table>
        </div>
      </PlanRows>)}
      {CONSEQUENCE_GROUPS.map((group) => {
        const rows = review.consequences.filter((row) => group.kinds.includes(row.kind));
        return rows.length ? <div key={group.title} className="space-y-1"><SectionLabel>{group.title}</SectionLabel>
          <ul className="space-y-1 text-fg/85">{rows.map((row, at) => <li key={at} className="flex gap-2"><span aria-hidden className="text-warm">•</span><span>{row.text}</span></li>)}</ul></div> : null;
      })}
      {review.confirm.length > 0 && <fieldset className="space-y-1"><legend className="text-muted">Panels this change replaces or takes off the board: tick each one. A hand-edited panel gets the plan&apos;s words back; a built shot&apos;s panel leaves, and its Shot follows into the Out of the film bin.</legend>
        {review.confirm.map((row) => <label key={row.panelId} className="flex items-center gap-2"><input type="checkbox" checked={confirmed.includes(row.panelId)} onChange={(event) => onConfirm(row.panelId, event.target.checked)} /> {row.label}</label>)}
      </fieldset>}
      {review.refusals.length > 0 && <div role="alert" className="space-y-1 text-danger"><SectionLabel className="text-danger">Not yet</SectionLabel>{review.refusals.map((line) => <p key={line}>{line}</p>)}</div>}
    </>}
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" disabled={!canAccept} onClick={onAccept}>{busy ? "Accepting…" : mode === "undo" ? "Accept the undo" : "Accept the plan change"}</Button>
      <Button variant="ghost" disabled={busy} onClick={onBack}>{mode === "undo" ? "Keep the plan as it is" : "Back to the draft"}</Button>
    </div>
  </section>;
}
