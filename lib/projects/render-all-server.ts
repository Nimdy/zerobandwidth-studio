/**
 * GENERATE ALL STILLS and ANIMATE ALL: two durable verbs (#111).
 *
 * The owner: "if they wanted to click generate all it would generate all
 * the keyframes based on the sketches and then if the user wanted to
 * generate all animates it would go and generate all animations based on
 * the configuration." Until now the tab's render queue admitted one shot,
 * waited for it, admitted the next -- and closing the tab stopped it.
 *
 * WHAT THIS IS: one request that admits every target shot through EXACTLY
 * the admission its own button uses -- the plain or conditioned keyframe
 * Workflow Package, or the clip stage -- one after another, and returns
 * what was admitted and what was refused, in the policy's own words. From
 * there the job ledger owns the work: the durable workers claim one job at
 * a time, the guardian gates each model load, and the tab can close.
 *
 * WHAT THIS IS NOT: a render path. No prompt is composed here, no package
 * compiled, no lock taken. Every admission function called here is the one
 * behind a per-shot route, so a refusal here is the refusal the artist
 * would have met pressing that shot's own button.
 *
 * ORDER is the ledger's: jobs are claimed in the order they were admitted,
 * so pressing the stills verb before the motion verb pays the model swap
 * once. The dependencies are injected and required: this module is the
 * policy, the route is the wiring, and a test holds the policy with fakes.
 *
 * A SET PIECE'S LANDING IS BOUND HERE, JUST BEFORE ITS STILL (review of
 * 82b624d5). A Director landing's still is an EDIT of its opening's still
 * (MEASURED_REFERENCE §8bw), so its direction can only be bound once that
 * still exists; the render batch binds it just before drawing it, and until
 * now nothing on the Still step did, so its Generate refused every landing
 * with "accept the still direction" and a stale one on every press. The
 * stills verb now runs the same bind (`bindLanding`, the Director's
 * `bindDirectorStills` over that one shot) and draws the landing when it
 * binds, or refuses in the binder's own words -- naming the opening still to
 * draw first -- when it cannot yet.
 */
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { shotPlannedLanding } from "@/lib/projects/render-batch-plan";
import { renderQueueClipLane, shotKeyframeLane, shotHasClipInput } from "@/lib/projects/render-queue-order";
import { ltxPackageUsesReferenceOnly, ltxPackageRetirementReason, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { shotStartsFrom } from "@/lib/continuity/plan";

export type RenderAllPhase = "keyframes" | "clips";

export interface RenderAllAdmitted {
  readonly shotId: string;
  readonly label: string;
  readonly runId: string | null;
}

export interface RenderAllRefused {
  readonly shotId: string;
  readonly label: string;
  readonly reason: string;
  /** The shot whose clip this one starts from, when that clip is all it waits for: the client renders it once that clip lands. */
  readonly waitsFor?: string;
}

export type RenderAllOutcome =
  | { readonly outcome: "no-project" }
  | {
    readonly outcome: "enqueued";
    readonly phase: RenderAllPhase;
    readonly admitted: readonly RenderAllAdmitted[];
    readonly refused: readonly RenderAllRefused[];
  };

/** One landing's bind, in the Director binder's words (`DirectorStillBindOutcome`). */
export interface RenderAllLandingBind {
  readonly outcome: "bound" | "already-bound" | "skipped" | "refused";
  readonly reason?: string;
  /** The opening whose still must be drawn first. */
  readonly awaitingShotId?: string;
}

export interface RenderAllDependencies {
  readonly getProject: (projectId: string) => Promise<Project | null>;
  /** `expectedDirectionRevision`, when given, is the accepted direction the artist was shown; admission refuses any other. */
  readonly admitArtistKeyframe: (projectId: string, shotId: string, expectedDirectionRevision?: string) => Promise<{ readonly runId: string | null }>;
  /** Bind a planned landing's still direction from its opening's still as it stands now (`bindDirectorStills` over that shot). */
  readonly bindLanding: (projectId: string, shotId: string) => Promise<RenderAllLandingBind>;
  readonly enqueueClip: (input: {
    readonly projectId: string;
    readonly shotId: string;
    readonly lane: "ltx-template-reference" | undefined;
  }) => Promise<{ readonly jobId?: string | null; readonly runId?: string | null } | unknown>;
}

function shotName(shot: Shot, shots: readonly Shot[]): string {
  return shot.label || `Shot ${shotNumber(shot, shots)}`;
}

function reasonOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "was not admitted";
}

/**
 * WHICH SHOTS. Without `shotIds`, the stills verb takes every shot with no
 * still and the motion verb every shot with a still and no clip -- the same
 * two sets the tab's queue drew. With `shotIds`, exactly those shots, so a
 * per-shot Regenerate and Re-animate are the same verb over one shot: a
 * still is admitted again on the shot's current seed, and a clip on its
 * current still.
 */
