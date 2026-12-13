"use client";

import { useEffect, useRef, useState } from "react";
import { DirectorReorderProposalCard } from "@/components/director/reorder-proposal-card";
import { Badge, Button, overlaySurface, PANEL_2, SectionLabel, WELL } from "@/components/ui/primitives";
import { decideDirectorReorderProposal, getDirectorReorderProposals, proposeShotOrder, viewUrl } from "@/lib/api-client";
import type { DirectorReorderProposalView, ShotOrderOp } from "@/lib/director/reorder-proposal";
import { filmShotsFollowPlan } from "@/lib/projects/film-shot-order";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * THE SHOT ORDER, CHANGED ONLY BY A REVIEWED PROPOSAL (spec §2.4, P3). Every gesture on the film's built Shots (a drag on
 * the timeline, a press of a Shot's tools, Put back from the bin, a Film's Shots following its plan) asks the server for
 * a Shot order proposal; nothing changes until the artist accepts it in the card it shows. A refusal arrives as the
 * proposal's own reason, in the artist's words, and nothing is written.
 *
 * `loadPending` reads the project's proposals once and shows the newest one still waiting for a decision, so a proposal
 * the refresh offered (or one made in another tab) is found where the film is.
 */
export function useShotOrderProposal({ projectId, onProjectChanged, loadPending = false }: {
  projectId: string;
  onProjectChanged: (project: Project) => void;
  loadPending?: boolean;
}) {
  const [view, setView] = useState<DirectorReorderProposalView | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!loadPending) return;
    let live = true;
    void getDirectorReorderProposals(projectId)
      .then((rows) => {
        const waiting = rows.filter((row) => row.proposal.version === 2 && row.proposal.decision === null).at(-1) ?? null;
        if (live && waiting) setView((current) => current ?? waiting);
      })
      .catch(() => { /* a waiting proposal is advisory here; the Director's panel lists every one */ });
    return () => { live = false; };
  }, [projectId, loadPending]);

  /** Ask for a proposal: the card shows it, or the note says why the server refused it. Never writes the film. */
  async function propose(ops: readonly ShotOrderOp[], origin: "artist" | "plan" = "artist"): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setAsking(true); setNote(null);
    try { setView(await proposeShotOrder(projectId, ops, origin)); return true; }
    catch (error) { setNote(error instanceof Error ? error.message : "The proposal could not be made."); return false; }
    finally { inFlight.current = false; setAsking(false); }
  }
  /** The artist's decision on the card: the one press that writes. */
  async function decide(proposalId: string, decision: "accept" | "refuse") {
    const result = await decideDirectorReorderProposal(proposalId, decision);
    setView({ proposal: result.proposal, historySyncPending: result.historySyncPending });
    onProjectChanged(result.project);
  }
  return { view, asking, note, propose, decide, close: () => { setView(null); setNote(null); } };
}
export type ShotOrderController = ReturnType<typeof useShotOrderProposal>;

/** The proposal the artist is reviewing (or just decided), and a refusal's reason. */
export function ShotOrderProposalPanel({ order }: { order: ShotOrderController }) {
  if (!order.view && !order.note) return null;
  return <div data-shot-order="" className="space-y-2">
    {order.note && <p role="alert" className="text-xs text-danger">{order.note}</p>}
    {order.view && <DirectorReorderProposalCard view={order.view} onDecision={order.decide} />}
    {order.view?.proposal.decision && <Button size="xs" variant="ghost" onClick={order.close}>Close</Button>}
  </div>;
}

const placeOf = (shots: readonly Shot[], id: string) => [...shots].sort((a, b) => a.index - b.index).findIndex((shot) => shot.id === id);

/**
 * THE CHOSEN SHOT'S ORDER TOOLS (spec §2.1, §2.4): each press makes a proposal for review, never a change. Split takes
 * the playhead's place in the shot when it is inside it, else the middle. Not on a Film, whose Shots follow its plan:
 * the Board's plan tools change the plan, and its Shots follow with one proposal.
 */
export function ShotOrderTools({ project, shotId, splitAt = null, order }: {
  project: Project;
  shotId: string;
  /** Seconds into the shot where Split cuts; null for the middle. */
  splitAt?: number | null;
  order: ShotOrderController;
}) {
  const shots = [...project.shots].sort((a, b) => a.index - b.index), at = placeOf(shots, shotId), shot = shots[at];
  if (!shot) return null;
  const busy = order.asking, last = at === shots.length - 1;
  const cut = splitAt !== null && splitAt >= 1 && shot.durationSeconds - splitAt >= 1 ? Math.round(splitAt * 100) / 100 : Math.round((shot.durationSeconds / 2) * 100) / 100;
  return <div role="group" aria-label={`Shot order: ${shot.label}`} className={cn(WELL, "zb-bin-tools flex flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-1.5 text-xs")}>
    <span className="mr-1 text-3xs font-semibold uppercase tracking-wider text-muted">Shot order</span>
    <Button size="xs" variant="ghost" disabled={busy || at === 0} title="Propose it one place earlier" onClick={() => void order.propose([{ op: "move", shot: shotId, index: at - 1 }])}>← Earlier</Button>
    <Button size="xs" variant="ghost" disabled={busy || last} title="Propose it one place later" onClick={() => void order.propose([{ op: "move", shot: shotId, index: at + 1 }])}>Later →</Button>
    <Button size="xs" variant="ghost" disabled={busy} title="A new shot right after it, with its words; no still, no clip" onClick={() => void order.propose([{ op: "duplicate", shot: shotId }])}>Copy</Button>
    <Button size="xs" variant="ghost" disabled={busy || shot.durationSeconds < 2} title={`It keeps its first ${cut} s and its takes; a new shot after it holds the rest`} onClick={() => void order.propose([{ op: "split", shot: shotId, seconds: cut }])}>Split at {cut} s</Button>
    <Button size="xs" variant="ghost" disabled={busy || last} title="It takes in the next shot's time; the next leaves the film for the bin" onClick={() => void order.propose([{ op: "merge-next", shot: shotId }])}>Merge with next</Button>
    <Button size="xs" variant="ghost" disabled={busy} title="A new, empty shot right after it" onClick={() => void order.propose([{ op: "insert", index: at + 1, label: "New shot" }])}>New shot after</Button>
    <Button size="xs" variant="ghost" disabled={busy} title="Into the Out of the film bin, with every still, clip and take; Put back returns it" onClick={() => void order.propose([{ op: "remove", shot: shotId }])}>Out of the film</Button>
  </div>;
}

