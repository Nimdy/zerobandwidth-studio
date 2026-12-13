"use client";
import type { DirectorQuestionRevision } from "@/lib/director/conversation-types";
import type { RevisionChange, RevisionUnit } from "@/lib/projects/planning/revision-scope";
import { wordDiff } from "@/lib/text/word-diff";
import { cn } from "@/lib/utils";

/**
 * WHAT CHANGED FROM VERSION N, WORD BY WORD (wave 2 corr-3, 2026-11-24; the owner's emphasis: "the artist can see exactly
 * what changed"). This shows the question's own `revision` (`planningRevisionScope`): each changed part in the artist's
 * words, removed words struck and added words marked, the parts the note did not ask for first, the first five parts and
 * the first three changes of each open and the rest one press away. Everything it shows is already in the artist's words
 * (the scope says an id through a name, or only that it changed); it prints no path, key or id. Asked-for marks appear
 * only for a correction whose target was read; a new pass that read no version and Update's carry-forward say so in their
 * heading and carry none. The card and the panel render this same component from the same reading. It sends nothing.
 */
const OPEN_UNITS = 5, OPEN_CHANGES = 3;
const order = (unit: RevisionUnit) => (unit.inTarget === false ? 0 : unit.inTarget === null ? 1 : 2);

/** The dashboard's spacing (telemetry-dashboard.tsx): every segment is followed by a space, so words never run together. */
function Segments({ before, after }: { before: string; after: string }) {
  return <>{wordDiff(before, after).map((segment, index) => segment.op === "same" ? <span key={index} data-diff="same">{segment.text}{" "}</span>
    : segment.op === "del" ? <del key={index} data-diff="del" className="text-danger/90 decoration-danger/70">{segment.text}{" "}</del>
    : <ins key={index} data-diff="add" className="rounded-sm bg-good/15 text-good no-underline">{segment.text}{" "}</ins>)}</>;
}

function ChangeLine({ change, marked }: { change: RevisionChange; marked: boolean }) {
  const unasked = marked && change.inTarget === false;
  return <p data-revision-change={change.inTarget === null ? "unknown" : String(change.inTarget)} className="min-w-0 break-words leading-relaxed">
    {change.label || unasked ? <span className="text-muted">{change.label}{unasked ? <span className="text-warm">{change.label ? " " : ""}(not asked for)</span> : null}{": "}</span> : null}
    {change.show === "words" ? <Segments before={change.before ?? ""} after={change.after ?? ""} />
      : change.show === "value" ? <>{change.before ? <del data-diff="del" className="text-danger/90 decoration-danger/70">{change.before}</del> : <span className="text-muted">none</span>}
        {" → "}{change.after ? <ins data-diff="add" className="rounded-sm bg-good/15 text-good no-underline">{change.after}</ins> : <span className="text-muted">none</span>}</>
      : <span data-revision-note="">{change.note}</span>}
  </p>;
}

function UnitChanges({ unit, marked }: { unit: RevisionUnit; marked: boolean }) {
  /* A part with some changes asked for and some not (a blocking scene asked only for its exit): each unasked change is marked. */
  const mixed = marked && unit.changes.some((change) => change.inTarget === true) && unit.changes.some((change) => change.inTarget === false);
  const open = unit.changes.slice(0, OPEN_CHANGES), folded = unit.changes.slice(OPEN_CHANGES);
  return <li data-revision-unit={unit.id} data-in-target={unit.inTarget === null ? "unknown" : String(unit.inTarget)}
    className={cn("space-y-1 border-l-2 pl-3", marked && unit.inTarget === false ? "border-warm/60" : "border-line")}>
    <p className="font-medium">{unit.label}{!marked ? null : mixed ? <span className="font-normal text-warm"> · partly not asked for</span>
      : unit.inTarget === false ? <span className="font-normal text-warm"> · not asked for</span>
      : unit.inTarget ? <span className="font-normal text-muted"> · asked for</span> : null}{unit.sentences.total ? <span className="font-normal text-muted"> · {unit.sentences.changed} of {unit.sentences.total} sentences changed</span> : null}</p>
    {open.map((change) => <ChangeLine key={change.path} change={change} marked={marked} />)}
    {folded.length > 0 && <details data-revision-unit-more="">
      <summary className="focusable cursor-pointer text-muted hover:text-fg">{folded.length} more {folded.length === 1 ? "change" : "changes"} here</summary>
      <div className="mt-1 space-y-1">{folded.map((change) => <ChangeLine key={change.path} change={change} marked={marked} />)}</div>
    </details>}
    {unit.moreChanges > 0 && <p className="text-muted">…and {unit.moreChanges} more {unit.moreChanges === 1 ? "change" : "changes"} here, not listed.</p>}
  </li>;
}

