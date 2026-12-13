import { projectKeyframeConditioningFacts } from "@/lib/projects/project-keyframe-plain-policy";
import { shotCharacterSnapshotResolutions } from "@/lib/projects/prompt";
import { isValidCharacterSourceArtifact } from "@/lib/projects/character-source";
import type { ComfyRef } from "@/lib/projects/types";
import type { StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { Project, Shot } from "@/lib/projects/types";

/**
 * THE STILL IS MADE FROM THE SKETCH (2026-09-03).
 *
 * The owner, after the first piece: "we should have generated official images
 * based on the sketches, that part was missed so they look [bad]." The
 * still lane was text-to-image; the sketch the artist approved was planning
 * only, end to end, and the still was a second interpretation of the same
 * words in a different medium. This lane puts the panel's sketch into the
 * Qwen edit package's reference slot, so composition and content are held
 * from the picture the artist approved and the look supplies the rest.
 *
 * Client and server share this gate. It reads store facts only: which panel
 * the shot came from, whether that panel has a sketch, whether the shot
 * carries cast. Whether the sketch is STALE against its panel is a hash the
 * server computes at admission; a stale sketch is refused there, in words.
 */
export type ProjectKeyframeSketchBlockerCode =
  | "no-panel"
  | "no-sketch"
  | "cast-count"
  | "cast-source";

/** The one cast member the sketch still carries as Image 2: the shot's frozen descriptor, never the live library. */
export interface ProjectKeyframeSketchCast {
  readonly characterId: string;
  readonly name: string;
  /** Which of the character's views is Image 2: the identity source (headshot or front), or a frozen turnaround. */
  readonly view: "headshot" | "front" | "body" | "side" | "back";
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
  /** The frozen descriptor's own description, or null when the record carries none (recipe v4 writes it into the instruction). */
  readonly description: string | null;
}

/**
 * WHICH VIEW IS IMAGE 2 (2026-09-04, the owner on the first cast stills):
 * "the char when it was created didn't have the other views... they all look
 * flat and the 3 shot is side [wrong]." A profile panel wants the side view,
 * a panel turned away the back, a wide or full or medium panel the full body,
 * and a close panel the headshot the identity was confirmed on. The view must
 * be FROZEN on the descriptor with its hash (a reviewed adoption); otherwise
 * the identity source stands in, as it did before.
 */
export function projectKeyframeSketchWantedView(panel: Pick<StoryboardPanelV1, "shotSize" | "subjectPosture"> | null): "body" | "side" | "back" | null {
  if (!panel) return null;
  if (panel.subjectPosture === "profile") return "side";
  if (panel.subjectPosture === "away") return "back";
  if (panel.shotSize === "wide" || panel.shotSize === "full" || panel.shotSize === "medium") return "body";
  return null;
}

/**
 * THE CAST ON A SKETCH STILL (recipe v3, 2026-09-04). The owner, on the first
 * still made from a sketch with nobody in the reference slot: "when qwen
 * generates an image it needs to have the char in it... we create keyframes
 * with qwen chars and locations all the time; this shouldn't be any different."
 * Read the way the conditioned lane reads its cast: the shot's own
 * castMemberIds resolved to the project's FROZEN descriptors, whose Source
 * Artifact is hash-bound and verified on disk at admission. Null when the shot
 * is uncast; the lane then carries the sketch alone, as before.
 */
export function projectKeyframeSketchCast(project: Project, shot: Shot): ProjectKeyframeSketchCast | null {
  const [first] = shotCharacterSnapshotResolutions(project, shot);
  const artifact = first?.snapshot?.sourceArtifact;
  if (!first || !isValidCharacterSourceArtifact(artifact)) return null;
  const name = first.snapshot?.name ?? "";
  const described = project.castDescriptors?.[first.characterId]?.description;
  const description = typeof described === "string" && described.trim() ? described : null;
  const wanted = projectKeyframeSketchWantedView(projectKeyframeSketchPanel(project, shot));
  const frozen = wanted ? project.castDescriptors?.[first.characterId]?.viewArtifacts?.[wanted] ?? null : null;
  if (wanted && frozen) {
    return Object.freeze({ characterId: first.characterId, name, view: wanted, ref: { ...frozen.ref }, sha256: frozen.sha256, byteLength: frozen.byteLength, description });
  }
  return Object.freeze({ characterId: first.characterId, name, view: artifact.selectedFrom.view, ref: { ...artifact.ref }, sha256: artifact.artifactSha256, byteLength: artifact.byteLength, description });
}

export interface ProjectKeyframeSketchBlocker {
  readonly code: ProjectKeyframeSketchBlockerCode;
  readonly message: string;
}

export interface ProjectKeyframeSketchEligibility {
  readonly eligible: boolean;
  readonly lane: "project-keyframe-from-sketch";
  readonly blockers: readonly ProjectKeyframeSketchBlocker[];
  /** The panel the still would be made from, when the shot has one. */
  readonly panel: StoryboardPanelV1 | null;
}

export function projectKeyframeSketchPanel(project: Project, shot: Shot): StoryboardPanelV1 | null {
  if (!shot.storyboardPanelId) return null;
  return project.storyboardBoard?.panels.find((panel) => panel.id === shot.storyboardPanelId) ?? null;
}

export function projectKeyframeSketchEligibility(
  project: Project,
  shot: Shot,
): ProjectKeyframeSketchEligibility {
  const blockers: ProjectKeyframeSketchBlocker[] = [];
  const panel = projectKeyframeSketchPanel(project, shot);
  if (!panel) {
    blockers.push({ code: "no-panel", message: "This shot came from no panel, so there is no sketch to make its still from." });
  } else if (!panel.art) {
    blockers.push({ code: "no-sketch", message: "Draw the panel's sketch first; the still is made from it." });
  }
  /*
   * ONE CAST MEMBER RIDES AS IMAGE 2 (recipe v3). Two people is still a
   * refusal: the two-reference fork has one sketch slot and one character
   * slot. A missing frozen Source Artifact is the same refusal the
   * character workbench would give, in this lane's words.
   */
  const cast = projectKeyframeConditioningFacts(project, shot).castCharacterIds;
  if (cast.length > 1) {
    blockers.push({ code: "cast-count", message: `This shot casts ${cast.length} people; the sketch lane carries one reference beside the sketch.` });
  } else if (cast.length === 1 && !projectKeyframeSketchCast(project, shot)) {
    blockers.push({ code: "cast-source", message: "The cast member has no verified Source Artifact on this shot; make them official or re-cast the shot, then the still can carry their face." });
  }
  return Object.freeze({
    eligible: blockers.length === 0,
    lane: "project-keyframe-from-sketch",
    blockers: Object.freeze(blockers),
    panel,
  });
}
