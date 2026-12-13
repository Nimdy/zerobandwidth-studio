import type { ComfyRef, DesignAsset, Location, Project, Shot } from "./types";
import { shotCastCharacterIds } from "./prompt";

/**
 * Pure planning for an LTX Ingredients render composed from Canvas Studio assets:
 * pick the panel images for the reference sheet (character views + item + location
 * references) and write the two-part prompt the model was trained on. Kept pure
 * (no fs / no stores) so it's unit-testable; the route resolves the entities and
 * feeds them in.
 *
 * PANELS AND PROMPT ARE COMPOSED SEPARATELY, and that separation is load-bearing.
 * The guarded clip lane freezes the prompt at ADMISSION (the receipt reconstructs
 * expected bindings from the snapshot and may not read live project state) while
 * it composes the panel image at RENDER time from the same frozen descriptors.
 * `buildSheetPlan` remains the one-call form for the callers that do both at once.
 *
 * That split exists because the two were fused and the clip lane quietly kept only
 * half: it called `buildSheetPlan` and used `.panels`, discarding `.prompt` and
 * binding the raw shot prompt instead. Seven Ingredients Runs — every measurement
 * on record before 2026-08-17 — were therefore rendered with the vendor's
 * documented two-part prompt channel DISCONNECTED, while the docs claimed
 * otherwise. Read `declared-bindings:prepared` in any receipt before believing a
 * claim about what this lane submits.
 */

/** Max panels on the sheet — keeps the grid legible + the encode in VRAM. */
export const MAX_PANELS = 6;

export interface SheetPlan {
  /** Panel images, ordered: character (identity anchor) → items → location. */
  panels: ComfyRef[];
  /** The two-part prompt: "Reference sheet: … \n\n Generated video: …". */
  prompt: string;
}

/**
 * Explicit character input for one sheet. Callers must resolve and verify the
 * Source Artifact first; this planner cannot inspect mutable Character inventory.
 */
export interface SheetCharacterSource {
  ref: ComfyRef;
  description?: string | null;
  /**
   * Managed turnarounds (full-body / side / back) that follow the identity ref
   * as their own panels.
   *
   * The adapter card asks for "one clean panel per distinct visual element" and
   * describes characters as "close-ups PLUS turnarounds".
   *
   * WHAT IS ACTUALLY MEASURED (2026-08-17, one shot, one seed, 768x448 — the
   * bucket this lane no longer composes at):
   *
   *   arm A, 1 panel                 face 0.407   identity_anchor 0.673
   *   wardrobe, 4 panels             face 0.097   identity_anchor 0.115
   *   4 panels + framing sentence    face 0.588   identity_anchor 0.661
   *
   * Read it carefully, because the obvious reading is wrong. The 4-panel arm's
   * 0.115 is NOT evidence that panels destroy identity: its median face height
   * is 0.097, below the 0.15 interpretability floor this repo codifies, so that
   * number measures FRAMING, not identity. Add one framing sentence to the
   * prompt and the same 4-panel sheet returns 0.661 against the 1-panel 0.673 —
   * a 0.012 gap, well inside the codified 0.1 noise band. On the evidence we
   * have, panels cost FRAMING (they teach the model to pull back), and framing
   * is recoverable from the prompt. n = 1 per arm; this is suggestive, not
   * settled.
   *
   * The 1-panel failure IS real and was eyeballed: with a pure face crop the
   * WARDROBE did not transfer at all — the model had no garment to copy and
   * invented underwear. There is no instrument for costume match, so that
   * remains a human verdict.
   *
   * Do NOT quote arm A's 0.673 as this lane's ceiling; the five-run median at
   * 960x544 is 0.6993. Do NOT quote "0.673 versus 0.582 for the start-frame
   * lane" as a lane comparison either: the 0.582 is four re-renders of ONE
   * configuration at 640x800 portrait, and the two sides sit at very different
   * face heights and use different anchor objects. The comparison is unresolved.
   * See docs/CHARACTER_SHEET_STANDARD.md §5.
   */
  turnarounds?: readonly ComfyRef[];
}

function locationPanels(l?: Location | null): ComfyRef[] {
  if (!l) return [];
  const ref = l.views?.establishing ?? l.image;
  return ref ? [ref] : [];
}

