import { createHash } from "node:crypto";
import { storyboardConceptRaster, type StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import { FLUX2_KLEIN_4B_PACKAGE_REVISION, FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION } from "@/lib/comfy/flux2-klein-4b";
import { worldConceptBlocks } from "@/lib/projects/world-concepts";

/**
 * WHAT A CONCEPT PICTURE IS DRAWN FROM (#118), and its digest.
 *
 * The prompt is the four blocks exactly as the owner wrote them and as the
 * style lane composes them: [Tags], [Target], [Design], [Style], one per
 * line. The snapshot names the project, the concept, that prompt, the seed
 * and the raster; the SHA is over those fields in a fixed order, so a
 * picture can be checked against the words that made it.
 */
export function storyboardConceptPrompt(
  concept: Pick<StoryboardConceptV1, "tags" | "target" | "design" | "style">,
): string {
  /* ONE composer: the client-safe one the cards and the library save use. This module carries node:crypto and must never reach a client bundle. */
  return worldConceptBlocks(concept);
}

export interface StoryboardConceptSourceSnapshot {
  readonly projectId: string;
  readonly conceptId: string;
  /**
   * PRESENT ONLY FOR A CONCEPT NOT DRAWN BY Z-IMAGE (2026-09-15): the engine
   * and the package revision it draws with. A Z-Image concept's snapshot has
   * exactly its original six keys, so its digest and every receipt already
   * written stay byte-identical.
   */
  readonly engine?: "flux2-klein" | "flux2-klein-card";
  readonly packageRevision?: string;
  readonly composedPrompt: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

export function storyboardConceptSourceSnapshot(
  projectId: string,
  concept: Pick<StoryboardConceptV1, "id" | "tags" | "target" | "design" | "style" | "seed" | "engine" | "raster">,
): StoryboardConceptSourceSnapshot {
  const raster = storyboardConceptRaster(concept);
  return Object.freeze({
    projectId,
    conceptId: concept.id,
    ...(concept.engine === "flux2-klein" ? { engine: "flux2-klein" as const, packageRevision: FLUX2_KLEIN_4B_PACKAGE_REVISION } : {}),
    ...(concept.engine === "flux2-klein-card" ? { engine: "flux2-klein-card" as const, packageRevision: FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION } : {}),
    composedPrompt: storyboardConceptPrompt(concept),
    seed: concept.seed,
    width: raster.width,
    height: raster.height,
  });
}

export function storyboardConceptSourceSha256(snapshot: StoryboardConceptSourceSnapshot): string {
  return createHash("sha256").update(JSON.stringify({
    projectId: snapshot.projectId,
    conceptId: snapshot.conceptId,
    ...(snapshot.engine !== undefined ? { engine: snapshot.engine, packageRevision: snapshot.packageRevision } : {}),
    composedPrompt: snapshot.composedPrompt,
    seed: snapshot.seed,
    width: snapshot.width,
    height: snapshot.height,
  })).digest("hex");
}
