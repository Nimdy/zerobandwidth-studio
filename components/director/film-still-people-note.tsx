"use client";
import { Spinner } from "@/components/ui/primitives";
import { filmStillPeopleMismatch, filmStillPeopleWords, type FilmStillPeopleCheck } from "@/lib/projects/film-still-people";

/**
 * WHAT THE PICTURE READER COUNTED IN THIS STILL, said under the shot on Still and Motion (owner, 2026-12-07: "two people
 * in the image, why wasn't this caught"). While it counts, a quiet line; a count that matches the shot's plan, one short
 * line; a different count, the warning with where it saw each person and what to do. Advisory: it changes no button's
 * authority and draws nothing.
 */
export function FilmStillPeopleNote({ check, shotIndex }: { check: FilmStillPeopleCheck | null; shotIndex: number }) {
  if (!check) return null;
  if (check.state === "waiting") return <p role="status" data-still-people="waiting" className="flex items-center gap-2 text-xs text-muted"><Spinner /> The picture reader is counting the people in this still.</p>;
  if (check.state === "failed") return <p data-still-people="failed" className="text-xs text-muted">The picture reader could not count the people in this still: {check.error}</p>;
  if (!filmStillPeopleMismatch(check)) return <p data-still-people="matches" className="text-xs text-muted"><span aria-hidden className="text-good">✓ </span>
    {`The picture reader counted ${check.people === 0 ? "nobody" : check.people === 1 ? "1 person" : `${check.people} people`}, as the shot plans.`}</p>;
  return <div role="alert" data-still-people="differs" className="space-y-1.5 rounded-lg border border-warm/45 bg-warm/10 px-3 py-2.5 text-sm leading-relaxed">
    <p className="font-semibold text-warm">{filmStillPeopleWords(check, shotIndex)}</p>
    {check.where.length > 0 && <ul aria-label="Where it saw them" className="list-disc space-y-0.5 pl-5 text-xs text-fg/85">
      {check.where.map((line, index) => <li key={index}>{line}</li>)}
    </ul>}
    <p className="text-xs text-fg/80">Open the picture and look before it becomes a clip: draw it again, or change its words by hand. The reader can miscount.</p>
  </div>;
}
