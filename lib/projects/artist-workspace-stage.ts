import type { Project } from "./types";
import { ltxPackageUsesReferenceOnly, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
export const ARTIST_STAGES = ["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"] as const;
export type ArtistStage = Lowercase<(typeof ARTIST_STAGES)[number]>;
/** What each step is for, in a few words. */
export const STAGE_TIPS: Readonly<Record<ArtistStage, string>> = Object.freeze({ brief: "Your story, how long it runs and what it sounds like.", look: "The style your whole film is drawn in.", references: "The people, places and things in your film.",
  board: "Your scenes and shots, in order.", still: "The first picture of each shot.", motion: "Turns each picture into a moving shot.", edit: "Puts your shots together and makes the finished film." });
/** A resume suggestion derived from artifacts, never a persisted gate or creative decision. */
export function artistResumeStage(project: Project): ArtistStage {
  if (project.shots.length > 0) {
    if (project.shots.every(shot => !!shot.clip)) return "edit";
    return project.shots.some(shot => !shot.clip && !shot.keyframe && !ltxPackageUsesReferenceOnly(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }))) ? "still" : "motion";
  }
  if (!project.brief?.trim()) return "brief";
  /*
   * A BRIEF ALONE IS STILL THE BRIEF STEP (2026-11-16). Since Start a piece saves the artist's idea as the brief, a
   * brand-new piece arrived with one and opened on Look, past Film notes and Length and sound, before the Director
   * had answered. Until a story is adopted, a treatment is written or a board exists, the brief is the start.
   */
  if (!project.storyboardBoard && !project.treatment?.trim() && !project.directorStoryAdoption) return "brief";
  if (!project.storyboardBoard?.styleContract) return "look";
  return "board";
}
export function parseArtistStage(value: string | null): ArtistStage | null {
  return value !== null && ARTIST_STAGES.some(label => label.toLowerCase() === value) ? value as ArtistStage : null;
}