/**
 * WHAT ACCEPTING ALSO WRITES (wave 2 PT4): the question's own `acceptWrites`, said before the press, on the card and in
 * the panel alike: the board it creates, the style it writes, a place's frozen picture with the views kept for it in
 * earlier films, the cast it adds to References, the panels it writes or removes. It reads, and sends nothing.
 */
export function AcceptingAlso({ writes, className }: { writes: readonly string[] | null | undefined; className?: string }) {
  if (!writes?.length) return null;
  return <section aria-label="Accepting also" data-film-accept-writes="" className={cn("space-y-1 text-xs", className)}>
    <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">Accepting also</p>
    <ul className="space-y-1 border-l-2 border-line pl-3 leading-relaxed text-fg/85">{writes.map((line) => <li key={line} className="min-w-0">{line}</li>)}</ul>
  </section>;
}

/** The heading's own words for what kind of pass wrote the version. */
function heading(revision: DirectorQuestionRevision): string {
  if (revision.how === "guidance") return `What differs from version ${revision.baseVersion} · a new pass`;
  if (revision.how === "carried") return `What Update changed from version ${revision.baseVersion}`;
  return `What changed from version ${revision.baseVersion}`;
}

export function RevisionDiff({ revision, className }: { revision: DirectorQuestionRevision; className?: string }) {
  const marked = revision.scope.target.kind === "fix" || revision.scope.target.kind === "named";
  const units = [...revision.scope.units].sort((a, b) => order(a) - order(b));
  const first = units.slice(0, OPEN_UNITS), rest = units.slice(OPEN_UNITS);
  return <section aria-label={heading(revision)} data-revision-diff="" data-revision-how={revision.how} className={cn("space-y-2 text-xs", className)}>
    <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">{heading(revision)}</p>
    <p data-revision-sentence="" className="leading-relaxed">{revision.sentence}</p>
    {revision.scope.lostFurniture.length > 0 && <p data-revision-lost="" className="leading-relaxed text-warm">No longer in the words: {revision.scope.lostFurniture.join(", ")}.</p>}
    {revision.scope.unanchoredSetups.length > 0 && <p data-revision-unanchored="" className="leading-relaxed text-warm">No longer tied to a part of the place: set-up {revision.scope.unanchoredSetups.join(", ")}.</p>}
    {first.length > 0 && <ul className="space-y-2">{first.map((unit) => <UnitChanges key={unit.id} unit={unit} marked={marked} />)}</ul>}
    {rest.length > 0 && <details data-revision-more="">
      <summary className="focusable cursor-pointer text-muted hover:text-fg">Show {rest.length} more</summary>
      <ul className="mt-2 space-y-2">{rest.map((unit) => <UnitChanges key={unit.id} unit={unit} marked={marked} />)}</ul>
    </details>}
    {revision.scope.moreUnits > 0 && <p className="text-muted">…and {revision.scope.moreUnits} more {revision.scope.moreUnits === 1 ? "part" : "parts"} changed, not listed.</p>}
  </section>;
}