export function renderAllTargets(
  project: Project,
  phase: RenderAllPhase,
  shotIds?: readonly string[],
): readonly Shot[] {
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  if (shotIds) {
    const wanted = new Set(shotIds);
    return ordered.filter((shot) => wanted.has(shot.id));
  }
  return phase === "keyframes"
    /* A shot that starts where the one before ends draws no still: it opens on that shot's last frame. */
    ? ordered.filter((shot) => !shot.keyframe && !ltxPackageUsesReferenceOnly(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId })) && !shotStartsFrom(project, shot))
    /* One still waiting on the clip before it is named in the refusals rather than silently left out. */
    : ordered.filter((shot) => !shot.clip && (shotHasClipInput(project, shot) || shotStartsFrom(project, shot) !== null));
}

export async function enqueueProjectRenders(
  input: {
    readonly projectId: string; readonly phase: RenderAllPhase; readonly shotIds?: readonly string[];
    /*
     * A REVIEWED BATCH (Completion Matrix P0 #5, 2026-11-27): stills only, and for every target shot the revision of the
     * accepted direction its row showed. Each shot is drawn from exactly that direction or refused with the admission's
     * reason, and the others still draw. No landing is bound here: a direction bound at queue time is one nobody was
     * shown, so a shot with no accepted direction is refused instead.
     */
    readonly expectedDirectionRevisions?: Readonly<Record<string, string>>;
  },
  deps: RenderAllDependencies,
): Promise<RenderAllOutcome> {
  const project = await deps.getProject(input.projectId);
  if (!project) return { outcome: "no-project" };
  const admitted: RenderAllAdmitted[] = [];
  const refused: RenderAllRefused[] = [];

  /* SERIAL: every admission writes the store, and two at once would race the one file. */
  for (const shot of renderAllTargets(project, input.phase, input.shotIds)) {
    const label = shotName(shot, project.shots);
    try {
      const retirementReason = input.phase === "clips"
        ? ltxPackageRetirementReason(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }))
        : null;
      if (retirementReason) {
        refused.push({ shotId: shot.id, label, reason: retirementReason });
        continue;
      }
      const startsFrom = shotStartsFrom(project, shot);
      if (input.phase === "keyframes" && startsFrom) {
        refused.push({ shotId: shot.id, label, reason: `It starts where Shot ${shotNumber(startsFrom, project.shots)} ends, so it has no still of its own: its clip opens on that shot's last frame.` });
        continue;
      }
      if (input.phase === "keyframes" && input.expectedDirectionRevisions) {
        const expected = input.expectedDirectionRevisions[shot.id];
        if (!expected) {
          refused.push({ shotId: shot.id, label, reason: "No reviewed direction was named for this shot, so nothing was drawn. Read it and press again." });
        } else if (shotKeyframeLane(project, shot) !== "keyframe-artist") {
          refused.push({ shotId: shot.id, label, reason: "This shot has no accepted direction to draw from. Read and accept its words first." });
        } else {
          const run = await deps.admitArtistKeyframe(project.id, shot.id, expected);
          admitted.push({ shotId: shot.id, label, runId: run.runId ?? null });
        }
      } else if (input.phase === "keyframes") {
        /* A planned landing: bound from its opening's still now, never drawn from its own words. */
        let current = { project, shot };
        if (shotPlannedLanding(project, shot)) {
          const bind = await deps.bindLanding(project.id, shot.id);
          if (bind.outcome === "refused") {
            const said = bind.reason ?? "This landing's still direction could not be bound from its opening.";
            /* The binder's own sentence, and what this verb does about it: generating this still again binds it. */
            refused.push({ shotId: shot.id, label, reason: bind.awaitingShotId ? `${said} Generating this still again then binds and draws it.` : said });
            continue;
          }
          const fresh = await deps.getProject(project.id);
          const now = fresh?.shots.find((candidate) => candidate.id === shot.id);
          if (fresh && now) current = { project: fresh, shot: now };
        }
        const lane = shotKeyframeLane(current.project, current.shot);
        if (lane === "keyframe-artist") {
          const run = await deps.admitArtistKeyframe(project.id, shot.id);
          admitted.push({ shotId: shot.id, label, runId: run.runId ?? null });
        } else {
          refused.push({ shotId: shot.id, label, reason: "Review and accept this Shot's still direction before rendering." });
        }
      } else if (!shotHasClipInput(project, shot) && startsFrom) {
        refused.push({ shotId: shot.id, label, reason: `It starts where Shot ${shotNumber(startsFrom, project.shots)} ends, so it renders once that clip is done.`, waitsFor: startsFrom.id });
      } else if (!shotHasClipInput(project, shot)) {
        refused.push({ shotId: shot.id, label, reason: ltxPackageUsesReferenceOnly(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId })) ? "needs its reference sheet first" : "needs its still first" });
      } else {
        const result = await deps.enqueueClip({ projectId: project.id, shotId: shot.id, lane: renderQueueClipLane(shot) });
        const id = result && typeof result === "object"
          ? ((result as { jobId?: string | null; runId?: string | null }).jobId
            ?? (result as { jobId?: string | null; runId?: string | null }).runId
            ?? null)
          : null;
        admitted.push({ shotId: shot.id, label, runId: id });
      }
    } catch (error) {
      /* ONE REFUSAL DOES NOT STOP THE REST; the artist reads them all at once. */
      refused.push({ shotId: shot.id, label, reason: reasonOf(error) });
    }
  }
  return { outcome: "enqueued", phase: input.phase, admitted, refused };
}
