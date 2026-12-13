import "server-only";
import { StoryboardBoardConflictError, createStoryboardBoard, getProject, replaceStoryboardSection } from "@/lib/projects/store";
import type { StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import type { JsonValue } from "@/lib/receipts/types";
import { listPlanningArtifactsOfKind, planningArtifactByContent } from "./artifact-store";
import type { DirectorComposedPanel } from "./compose-panel";
import { parseDesignPropsV1, parseDesignStyleV1, parsePlaceV1, parsePresenceV1, parseSectionPlanV1, parseShotSpecV1, type ShotSpecV1 } from "./director-types";
import type { PlanningArtistEditContext, PlanningProjectionContext } from "./registry";
import { parsePlanShotsV1, type PlanShotsV1 } from "./shots-types";
import { planningCastLibrary, planningReferenceShas } from "./sources-server";
import { planningCanonicalJson } from "./staleness";
import { composeSection, deriveLanding, parsed, shotSetPiece, shotsInputRefs, type SectionDesign } from "./stages/shots-shared";
import { DIRECTOR_KINDS, PRESENCE_REF, PROPS_REF, SECTIONS_REF, STYLE_REF, placeRef } from "./stages/shared";

/**
 * A SECTION'S SHOTS ONTO THE BOARD (design §3.1 projection table, S20).
 *
 * `replaceStoryboardSection`: one lock, one write, all or nothing, refused
 * while a panel of the scene is sketching or when a panel a person wrote was
 * not confirmed (R7). The section is recomposed from the specs and the inputs
 * the artifact RECORDED, so what lands on the board is what the artist read,
 * and an artist's edit of a spec is what reaches it. Each panel carries the
 * plan's frame, motion and lane (outside every hash), which the build reads
 * to write plan-owned motion and the lane (§7.7).
 *
 * Kept out of `stages/`: it reads and writes THIS project's record, and the
 * stage and prompt modules read nothing but their recorded inputs (NO BLEED 1).
 */

function recorded(projectId: string, inputs: Readonly<Record<string, string>>, ref: string): JsonValue {
  const sha = inputs[ref];
  const artifact = sha ? planningArtifactByContent(projectId, ref, sha) : null;
  if (!artifact) throw new Error(`The ${ref} these shots were written from can no longer be read.`);
  return artifact.content;
}

/** A section's design from the inputs a shots version recorded (or will record), as the composer reads it. */
async function sectionDesignOf(projectId: string, inputs: Readonly<Record<string, string>>, shots: PlanShotsV1): Promise<SectionDesign> {
  const plan = parsed(parseSectionPlanV1(recorded(projectId, inputs, SECTIONS_REF)));
  const section = plan.sections[shots.sectionIndex];
  if (!section) throw new Error(`The recorded section plan has no section ${shots.sectionIndex}.`);
  return {
    plan,
    section,
    places: (section.placeIds ?? []).map((id) => parsed(parsePlaceV1(recorded(projectId, inputs, placeRef(id))))),
    style: parsed(parseDesignStyleV1(recorded(projectId, inputs, STYLE_REF))),
    presence: parsed(parsePresenceV1(recorded(projectId, inputs, PRESENCE_REF))),
    props: parsed(parseDesignPropsV1(recorded(projectId, inputs, PROPS_REF))).props,
    runSeed: shots.runSeed,
    names: (await planningCastLibrary()).characters.map((character) => character.name),
    referenceSha256ByCharacter: await planningReferenceShas(),
    fps: 24,
  };
}

/**
 * ACCEPTING A SECTION'S SHOTS PUTS THEM ON THE BOARD (design §3.1, S20):
 * recomposed from the specs and the recorded design, and written with
 * `replaceStoryboardSection`. The board is created through the store's own
 * creator if there is none. `confirm` names the panels a person wrote or
 * edited that the artist agreed to replace; without it such a scene refuses.
 */
export async function projectSectionShots({ projectId, artifact, confirm }: PlanningProjectionContext): Promise<void> {
  const shots = parsed(parsePlanShotsV1(artifact.content));
  const design = await sectionDesignOf(projectId, artifact.inputs, shots);
  const { section } = design;
  const composedSection = composeSection(shots.shots, design, artifact.id);
  const failed = composedSection.panels.map((panel, index) => (panel ? null : index)).filter((index): index is number => index !== null);
  if (failed.length) {
    const why = composedSection.findings.filter((finding) => finding.severity === "block").map((finding) => finding.message).join(" ");
    throw new Error(`Slot${failed.length === 1 ? "" : "s"} ${failed.join(", ")} did not compose, so the section was not written. ${why}`);
  }
  const project = await getProject(projectId);
  if (!project) throw new Error("The project no longer exists.");
  let board = project.storyboardBoard ?? null;
  if (!board) {
    board = await createStoryboardBoard(projectId, project.name);
    if (!board) throw new Error("The board could not be created: the project no longer exists.");
  }
  const written = await replaceStoryboardSection(
    projectId,
    section.sceneNumber,
    composedSection.panels as DirectorComposedPanel[],
    board.updatedAt,
    { replaceArtistPanelIds: confirm },
  ).catch(retryable);
  if (!written) throw new Error("The board disappeared before the section could be written.");
}

/* A spec as its stored form reads it, for comparing two by what they say rather than how they were built. */
function specJson(spec: ShotSpecV1 | undefined): string | null {
  if (!spec) return null;
  const read = parseShotSpecV1(spec);
  return read.ok ? planningCanonicalJson(read.value as unknown as JsonValue) : null;
}

/**
 * AN ARTIST'S EDIT OF A SECTION'S SHOTS, SQUARED WITH WHAT CODE OWNS (review
 * of ae0fb4d7), before it is recorded. The card's editor starts from the
 * stored version, so what code derived from the specs travelled with the
 * edit as a stale copy: an edited event's change never reached its landing's
 * bound edit, and the card went on showing the old still and clip words.
 *
 *   - A SET PIECE'S LANDING is derived again from its opening's event
 *     (`deriveLanding`), as the shot writer's answer is. A landing slot the
 *     artist edited directly -- one that is neither what the event derives
 *     nor any version already stored -- is refused, naming the event to edit
 *     instead; so is a landing left behind by an opening whose event was
 *     removed. A landing is an edit of its opening's still with the event's
 *     change, and nothing else makes it one.
 *   - THE COMPOSED WORDS (`composed`: the sketch, still and clip words the
 *     card shows) and the card's set-piece record are composed again from the
 *     specs, by the functions the projection and the binder use.
 *
 * Read from the inputs the edit will record (`shotsInputRefs`, the accepted
 * versions now); where one cannot be read the content is recorded as sent,
 * and the projection says what is missing.
 */
export async function reconcileSectionShotsEdit({ projectId, project, key, content }: PlanningArtistEditContext): Promise<{ readonly content: JsonValue } | { readonly error: string }> {
  const read = parsePlanShotsV1(content);
  if (!read.ok) return { error: read.error };
  const value = read.value;
  const declared = await shotsInputRefs(project, key);
  const inputs = Object.fromEntries(Object.entries(declared).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1]));
  let design: SectionDesign;
  try {
    design = await sectionDesignOf(projectId, inputs, value);
  } catch {
    return { content };
  }
  const shots = [...value.shots];
  const piece = design.section.setPiece ?? null;
  if (piece && piece.slot + 1 < shots.length) {
    const opening = shots[piece.slot];
    const landingSlot = piece.slot + 1;
    const submitted = shots[landingSlot];
    const stored = listPlanningArtifactsOfKind(projectId, DIRECTOR_KINDS.shots)
      .filter((artifact) => artifact.key === key)
      .flatMap((artifact) => {
        const earlier = parsePlanShotsV1(artifact.content);
        return earlier.ok ? [specJson(earlier.value.shots[landingSlot])] : [];
      });
    const untouched = stored.includes(specJson(submitted));
    if (opening?.event) {
      const place = design.places.find((candidate) => candidate.id === opening.placeId);
      const derived = deriveLanding({ ...opening, event: opening.event }, landingSlot, place, piece.name, [], design.props);
      if (specJson(submitted) !== specJson(derived) && !untouched) {
        return { error: `Slot ${landingSlot} is the set piece "${piece.name}"'s landing, which code writes from slot ${piece.slot}'s event: an edit of its still is its opening's still with that event's change. Edit shots[${piece.slot}].event (its change and its keeps) instead, and the landing follows it.` };
      }
      shots[landingSlot] = derived;
    } else if (submitted?.landing) {
      return { error: `Slot ${landingSlot} is the landing of slot ${piece.slot}'s event, and slot ${piece.slot} has no event now. Give slot ${piece.slot} its event back, or remove slot ${landingSlot}'s landing and write it as a shot of its own.` };
    }
  }
  const composed = composeSection(shots, design, `${DIRECTOR_KINDS.shots}:artist-edit`);
  const setPiece = shotSetPiece(shots, design);
  const { composed: _stale, setPiece: _staleSetPiece, ...rest } = value;
  return {
    content: { ...rest, shots, composed: composed.composed, ...(setPiece ? { setPiece } : {}) } as unknown as JsonValue,
  };
}

