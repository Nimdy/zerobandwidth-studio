import { projectCastPolicy } from "./cast-policy";
import {
  ltxPackageUsesReferenceSheet,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { shotCastCharacterIds } from "@/lib/projects/prompt";
import type { Project, Shot } from "@/lib/projects/types";

export type ProjectKeyframePlainBlockerCode =
  | "keyframe-engine"
  | "cast"
  // The project declares it holds no people and this Shot carries some. Added
  // 2026-08-19 as the BACKSTOP for `assertProjectAllowsCast`: the writers refuse
  // new cast, and this refuses cast that is already stored — a project that
  // acquired people before the policy existed fails closed at admission rather
  // than rendering. Unlike `cast`, no clip pin relaxes it: a sheet cannot carry a
  // person into a piece that declares it has none.
  | "cast-policy"
  | "character-look"
  | "pose"
  | "prompt-enhancement"
  | "camera-move"
  // REMOVED 2026-08-19 with #57: "shot-assets", "project-items",
  // "legacy-design-assets" and "location". They are not relaxed, they are
  // STRUCTURALLY UNFIREABLE — the fields they read (shot.designAssetIds,
  // project.itemIds, project.designAssets, the location id) no longer exist on
  // the write path, are refused by the PATCH allowlists in contracts.ts, and
  // have no producer surface that could set them. A place and a prop are prompt
  // WORDS now, and words need no refusal because the Recipe already binds the
  // prompt. Cast and character-authority stay: a character is a hash-bound
  // Source Artifact a render conditions on, not a description.
  | "reference-image";


/**
 * Does this Shot's CLIP lane carry identity on a composite reference sheet?
 *
 * Measured 2026-08-17 on a 2.5 base: a reference SHEET holds the person at
 * identity_anchor 0.6993 (median of five runs; 0.801 was the top of that range
 * and is RETRACTED as non-replayable — docs/LTX_2_5_REFERENCE.md:541), against
 * 0.582 for the i2v start-frame lane, over a 0.343 stranger floor. That inverts
 * what the keyframe has to be. On the
 * sovereign start-frame lane the keyframe IS the identity — a face that is
 * small or absent there invents a stranger — so a Recipe that cannot bind a
 * character must refuse a cast Shot. On a sheet lane the sheet holds the
 * person and the keyframe supplies location and composition, which the raw
 * prompt already states. `buildSheetPlan` puts BOTH the cast character's
 * panels and the location's establishing panel on that sheet
 * (`render-stage-server.ts`), so cast and location reach the clip either way.
 *
 * Reads only the two arguments the policy already receives, so this stays
 * client-safe and does no IO. `resolveLtxPackageId` answers the sovereign
 * default for an unrecognised stored pin, so the gate fails CLOSED — a garbage
 * string keeps today's refusal rather than granting a keyframe.
 *
 * The pin is deliberately NOT written into the keyframe source snapshot, and
 * re-pinning mid-Run is still handled: flipping a cast Shot back to the
 * sovereign lane makes it ineligible, `currentProjectKeyframeSourceSha256`
 * swallows the throw and answers null, and the claim/adopt CAS reports
 * `diverged` — the correct outcome. A Shot with no cast and no location is
 * unaffected by its clip pin either way, so its keyframe correctly does not
 * diverge, and no stored snapshot gains a key.
 */
export function projectKeyframeSheetConditionedClip(
  project: Project,
  shot: Shot,
): boolean {
  return ltxPackageUsesReferenceSheet(
    resolveLtxPackageId({
      shotPackageId: shot.ltxPackageId,
      projectPackageId: project.ltxPackageId,
    }),
  );
}

export interface ProjectKeyframeConditioningFacts {
  /** The real cast ids this Shot renders, in resolution order. Never invented. */
  readonly castCharacterIds: readonly string[];
  readonly characterAuthority: {
    /** The control exists — what a Recipe that cannot bind it must not ignore. */
    readonly present: boolean;
    /** The library id, or null for a legacy free-text authority with no id. */
    readonly characterId: string | null;
  };
}

/**
 * The cast / authority / location a Shot really carries.
 *
 * One source of truth for the gate below and for the source snapshot that
 * receipts it, so the policy and the receipt can never disagree about who was
 * in the Shot. `present` and the id are separate on purpose: a legacy
 * free-text `project.location` or `project.character` EXISTS without naming a
 * library entry, and an id-less fact cannot be recorded truthfully or composed
 * onto a sheet, so those stay refused.
 */
export function projectKeyframeConditioningFacts(
  project: Project,
  shot: Shot,
): ProjectKeyframeConditioningFacts {
  void project;
  /*
   * `characterAuthority` is PERMANENTLY ABSENT since 2026-09-01 (#58). It named
   * the project- or scene-level character a Shot was "under", and both levels
   * were deleted with the one-owner change: a Shot's cast is its own list and
   * nothing else. The object is kept because `effectiveCharacterAuthority` is
   * one of the fourteen hashed eligibility keys and the key set cannot move;
   * it now records null on every Run, which is the truth. The blocker that read
   * it is gone -- `cast` already refuses a cast Shot on a start-frame lane.
   */
  return Object.freeze({
    castCharacterIds: Object.freeze(shotCastCharacterIds(shot)),
    characterAuthority: Object.freeze({ present: false, characterId: null }),
  });
}

export interface ProjectKeyframePlainBlocker {
  readonly code: ProjectKeyframePlainBlockerCode;
  readonly message: string;
}

export interface ProjectKeyframePlainEligibility {
  readonly eligible: boolean;
  readonly lane: "project-keyframe-plain";
  readonly blockers: readonly ProjectKeyframePlainBlocker[];
}

/**
 * Client/server-shared control gate for the sovereign five-slot Z-Image lane.
 * It is intentionally conservative: a visible control is never silently
 * ignored unless the immutable source receipt explicitly classifies it as
 * planning-only metadata.
 */
export function projectKeyframePlainEligibility(
  project: Project,
  shot: Shot,
): ProjectKeyframePlainEligibility {
  const blockers: ProjectKeyframePlainBlocker[] = [];
  const block = (code: ProjectKeyframePlainBlockerCode, message: string) => {
    blockers.push({ code, message });
  };
  const keyframeEngine = project.keyframeEngine ?? "z-image";
  if (keyframeEngine !== "z-image") {
    block(
      "keyframe-engine",
      `The plain project keyframe Recipe cannot run the ${keyframeEngine} keyframe engine.`,
    );
  }
  /**
   * Cast, authority and location are refused BECAUSE the keyframe was the only
   * thing that could carry them. On a sheet-conditioned clip lane it is not:
   * the sheet carries the person (0.6993 median; 0.801 retracted) and the
   * location panel, and the plain
   * keyframe supplies composition from the raw prompt. So these three relax
   * exactly when the Shot's own clip pin says a sheet will be built — and only
   * for facts that name a library id, because an id-less legacy authority or
   * free-text location cannot reach the sheet and cannot be receipted honestly.
   * The Recipe still binds nothing new: five slots, same graph, same bytes.
   */
  const sheetConditionedClip = projectKeyframeSheetConditionedClip(project, shot);
  const conditioning = projectKeyframeConditioningFacts(project, shot);
  if (
    conditioning.castCharacterIds.length > 0
    && projectCastPolicy(project) === "none"
  ) {
    block(
      "cast-policy",
      "This piece declares that it holds no people, and this Shot carries cast. Remove the cast, or start a character piece.",
    );
  }
  if (conditioning.castCharacterIds.length > 0 && !sheetConditionedClip) {
    block(
      "cast",
      "The plain project keyframe Recipe does not declare cast, Qwen reference, or LoRA conditioning.",
    );
  }
  const sceneLook = shot.sceneNumber == null
    ? null
    : project.sceneLooks?.[String(shot.sceneNumber)] ?? null;
  if (sceneLook) {
    block(
      "character-look",
      "The plain project keyframe Recipe does not declare a character Look input.",
    );
  }
  /*
   * KEPT DELIBERATELY, though nothing can set a pose any more.
   *
   * The Shot pose control was deleted on 2026-08-18 because it was a trap: its
   * POST route was unfenced, so a producer could set a pose freely, and doing so
   * silently made the Shot unrenderable on BOTH keyframe lanes. Its button said
   * "planning-only ... Recipes do not submit it", which reads as harmless
   * metadata rather than as a render blocker.
   *
   * `Shot.pose` stays on the type and inside the hashed eligibility snapshot
   * (`project-keyframe-workflow-package-snapshot.ts:496`), so removing this
   * refusal would be a snapshot migration, not a cleanup. It also stays honest:
   * this Recipe still declares no pose conditioning, so a Shot that somehow
   * carries one must still be refused rather than rendered without it.
   */
  if (shot.pose) {
    block("pose", "The plain project keyframe Recipe does not declare pose conditioning.");
  }
  // Shot-level ONLY. The project-level toggle is deleted: it offered a capability
  // this lane cannot have (the enhancer branch is folded out of the blueprint),
  // and blocking on it stranded whole projects because the clear button reaches
  // only the shot field. A stored project flag is now residue, not a request.
  if (shot.promptEnhance) {
    block(
      "prompt-enhancement",
      "The plain project keyframe Recipe preserves the raw prompt and cannot apply prompt enhancement.",
    );
  }
  if (shot.cameraMove?.trim()) {
    block(
      "camera-move",
      "The plain project keyframe Recipe does not declare a camera-move control.",
    );
  }
  if (shot.referenceImage) {
    block(
      "reference-image",
      "The plain project keyframe Recipe does not declare a reference-image input.",
    );
  }
  return Object.freeze({
    eligible: blockers.length === 0,
    lane: "project-keyframe-plain" as const,
    blockers: Object.freeze(blockers.map((blocker) => Object.freeze(blocker))),
  });
}