/** The panel images, in sheet order. Composed at render time from frozen refs. */
export function buildSheetPanels(input: {
  characterSource?: SheetCharacterSource | null;
  items: DesignAsset[];
  location?: Location | null;
}): ComfyRef[] {
  return [
    // Identity first and always: the composer gives panel 0 the hero region, and
    // that placement is what carried the face at 0.6732.
    ...(input.characterSource ? [input.characterSource.ref] : []),
    ...(input.characterSource?.turnarounds ?? []),
    ...input.items.flatMap((i) => (i.image ? [i.image] : [])),
    ...locationPanels(input.location),
  ].slice(0, MAX_PANELS);
}

/**
 * The two-part prompt the adapter card specifies, from DESCRIPTIONS alone.
 *
 * Takes text rather than entities so the guarded lane can compose it at admission
 * out of the project's frozen descriptor snapshots, without a store read and
 * without the panel refs it does not yet need. One formatter, so the admission
 * side and the Canvas route can never drift into writing two different prompts.
 */
export function composeSheetPrompt(input: {
  characterDescription?: string | null;
  itemDescriptions?: readonly (string | null | undefined)[];
  action: string;
}): string {
  const descParts: string[] = [];
  if (input.characterDescription?.trim()) descParts.push(input.characterDescription.trim());
  for (const it of input.itemDescriptions ?? []) if (it?.trim()) descParts.push(it.trim());

  const sheetDesc = descParts.join("; ") || "the characters, props and location shown in the reference sheet";
  const action = input.action.trim() || "a cinematic shot, faithful to the reference sheet";
  // Background-stability clause (positive-side — cfg≈1 negatives are inert). The
  // Ingredients sheet conditions IDENTITY, not the environment, so the background
  // is free-form and smears under camera motion at the small trained bucket. This
  // is the same steady-* lever the i2v motion path uses to hold exposure; it can't
  // fully match the i2v keyframe (which anchors the actual background), but it curbs
  // the mid-motion degradation.
  //
  // "conditions IDENTITY, not the environment" is still UNMEASURED on the clip
  // lane — twice attempted, twice unanswered, because neither take reached a
  // framing where a room was visible. Do not cite it as established.
  const stability =
    "The background stays sharp, stable and consistent for the entire shot, holding clean detail and depth even as the camera and subject move.";
  // Close the action clause before the stability sentence begins. Concatenating
  // with a bare space produced "…calm steady expression The background stays
  // sharp…" — one run-on where the guide asks for a paragraph of well-formed
  // present-tense sentences. Harmless while this text was being discarded by the
  // clip lane; it is read by the model now.
  const actionSentence = /[.!?]$/.test(action) ? action : `${action}.`;
  return `Reference sheet: ${sheetDesc}.\n\nGenerated video: ${actionSentence} ${stability}`;
}

export function buildSheetPlan(input: {
  characterSource?: SheetCharacterSource | null;
  items: DesignAsset[];
  location?: Location | null;
  action: string;
}): SheetPlan {
  return {
    panels: buildSheetPanels(input),
    prompt: composeSheetPrompt({
      characterDescription: input.characterSource?.description,
      itemDescriptions: input.items.map((i) => i.description),
      action: input.action,
    }),
  };
}

/**
 * The cast member whose panels the sheet is built from.
 *
 * The first cast id that HAS an image to contribute, which is the selection the
 * render path makes. Shared so the admission-side prompt and the render-side
 * panels describe the same person: resolving them independently is how a sheet
 * ends up showing one character while its prompt names another.
 */
export function sheetCastDescriptor(project: Project, shot: Shot) {
  const castId = shotCastCharacterIds(shot).find((id: string) => {
    const descriptor = project.castDescriptors?.[id];
    return !!(descriptor?.sourceArtifact?.ref ?? descriptor?.image);
  });
  return castId ? project.castDescriptors?.[castId] ?? null : null;
}

