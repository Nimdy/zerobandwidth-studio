import { isValidCharacterSourceArtifact } from "@/lib/projects/character-source";
import {
  shotCharacterSnapshotResolutions,
} from "@/lib/projects/prompt";
import type { Project, Shot } from "@/lib/projects/types";
import { projectKeyframeSheetConditionedClip } from "@/lib/projects/project-keyframe-plain-policy";
import { resolveProjectKeyframeConditionedReference } from "@/lib/projects/project-keyframe-conditioned-source";

export type ProjectKeyframeConditionedBlockerCode =
  | "keyframe-engine"
  | "cast-count"
  | "cast-snapshot"
  | "source-artifact"
  | "character-look"
  | "pose"
  | "prompt-enhancement"
  | "camera-move"
  | "reference-image";

/*
 * `legacyDesignAssetCount` and `effectiveLocationExists` were deleted here with
 * #57 (2026-08-24). Both were already DEAD -- defined and never called -- because
 * the blockers that used them were dropped on 2026-08-19 when the plain policy
 * stopped refusing locations and items. Deleting the fields they read is the rest
 * of that change: a place is prompt WORDS now, and words need no gate.
 */

export interface ProjectKeyframeConditionedBlocker {
  readonly code: ProjectKeyframeConditionedBlockerCode;
  readonly message: string;
}

/**
 * A non-blocking note about a Shot this lane WILL accept.
 *
 * Distinct from a blocker on purpose: a blocker means the Recipe cannot
 * represent the Shot, and an advisory means it can, but the result is likely to
 * surprise the producer. Nothing here may ever prevent a render -- the moment an
 * advisory can refuse, it is a blocker wearing a softer name and the producer
 * loses the ability to overrule it.
 */
export interface ProjectKeyframeConditionedAdvisory {
  readonly code: "prompt-omits-person";
  readonly message: string;
}

export interface ProjectKeyframeConditionedEligibility {
  readonly eligible: boolean;
  readonly lane: "project-keyframe-character-qwen";
  readonly characterId: string | null;
  readonly sourceArtifactId: string | null;
  /**
   * The SECOND cast character, or null for the one-character Recipe (#69).
   *
   * Two fields rather than an array, because the two Recipes are two different
   * hash-pinned packages with two different slot maps, and a caller has to know
   * WHICH it is being told about. An array would let a reader forget that
   * `length === 2` means a different graph, a different source-snapshot version
   * and a different digest.
   */
  readonly secondCharacterId: string | null;
  readonly secondSourceArtifactId: string | null;
  readonly blockers: readonly ProjectKeyframeConditionedBlocker[];
  readonly advisories: readonly ProjectKeyframeConditionedAdvisory[];
}

/**
 * Does the prompt actually ask for the person to be IN the frame?
 *
 * MEASURED 2026-08-24, and this cost a whole render. The lane binds the
 * producer's `rawPrompt` VERBATIM, replacing the template's own default -- and
 * that default is the shape the graph expects:
 *
 *   "Preserve the exact person's identity and appearance from image 1.
 *    Show the same person in a side profile view."
 *
 * A prompt reading "a neon-lit shoreline at night, an analog synth altar on the
 * wet sand, cinematic" rendered exactly that: a correct, empty beach, from the
 * one lane whose entire purpose is putting a specific person in the frame. The
 * lane supplies WHO. The prompt has to supply THAT THEY ARE THERE.
 *
 * Deliberately permissive. It looks for any human reference at all, so it fires
 * only on a prompt that mentions no person in any form -- the case that is
 * always a mistake here. A prompt that says "she walks" or "the woman" passes,
 * whether or not it names image 1, because this advises rather than dictates
 * phrasing.
 *
 * NO POSTURE VERBS. "standing", "walking" and "sitting" were in this pattern for
 * one revision and made it miss the very prompt that prompted it: "an analog
 * synth altar STANDING on the wet sand". Objects stand. Only words that can
 * only mean a person count.
 *
 * "calm steady expression" is likewise absent, and that is also measured -- the
 * failing prompt contained it and still rendered nobody, so it is not evidence
 * that a person was requested.
 */
