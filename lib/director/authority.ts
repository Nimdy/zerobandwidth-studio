import type { DirectorPlan } from "@/lib/projects/director-intent";
import type { Shot } from "@/lib/projects/types";

/**
 * TWO THINGS IN THIS REPO ARE CALLED "THE DIRECTOR". THIS IS THE ADVISOR.
 *
 * The ADVISOR is this file, `service.ts`, `capabilities.ts` and /api/director:
 * a read-only flight check that reviews and narrates, creates nothing, and whose
 * single mutation is a shot reorder the producer accepts.
 *
 * The PLANNER is `program.ts`, `director-sidebar.tsx` and
 * `use-planning-actions.ts`: the walk a producer follows, whose actions DO write
 * directions, casting cards, boards and shots -- because a producer pressed them.
 * Nothing below governs the planner, and the planner's ability to create a
 * character is not evidence that this fence has moved.
 *
 * What the Director is allowed to do. One interface, consumed by every route and
 * every panel — authority is never inferred from a hidden button or a stale
 * SQLite flag.
 *
 * Free-form Director chat observes, measures, narrates and recommends. It does
 * not mutate a project or queue a render. A producer can explicitly confirm a
 * server-issued reorder proposal through the separate confirmation route.
 *
 * That fence used to be temporary ("while the guarded render controls are
 * rebuilt"). The controls are rebuilt; the fence stays, for a better reason. A
 * render on this rig costs ~25-29 GiB of a 32GB card and several minutes of
 * exclusive GPU, and the receipt it produces is the producer's record of intent.
 * An agent that queues work on its own inserts an author nobody chose into that
 * record. So the Director proposes and the producer commits — and when it does,
 * it goes through the SAME guarded controls the producer uses, with the same
 * VRAM guardian and the same lock. There is no Director-only render path.
 */
/**
 * WHAT THE DIRECTOR IS ALLOWED TO DO -- AS A DESCRIPTION, NOT A SWITCH.
 *
 * Read this before changing a value here, because changing one does nothing.
 *
 * Every consumer serialises this object into a response body or a chat line.
 * Not one field is ever read as a CONDITIONAL anywhere in the tree -- verified
 * by grep and pinned by a test below this file's own consumers. What actually
 * refuses generic mutations is the route's closed command parser. Execute
 * accepts only an explicit accept/refuse decision on a canonical server-issued
 * reorder proposal; legacy finding execution still returns 409. Autonomy has
 * no successful write branch. Reorder proposals use the existing guarded
 * reorder owner and an atomic decision journal, not one of these booleans.
 *
 * THAT IS THE SAFER ARRANGEMENT AND IT IS DELIBERATE. If these booleans gated
 * the routes, enabling Director mutations would be a one-character edit -- and
 * the reason it is fenced is an authorship argument, not a missing feature: a
 * render inserts an author nobody chose into the producer's receipt. Turning it
 * on should cost the work it implies (an allow-list per store writer, three
 * re-targeted destinations, four tests rewritten), not a flag flip.
 *
 * THE TRAP THIS COMMENT EXISTS FOR: setting `canMutateProjects: true` makes the
 * API report broad Director authority without adding a guarded command. It
 * reads as done and is not. New actions require complete explicit confirmation
 * contracts at their routes, including replay and source-staleness behavior.
 */
export const DIRECTOR_AUTHORITY = {
  mode: "advisor",
  canReview: true,
  canChat: true,
  canRecommend: true,
  canMutateProjects: false,
  canQueueRenders: false,
  canAutoFix: false,
  canAutoTrain: false,
} as const;

export const DIRECTOR_ADVISOR_ONLY_MESSAGE =
  "Director recommends; you commit. It never changes a setting or queues a render on its own.";

/**
 * Rows without this marker belong to the pre-recovery evidence regime. They
 * remain in SQLite for audit/recovery, but must not be presented as current
 * observations or recommendations in the Glass Box.
 */
export const DIRECTOR_EVIDENCE_EPOCH = "advisor-evidence-v1:2026-07-13";
export const DIRECTOR_EVIDENCE_MARKER = `director evidence epoch: ${DIRECTOR_EVIDENCE_EPOCH}`;

/** Proposal-tense summary that never repeats the legacy interpreter's
 * execution-tense reason ("re-rendering", "switched", and similar). */
export function directorRecommendationSummary(plan: DirectorPlan): string {
  switch (plan.action) {
    case "redo_all":
      return "Would create a fresh keyframe and clip with a new seed.";
    case "rerender_clip":
      return "Would create a new clip take while keeping the current keyframe.";
    case "rerender_keyframe":
      return "Would create a fresh keyframe with a new seed.";
    case "edit_prompt":
      return plan.promptNote
        ? `Would add this note to the declared prompt: “${plan.promptNote}”.`
        : "Would edit the declared prompt.";
    case "set_method":
      return `Would set the shot method to ${plan.method ?? "the proposed method"}.`;
    case "reply":
      return plan.reason;
  }
}

export function directorMutationDenied(action: string): {
  ok: false;
  code: "director-advisor-only";
  detail: string;
} {
  const label = action.trim() || "Director action";
  return {
    ok: false,
    code: "director-advisor-only",
    detail: `${DIRECTOR_ADVISOR_ONLY_MESSAGE} ${label[0].toUpperCase()}${label.slice(1)} was not applied.`,
  };
}

function replyPlan(reason: string): DirectorPlan {
  return {
    action: "reply",
    reason,
    newSeed: false,
    promptNote: null,
    method: null,
    stage: null,
    chainClip: false,
    needsShot: false,
  };
}

/**
 * Convert an executable-looking intent into a persisted recommendation while
 * returning a reply-only plan to every client. This prevents a legacy client
 * from interpreting the recommendation and queueing work on its own.
 */
export function advisorOnlyPlan(
  plan: DirectorPlan,
  targetCount: number,
): {
  recommendation: boolean;
  message: string;
  clientPlan: DirectorPlan;
} {
  if (plan.action === "reply") {
    return { recommendation: false, message: plan.reason, clientPlan: replyPlan(plan.reason) };
  }

  if (plan.needsShot) {
    const message = `${plan.reason}\n\n${DIRECTOR_ADVISOR_ONLY_MESSAGE} No action was applied.`;
    return { recommendation: false, message, clientPlan: replyPlan(message) };
  }

  const scope = targetCount === 1 ? "this shot" : `${targetCount} shots`;
  const message = `Recommendation only for ${scope}: ${directorRecommendationSummary(plan)}\n\n${DIRECTOR_ADVISOR_ONLY_MESSAGE} Nothing was changed or queued.`;
  return {
    recommendation: true,
    message,
    clientPlan: replyPlan(message),
  };
}

/** Build a disposable proposal for validation; this value must never be stored. */
export function proposedShotForDirectorPlan(shot: Shot, plan: DirectorPlan): Shot {
  return {
    ...shot,
    ...(plan.method ? { method: plan.method } : {}),
    ...(plan.action === "edit_prompt" && plan.promptNote
      ? { prompt: `${shot.prompt.trim()} ${plan.promptNote}`.trim() }
      : {}),
  };
}