/**
 * THE "OUT OF THE FILM" BIN (spec §2.4): every Shot taken out of the film, whole, with what it carries and when it left.
 * Put back proposes it at the place it left (or the end), for review like any other change.
 */
export function OutOfFilmBin({ project, order }: { project: Project; order: ShotOrderController }) {
  const rows = project.outOfFilm ?? [];
  if (!rows.length) return null;
  return <section aria-label="Out of the film" data-out-of-film={rows.length} className={cn(PANEL_2, "zb-bin space-y-2 p-3 text-xs")}>
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <SectionLabel as="h3">Out of the film</SectionLabel>
      <span className="text-muted">{`${rows.length} shot${rows.length === 1 ? "" : "s"}, kept whole: every still, clip, take and Run. Nothing here plays, renders or exports.`}</span>
    </div>
    <ul className="flex flex-wrap gap-2">
      {rows.map((row) => {
        const takes = (row.shot.takes?.length ?? 0) + (row.shot.originalClip ? 1 : 0);
        const carries = [row.shot.keyframe ? "still" : null, row.shot.clip ? "clip" : null, takes ? `${takes} take${takes === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ") || "nothing made yet";
        return <li key={row.shot.id} data-bin-shot={row.shot.id} className={cn(WELL, "zb-bin-card flex w-60 items-start gap-2 p-2")}>
          <span className="zb-bin-thumb block h-12 w-20 shrink-0 overflow-hidden rounded-sm bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {row.shot.keyframe ? <img src={viewUrl(row.shot.keyframe, { width: 320 })} alt="" className="h-full w-full object-cover" /> : null}
          </span>
          <span className="min-w-0 flex-1 space-y-1">
            <span className="block truncate font-medium text-fg" title={row.shot.label}>{row.shot.label}</span>
            <span className="block text-2xs text-muted">{`was ${String(row.place).padStart(2, "0")} · ${carries}`}</span>
            <Button size="xs" variant="subtle" disabled={order.asking}
              onClick={() => void order.propose([{ op: "restore", shot: row.shot.id, index: Math.min(Math.max(0, row.place - 1), project.shots.length) }])}>Put back</Button>
          </span>
        </li>;
      })}
    </ul>
  </section>;
}

/**
 * A FILM'S BUILT SHOTS FOLLOW ITS PLAN (P3): after a plan change the Shots keep their places until the artist accepts
 * one proposal that gives each its plan place and address, and takes out of the film (into the bin, media kept) the
 * Shots whose plan shot left the plan. Shown only while something stands between the Shots and the plan.
 * `floating`: the Editor lays it over the timeline, so it wears the opaque overlay surface; the Board's in-page panel
 * ground is translucent and let the clip names behind it print through its words (owner, 2026-12-09).
 */
export function FilmFollowPlanOffer({ project, order, floating = false }: { project: Project; order: ShotOrderController; floating?: boolean }) {
  const board = project.storyboardBoard;
  const follow = board ? filmShotsFollowPlan(board.panels, project.shots) : null;
  if (!follow?.needed || order.view?.proposal.decision === null) return null;
  const moves = follow.drift && !follow.drift.inOrder ? follow.drift.moves.length : 0;
  const parts = [moves ? `${moves} play${moves === 1 ? "s" : ""} out of the plan's order` : null, follow.leaving.length ? `${follow.leaving.length} ${follow.leaving.length === 1 ? "is" : "are"} no longer in the plan` : null,
    follow.stale.length ? `${follow.stale.length} carr${follow.stale.length === 1 ? "ies" : "y"} an older plan address` : null].filter(Boolean);
  return <div data-film-follow-plan="" className={cn(floating ? overlaySurface("warm") : cn(PANEL_2, "zb-bin-follow"), "flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-xs")}>
    <Badge tone="warm">Built Shots</Badge>
    <span className="text-fg">{`Of your built Shots, ${parts.join(", ")}. Nothing moves until you accept.`}</span>
    <Button size="xs" variant="primary" className="sm:ml-auto" disabled={order.asking} onClick={() => void order.propose([{ op: "follow-plan" }], "plan")}>Review the Shots following the plan <span aria-hidden>▸</span></Button>
  </div>;
}