/**
 * EVERY cast member's frozen Source Artifact ref, in cast order, for the MSR lane.
 *
 * The sheet lane picks ONE descriptor and composes a page from it. MSR keeps the
 * subjects separate -- each gets its own learned slot in the adapter -- so this
 * returns them individually and preserves order, because slot 1 and slot 2 are
 * distinct learned identities rather than an unordered set.
 *
 * FROZEN, like the sheet path: read from `castDescriptors`, never from the
 * character store. The render path is forbidden from reading the library
 * (project-character-source-snapshot.test.mjs) so a library edit mid-flight
 * cannot change what a Run renders -- which is exactly the staleness the re-cast
 * control exists to resolve deliberately.
 *
 * A member with no artifact is SKIPPED rather than substituted: an empty slot
 * conditions nothing, where a wrong image conditions the wrong person.
 */
/**
 * WHAT EACH SUBJECT SLOT READS (2026-09-15): the character's composed motion
 * reference when the cast snapshot froze one, else its Source Artifact, else
 * the legacy image. Measured on the DGX Spark from one still and seed: the raw
 * full body held identity at 0.16 / 0.10 (Zero, Bandwidth), the composed
 * reference at 0.34 / 0.19, and from a proper still 0.64 / 0.54 against
 * 0.56 / 0.45. The node resizes every reference to the render canvas, so a
 * tall view arrives padded onto white with a small face.
 */
export function msrCastReferences(project: Project, shot: Shot) {
  return shotCastCharacterIds(shot)
    .map((id: string) => {
      const descriptor = project.castDescriptors?.[id];
      const motionReference = descriptor?.motionReference ?? null;
      const ref = motionReference?.ref ?? descriptor?.sourceArtifact?.ref ?? descriptor?.image ?? null;
      return ref ? { characterId: id, ref, descriptor, motionReference } : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

/*
 * `frozenShotLocationDescription` was removed 2026-08-19 with #57.
 *
 * It resolved a Shot's place from frozen project state — `locationDescriptors`,
 * then the scene's `sceneLocations` entry, then `project.location` — and fed one
 * sentence into the sheet prompt's "Reference sheet:" preamble.
 *
 * That preamble describes the PANELS on the sheet, and the location panel went
 * with id-based attachment. A sentence narrating a panel that is not there would
 * be worse than silence. The place now lives where the producer already writes
 * it: in the clip prompt, in their own words. Measured on this rig the same day,
 * a place-only keyframe prompt scored identity_anchor 0.512 against 0.218 for a
 * person-naming one, so the words carry the place perfectly well.
 */

/**
 * The prompt a sheet-conditioned Shot submits, or null when its lane binds the
 * raw prompt. Composed from frozen project state only.
 */
/**
 * What the sheet half should say: WHAT THE PANELS ARE.
 *
 * The adapter card is explicit -- "the `Reference sheet:` text should describe the
 * panels present" -- and the sheet record already carries its own panel labels
 * ("Zero face", "Zero full body"), written when it was built from the cast. So
 * the sheet describes itself and nothing has to be typed.
 *
 * This replaces pasting the character's DESCRIPTION into that half, which was
 * wrong twice over. It is not what the card asks for; and a description is prose
 * that can DISAGREE with the art, in which case it wins -- on 2026-09-18 a stored
 * description gave Zero "a short upright crest" and "narrow slits" for eyes when
 * his art has long sweeping flame-hair and shaped eyes, and every render obeyed
 * the words. Characters carry no description now, and the art is the authority.
 *
 * Falls back to the character description only for a sheet with NO recorded
 * panels -- an upload, or one saved before panels were recorded -- where nothing
 * else knows what is on the page.
 */
export function frozenSheetPrompt(project: Project, shot: Shot, action: string): string {
  const labels = (shot.ingredientsReferenceSheet?.panels ?? [])
    .map((panel) => panel.label.trim())
    .filter((label) => label.length > 0);
  if (labels.length > 0) {
    return composeSheetPrompt({
      characterDescription: `the panels show ${joinPanelLabels(labels)}`,
      action,
    });
  }
  return composeSheetPrompt({
    characterDescription: sheetCastDescriptor(project, shot)?.description,
    // The guarded clip lane puts no items on the sheet, so it states none.
    action,
  });
}

/** "a, b and c" — read aloud by the model, so it is written as English. */
function joinPanelLabels(labels: readonly string[]): string {
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}