/* A refusal that passes (a panel sketching, the board moved) says what retries it: the accepted version stays accepted. */
function retryable(error: unknown): never {
  if (error instanceof StoryboardBoardConflictError && /being sketched|changed since/.test(error.message)) {
    throw new Error(`${error.message} Then press "Write onto the board again".`);
  }
  throw error;
}

/**
 * ACCEPTING A SECTION PLAN CLEARS THE SCENES IT NO LONGER HAS. A plan re-run
 * with fewer sections (two merged in the song reading) left the old last
 * scenes on the board, which then ran past the song and was refused at
 * approval with nothing in the Director to remove them (review 2026-09-24).
 * Each scene past the plan's last section is emptied through
 * `replaceStoryboardSection` with no panels -- so a panel a person wrote, one
 * being sketched, or one with a built shot refuses exactly as a section write
 * does, unless the artist confirmed it.
 */
export async function projectSectionPlan({ projectId, artifact, confirm }: PlanningProjectionContext): Promise<void> {
  const plan = parsed(parseSectionPlanV1(artifact.content));
  const project = await getProject(projectId);
  if (!project) throw new Error("The project no longer exists.");
  let board = project.storyboardBoard ?? null;
  if (!board) return;
  const lastScene = Math.max(0, ...plan.sections.map((section) => section.sceneNumber));
  const beyond = [...new Set(board.panels.map((panel) => panel.sceneNumber).filter((scene) => scene > lastScene))].sort((a, b) => b - a);
  for (const scene of beyond) {
    const written: StoryboardBoardV1 | null = await replaceStoryboardSection(projectId, scene, [], board.updatedAt, { replaceArtistPanelIds: confirm }).catch(retryable);
    if (!written) throw new Error("The board disappeared while the scenes past the plan were cleared.");
    board = written;
  }
}
