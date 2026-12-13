import type { Project } from "./types";

/**
 * Whether a project may hold people, and how many per shot.
 *
 * ## Why this exists
 *
 * A project created as "Silent visual" accepted a character cast and produced
 * FIVE accepted `ltx25-ingredients` takes on a lane nobody chose. Verified in the
 * tree on 2026-08-19: `data/db.json` held one project, `kind: "visual"`, carrying
 * cast `c7f85943`, and `telemetry_render_attempts` held the five runs.
 *
 * Nothing objected, at five separate doors:
 *
 *  1. `cast-strip.tsx` rendered the ＋Cast control unconditionally.
 *  2. `validateShotPatch` takes only the patch and structurally CANNOT see the
 *     project, so it could never have been the home for this check. That is why
 *     the obvious place to look had nothing in it.
 *  3. `updateShot` AUTO-FLIPS `includeCharacter` to true when `castMemberIds` is
 *     patched non-empty — the one per-shot "is anyone in this" flag follows the
 *     cast instead of governing it.
 *  4. `resolveLtxPackageId` then routed the shot to the reference-sheet lane,
 *     because `shotHasCast` was true. HISTORICAL as of 2026-08-25: the clip
 *     default is `ltx25-i2v-two-stage` for every unpinned shot and the resolver
 *     no longer takes a cast argument at all. The incident stands as written;
 *     this step of it no longer reproduces.
 *  5. The plain keyframe policy relaxes its `cast` blocker, because the clip is
 *     now sheet-conditioned.
 *
 * Each step is individually correct. The failure is that no step asked whether
 * this project was supposed to have people in it, because nothing recorded that
 * as a fact anything reads.
 *
 * ## Asked, with a legacy derivation behind it
 *
 * This began as a pure derivation from `project.kind` — "visual" meant no
 * people — which was true of the old three-step wizard, where that option was
 * literally labelled "Silent visual".
 *
 * It was wrong for the door that survives. The Studio stores `kind: "visual"`
 * for BOTH "Film" and "Visual piece" (lib/studio/kernel/piece.ts), so deriving
 * would have given every FILM a no-people contract — the most people-centric
 * option on the screen refusing all cast. `kind` answers a different question
 * and cannot carry this one.
 *
 * So `Project.castPolicy` is ASKED at creation, and the `kind` derivation
 * survives only for projects made before the question existed.
 *
 * Either way the resolution is generous to existing data: a project that ALREADY
 * holds cast resolves to "single" whatever was asked or derived. Deriving "none"
 * over people the app itself created would make finished, receipted work
 * retroactively illegal, and evidence that already exists is not invalidated by
 * a rule invented afterwards.
 *
 * ## What this is NOT
 *
 * Not a render-time guard. The negatives on both clip templates are inert at
 * `CFGGuider {cfg: 1}` — the classifier-free-guidance delta is zero, so a
 * negative prompt is not merely weak, it is not evaluated. Declaring "no people"
 * to the model achieves nothing. The guard is the store writer, and the backstop
 * is a keyframe blocker; both run before a GPU does.
 */
/**
 * `"ensemble"` arrived with #69, and it is what makes that lane REACHABLE.
 *
 * The conditioned Qwen Recipe declared one character, so this capped a Shot at
 * one and the cap was correct. #69 built the two-character Recipe -- a second
 * hash-pinned package binding a second Source Artifact -- and without a policy
 * that permits two, the store writer still refused, leaving a fully built lane
 * behind a guard. That is the failure this repo has already paid for twice:
 * "live-looking code has sat behind a hard 409".
 *
 * Two, not many. Two is what the graph binds, so the limit states the same fact
 * the package does rather than a looser one that would be refused later and
 * further away.
 */
export type CastPolicy = "none" | "single" | "ensemble";

/** How many cast members one shot may carry under each policy. */
export const CAST_POLICY_LIMIT: Readonly<Record<CastPolicy, number>> = Object.freeze({
  none: 0,
  single: 1,
  ensemble: 2,
});