const PERSON_REFERENCE =
  /\b(image\s*1|person|people|she|her|hers|he|him|his|they|them|woman|women|man|men|girl|boy|figure|subject|character|portrait|face|facing|hair|wearing|wears)\b/i;

export function conditionedPromptOmitsPerson(prompt: string): boolean {
  return prompt.trim().length > 0 && !PERSON_REFERENCE.test(prompt);
}

/**
 * Client/server-shared gate for the first conditioned project-keyframe lane.
 *
 * The lane intentionally consumes one project-owned, hash-bound character
 * Source Artifact and the Shot's raw prompt. It does not inspect or re-hash
 * local bytes: admission must verify those bytes before staging the Run input.
 * Any control that this narrow Recipe cannot represent fails closed here.
 */
export function projectKeyframeConditionedEligibility(
  project: Project,
  shot: Shot,
): ProjectKeyframeConditionedEligibility {
  // Same seam as the plain lane, resolved through the shared helper so the two
  // policies can never disagree about whether a Shot's clip carries a sheet.
  const sheetConditionedClip = projectKeyframeSheetConditionedClip(project, shot);
  const blockers: ProjectKeyframeConditionedBlocker[] = [];
  const advisories: ProjectKeyframeConditionedAdvisory[] = [];
  const block = (
    code: ProjectKeyframeConditionedBlockerCode,
    message: string,
  ) => {
    blockers.push({ code, message });
  };

  /*
   * THE ENGINE GATE IS GONE, and with it the last thing standing between a
   * producer and the only Recipe that declares a character.
   *
   * This required `project.keyframeEngine === "qwen-edit"`. That field's only
   * writer was the Director Panel, deleted on 2026-08-18, and the new-project
   * wizard never set it — so every project sat on the "z-image" default and this
   * lane was unreachable from the UI by construction. A gate whose key no
   * surface can turn is not a safeguard; it is a lane that quietly does not
   * exist.
   *
   * Nothing is loosened by removing it. The blockers below are the real
   * preconditions and they are strict: exactly one cast member, a frozen
   * snapshot, a bound source artifact, and no pose, look, camera move, prompt
   * enhancement or reference image that this narrow Recipe cannot represent.
   *
   * This paragraph used to say "twelve blockers" and list shot assets, project
   * items, legacy design assets and a location among them. Those four stopped
   * being blockers on 2026-08-19 and their fields are gone entirely with #57 --
   * a place and a prop are prompt words, so there is nothing left to refuse.
   * What the gate added
   * was explicitness, and the producer's explicit act is clicking "Run
   * conditioned Qwen candidate" — a button that exists only when all twelve pass.
   *
   * `Project.keyframeEngine` itself stays. The PLAIN snapshot hashes it and
   * requires "z-image" (`project-keyframe-workflow-package-snapshot.ts:493,508`),
   * so removing the field is a snapshot migration; and with no writer it now
   * holds that default permanently, which is exactly what the plain lane wants.
   */

  /*
   * ONE or TWO characters (#69), and nothing else.
   *
   * This refused anything but one, which was honest for a Recipe binding a
   * single Source Artifact -- and it made the only image-conditioned lane
   * unusable on the films it exists for. A storyboard whose panels show two
   * characters together was refused on nearly every panel, with no fallback:
   * there is no identity adapter, no LoRA, and the clip lane's whole identity
   * channel is the one keyframe this Recipe declines to make.
   *
   * Two is where it stops, because two is what the graph binds. The installed
   * Qwen node exposes a third image input and the character library already
   * proves the three-reference fork, so a third character is the same work
   * again -- deliberately not done until a Shot needs it, rather than declared
   * speculatively.
   */
  const cast = shotCharacterSnapshotResolutions(project, shot);
  const soleCast = cast.length >= 1 ? cast[0] : null;
  const secondCast = cast.length === 2 ? cast[1] : null;
  const snapshot = soleCast?.snapshot ?? null;
  const sourceArtifact = snapshot?.sourceArtifact ?? null;
  const secondSourceArtifact = secondCast?.snapshot?.sourceArtifact ?? null;
  const reference = resolveProjectKeyframeConditionedReference(project, shot);

  if (cast.length !== 1 && cast.length !== 2) {
    block(
      "cast-count",
      `The conditioned project keyframe Recipes bind one or two effective cast characters; this Shot resolves ${cast.length}.`,
    );
  } else if (!snapshot || (secondCast && !secondCast.snapshot)) {
    block(
      "cast-snapshot",
      "An effective cast character has no frozen project-owned descriptor snapshot.",
    );
  } else if (
    !isValidCharacterSourceArtifact(sourceArtifact)
    || (secondCast && !isValidCharacterSourceArtifact(secondSourceArtifact))
  ) {
    block(
      "source-artifact",
      "A frozen cast snapshot does not contain a structurally valid, hash-bound Source Artifact.",
    );
  } else if (secondCast && secondCast.characterId === soleCast?.characterId) {
    /*
     * Two slots, two PEOPLE. The same character in both inputs passes every
     * structural check and asks the model to place one person twice, which
     * reads as a defect in the render rather than in the Shot.
     */
    block(
      "cast-count",
      "The conditioned two-character Recipe requires two distinct cast characters; this Shot resolves the same character twice.",
    );
  }

  if (shot.conditionedReferenceView === "body" && !reference.eligible) {
    block(cast.length === 1 ? "source-artifact" : "cast-count", reference.reason!);
  }

  const sceneLook = shot.sceneNumber == null
    ? null
    : project.sceneLooks?.[String(shot.sceneNumber)] ?? null;
  if (sceneLook) {
    block(
      "character-look",
      "The conditioned project keyframe Recipe does not declare the reviewed character Look image as an input.",
    );
  }

  if (shot.pose) {
    block(
      "pose",
      "The conditioned project keyframe Recipe does not declare pose conditioning.",
    );
  }
  // Shot-level ONLY. The project-level toggle is deleted: it offered a capability
  // this lane cannot have (the enhancer branch is folded out of the blueprint),
  // and blocking on it stranded whole projects because the clear button reaches
  // only the shot field. A stored project flag is now residue, not a request.
  if (shot.promptEnhance) {
    block(
      "prompt-enhancement",
      "The conditioned project keyframe Recipe submits the raw Shot prompt exactly and cannot apply prompt enhancement.",
    );
  }
  if (shot.cameraMove?.trim()) {
    block(
      "camera-move",
      "The conditioned project keyframe Recipe does not declare a camera-move control.",
    );
  }
  if (shot.referenceImage) {
    block(
      "reference-image",
      "The conditioned project keyframe Recipe owns its one Source Artifact input and cannot accept a separate reference image.",
    );
  }

  /*
   * Advisories are collected LAST and only for a Shot the lane will accept.
   * Advising a producer about prompt wording on a Shot that is refused for some
   * other reason is noise stacked on a real problem.
   */
  if (blockers.length === 0 && conditionedPromptOmitsPerson(shot.prompt ?? "")) {
    advisories.push({
      code: "prompt-omits-person",
      message:
        "This prompt describes a scene but never says the character is in it. The lane"
        + " supplies their likeness from the bound source image; the prompt has to place"
        + " them in the frame. Start with \u201cShow the same person from image 1\u2026\u201d"
        + " or simply name what she is doing.",
    });
  }

  const validSource = isValidCharacterSourceArtifact(sourceArtifact)
    ? sourceArtifact
    : null;
  const validSecondSource = isValidCharacterSourceArtifact(secondSourceArtifact)
    ? secondSourceArtifact
    : null;
  return Object.freeze({
    eligible: blockers.length === 0,
    lane: "project-keyframe-character-qwen" as const,
    characterId: soleCast?.characterId ?? null,
    sourceArtifactId: shot.conditionedReferenceView === "body"
      ? reference.artifact?.artifactId ?? null : validSource?.artifactId ?? null,
    secondCharacterId: secondCast?.characterId ?? null,
    secondSourceArtifactId: validSecondSource?.artifactId ?? null,
    blockers: Object.freeze(blockers.map((blocker) => Object.freeze(blocker))),
    advisories: Object.freeze(advisories.map((advisory) => Object.freeze(advisory))),
  });
}