export class CastPolicyError extends Error {
  readonly code = "cast-policy" as const;

  constructor(message: string) {
    super(message);
    this.name = "CastPolicyError";
  }
}

/** True when this project already has a person recorded anywhere. */
/* Cast has one owner (#58): a piece holds people iff a Shot casts someone. */
function holdsCast(project: Pick<Project, "shots">): boolean {
  return (project.shots ?? []).some((shot) => (shot.castMemberIds?.length ?? 0) > 0);
}

/**
 * The policy a project is under.
 *
 * Order: existing cast, then the asked answer, then the legacy `kind`
 * derivation. Nothing resolves DOWNWARD to "none".
 */
export function projectCastPolicy(
  project: Pick<Project, "kind" | "castPolicy" | "shots">,
): CastPolicy {
  /*
   * The asked answer FIRST when it is "ensemble", because existing cast must not
   * downgrade a two-character project to one. `holdsCast` is a floor -- it stops
   * a project resolving to "none" over people the app itself created -- and a
   * floor has to stay below the answer, not overwrite it.
   */
  if (project.castPolicy === "ensemble") return "ensemble";
  // Existing cast always wins over a MISSING or narrower answer. Nothing
  // resolves DOWNWARD to "none" over people the app itself created.
  if (holdsCast(project)) return "single";
  // The asked answer, when there is one.
  if (project.castPolicy) return project.castPolicy;
  /*
   * LEGACY ONLY. Projects created before the question existed derive from
   * `kind`, where "visual" meant the old wizard's "Silent visual".
   *
   * This is not a good axis and is not used for new projects: the Studio door
   * stores `kind: "visual"` for BOTH "Film" and "Visual piece", so deriving
   * would give every film a no-people contract. That is exactly why
   * `Project.castPolicy` is asked.
   */
  return project.kind === "visual" ? "none" : "single";
}

/**
 * Throw unless this project may hold the requested cast.
 *
 * Pure and client-safe: no store read, no fetch. The same function decides
 * whether the UI offers the control and whether the writer accepts it, so the
 * two can never disagree — which is the defect class that produced this file.
 *
 * The message names the conflict and a way out, in the shape
 * `assertLtxReferenceStartFrameShape` established: state what is true, state
 * what was asked, and give the producer something to do.
 */
export function assertProjectAllowsCast(
  project: Pick<Project, "kind" | "castPolicy" | "name" | "shots">,
  requested: readonly string[],
): void {
  const count = requested.length;
  if (count === 0) return;
  const policy = projectCastPolicy(project);
  const limit = CAST_POLICY_LIMIT[policy];
  if (count <= limit) return;

  /*
   * The message below used to explain the sheet planner's `.find()` to the
   * producer. That is the reason this refuses rather than silently trimming, and
   * it belongs here rather than on their screen: a second person would be
   * dropped without a word and the take would render the first one. What a
   * producer needs is the way forward, which is the sentence they get.
   */

  if (policy === "none") {
    throw new CastPolicyError(
      `"${project.name}" is a silent visual piece and holds no people, so a character cannot be cast into it. `
      + "Casting one would also change how the shot gets its keyframe: the plain Recipe declares no character "
      + "and refuses cast, so the shot would move to the conditioned Qwen lane. Describe the figure in the "
      + "shot's own words instead, or start a character piece.",
    );
  }
  throw new CastPolicyError(
    `A shot in "${project.name}" may carry ${limit === 1 ? "one cast member" : `${limit} cast members`}; `
    + `${count} were requested. `
    + (limit === 1
      ? "Turn on an ensemble cast for this piece to put two people in one shot. "
        + "Split them across two shots, or cut one."
      : "Split them across two shots, or cut one. "
        + "Two is what the conditioned keyframe Recipe binds."),
  );
}
