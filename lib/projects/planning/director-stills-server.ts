import "server-only";
import { journeyPreviousInScene, landingStillOpeningChange } from "@/lib/continuity/plan";
import { parseStillDirection, type StillDirectionDraft, type StillReferenceView } from "@/lib/projects/artist-still-direction";
import { stillIdentityOptions } from "@/lib/projects/artist-still-direction-authority";
import {
  acceptStillDirection,
  observedStillDirectionSource,
  previewStillDirection,
  type StillDirectionDependencies,
} from "@/lib/projects/artist-still-direction-server";
import { listCharacters } from "@/lib/projects/character-store";
import { withShotSourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { STILL_ENGINES, stillEngineHardwareRefusal, stillEnginesOn, type StillEngine } from "@/lib/projects/still-engine";
import { getProjectReadOnly, updateShot } from "@/lib/projects/store";
import { storyboardPlannedLanding, type StoryboardPanelV1, type StoryboardPlannedLandingV1 } from "@/lib/projects/storyboard-board-types";
import { storyboardStaleSketchPanelIds } from "@/lib/projects/storyboard-panel-workflow-package-server";
import type { Project, Shot } from "@/lib/projects/types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { currentAcceptedPlanningArtifact, getPlanningArtifact, listPlanningArtifactsOfKind } from "./artifact-store";
import { storyboardPanelArtistEdited } from "./compose-panel";
import { parseDesignStyleV1, parsePlaceV1, parsePresenceV1, type PlaceV1 } from "./director-types";
import { composeDirectorLandingStillText, composeDirectorStillText, type DirectorStillDesign } from "./director-still";
import { directorLandingPairRefusal } from "./director-motion";
import { currentPlanningInputShas, planningReferenceShas } from "./sources-server";
import { describePlanningStaleReason, planningArtifactStaleness } from "./staleness";

/**
 * BIND THE DIRECTOR'S STILLS (ARTIST_DIRECTOR_DESIGN §7.6, S27): for each
 * built shot whose board panel the Director planned, the still direction is
 * drafted and accepted through the EXISTING preview and accept path -- the
 * same pair the artist's still panel and the bulk drafter use -- so a bound
 * direction is byte-identical to one a person produced by pressing Preview
 * and Accept on the same draft. It binds TEXT and the ordered images only;
 * rendering stays the existing labelled render routes. No GPU work, no media.
 *
 *   exactInstruction  `composeDirectorStillText`: the panel's words by form and
 *                     pronoun, the group finish, the frame's depth and rim
 *                     clause, the confirmed wardrobe last. NO "Use Image" line
 *                     (§8k; H13b is what would add one, and it has not run).
 *   composition       "drawing": the panel's own sketch, by its run and bytes.
 *   identities        by the panel's wardrobe view: the full body for a full or
 *                     back view, the source headshot for upper and hand.
 *   stillEngine       "flux2-klein-base", where this machine draws with it, or
 *                     the still model the artist chose for this bind
 *                     (`options.stillEngine`, e.g. the klein-base card
 *                     settings for the side-by-side).
 *
 * REFUSED, per shot and said why: no drawing yet, a drawing older than the
 * panel's words (it would bind a composition the words no longer describe),
 * a panel whose words or plan cannot compose a still. SKIPPED unless
 * confirmed: a panel a person edited (its words are the artist's, R7), and a
 * shot that already carries a DIFFERENT direction (someone may have written
 * it). A shot whose direction is already exactly this one is left alone, so
 * binding twice writes nothing the second time -- unless the artist NAMED a
 * still model for this bind and the shot draws with another, in which case only
 * its still model is set, under the same fence, and the outcome says so. With
 * no model named, an already-bound shot keeps whatever model a person chose.
 *
 * WARDROBE COMPOSES WITH AN ARTIST OR BIBLE-QUOTE ORIGIN ONLY, here and on
 * the panel. No reference sha is resolved for a wardrobe "confirmed against
 * the adopted reference" (D5's third door), so such a wardrobe is left out of
 * both until that confirmation has a writer; the presence's edit path takes
 * the artist's own words, which is how the one-shot's wardrobe enters.
 *
 * NOT `composeUnattendedStillInstruction`: that composes "Use Image 1 for the
 * composition, viewpoint, placement and pose." for any drawing, and the one
 * measured success on this lane (2026-09-24, shot 0) bound no composer line.
 * `tests/unattended-still-instruction-names-no-images.test.mjs` reads this file.
 *
 * A LANDING IS BOUND AS AN EDIT OF ITS OPENING (MEASURED_REFERENCE §8bw). A
 * panel whose plan records a landing binds, instead of the drawing:
 *
 *   exactInstruction  `composeLandingInstruction(plan.landing)`, and nothing
 *                     else: the change and what stays, no finish, no depth,
 *                     no wardrobe, no word about an image;
 *   composition       "landing": the accepted still of its OPENING -- the shot
 *                     built from the plan's slot before it, which must also
 *                     be the shot before it in its scene and planned in the
 *                     same place, facet, frame and presence
 *                     (`landingOpeningOf`) -- by that shot, the Run that drew
 *                     it and its bytes;
 *   identities        none: whoever is in the opening's still is in the edit,
 *                     and the preview holds the two shots to the same cast;
 *   stillEngine       the OPENING's still model where this machine draws with
 *                     it, so the edit runs on the model that drew the picture
 *                     it edits; otherwise the bind's own.
 *
 * It needs no drawing of its own. It is REFUSED, never drawn from its words
 * instead, while the opening has no still, or has one that is being drawn or
 * is itself out of date, and the refusal names the shot to render first
 * (`awaitingShotId`): a separately drawn landing is the measured dissolve.
 * The render batch binds a landing just before drawing its still, after its
 * opening's (`render-batch-server.ts`), so an unattended run needs no second
 * pass. A landing the Director bound from an EARLIER still of the same
 * opening, with the same words, is its own stale binding and is bound again
 * without confirmation; any other direction is still skipped unless confirmed.
 */

export interface DirectorStillBindOutcome {
  readonly shotId: string;
  readonly label: string;
  readonly outcome: "bound" | "already-bound" | "skipped" | "refused";
  readonly reason?: string;
  /** A landing refused until this shot (its opening) has an accepted, current still: render that one first. */
  readonly awaitingShotId?: string;
  /** Said, never refusing: the machine does not draw with klein base, a body view was not there. */
  readonly notes?: readonly string[];
}

export interface DirectorStillBindResult {
  readonly projectId: string;
  readonly bound: number;
  readonly alreadyBound: number;
  readonly skipped: number;
  readonly refused: number;
  readonly shots: readonly DirectorStillBindOutcome[];
}

export class DirectorStillBindError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "DirectorStillBindError";
    this.status = status;
  }
}

export interface DirectorStillBindOptions {
  /** Only these shots; absent is every built shot of a planned panel. */
  readonly shotIds?: readonly string[];
  /** Shots the artist confirmed: bind over their hand-edited panel, or over the direction they carry. */
  readonly confirmShotIds?: readonly string[];
  /**
   * The still model the artist chose for this bind. Absent is
   * `DIRECTOR_STILL_ENGINE` where this machine draws with it, exactly as
   * before. Named, it must be one this machine draws with, or nothing binds.
   */
  readonly stillEngine?: StillEngine;
}

export interface DirectorStillBindDependencies {
  readonly getProject: (projectId: string) => Promise<Project | null>;
  readonly staleSketchPanelIds: (project: Project) => Promise<readonly string[]>;
  readonly design: (projectId: string) => DirectorStillDesign;
  readonly names: () => Promise<readonly string[]>;
  /** Each character's adopted reference sha now: a wardrobe confirmed against it is the only proposed wardrobe the still carries (D5). */
  readonly referenceShas: () => Promise<Readonly<Record<string, string | null>>>;
  /** The preview and accept pair's own dependencies (tests hand in a project and image bytes). */
  readonly direction: Partial<StillDirectionDependencies>;
  readonly setStillEngine: (projectId: string, shotId: string, engine: StillEngine) => Promise<void>;
  /** Why this machine cannot draw with the engine, or null when it can. */
  readonly engineRefusal: (engine: StillEngine) => string | null;
  readonly maintenance: <T>(projectId: string, shotId: string, action: () => Promise<T>) => Promise<T>;
  /** Why the shots a panel was written from no longer match the design the still reads, or null. */
  readonly planOutOfDate: (project: Project, shotsArtifactId: string) => Promise<string | null>;
}

/* The design a still composes from: a change to any of these since the shots were written mixes two versions in one instruction. */
const STILL_DESIGN_KINDS = ["design.style", "design.presence", "design.place", "plan.sections"];

/**
 * THE STILL READS THE DESIGN ACCEPTED NOW, so it binds only a panel whose
 * shots were written from that design. After the artist re-chose the look or
 * edited a place, a panel's place was not found, its finish came out empty,
 * and old and new design met in one instruction (review 2026-09-24). A shots
 * version that is no longer accepted, or whose design inputs moved, is
 * refused with the step that fixes it. (The library record, `source.cast`, is
 * not part of what a still reads, so it does not count.)
 */
async function defaultPlanOutOfDate(project: Project, shotsArtifactId: string): Promise<string | null> {
  const artifact = getPlanningArtifact(shotsArtifactId);
  /* A panel planned before its artifact was stored under this id (a probe, a test) is judged by its words alone. */
  if (!artifact || artifact.projectId !== project.id) return null;
  if (artifact.status !== "accepted") {
    return "The shots this panel was written from are no longer the accepted version. Accept the section's shots again, then sketch and bind.";
  }
  const { reasons } = planningArtifactStaleness(artifact, await currentPlanningInputShas(project));
  const moved = reasons.filter((reason) => STILL_DESIGN_KINDS.some((kind) => reason.input.startsWith(`${kind}:`)));
  return moved.length
    ? `The design changed since this panel's shots were written (${moved.map(describePlanningStaleReason).join("; ")}). Run the section's shots again before binding its still.`
    : null;
}

export const DIRECTOR_STILL_ENGINE = "flux2-klein-base" as const;

function engineName(engine: StillEngine): string {
  return STILL_ENGINES.find((entry) => entry.id === engine)?.label ?? engine;
}

export interface DirectorStillEngineChoices {
  /** The still models this machine draws with, in the picker's order. Empty where it draws with none. */
  readonly engines: readonly { readonly id: StillEngine; readonly label: string; readonly hint: string }[];
  /** What a bind with no model named uses here, or null when this machine does not draw with it. */
  readonly defaultEngine: StillEngine | null;
}

/** The still models the bind can be asked for on this machine, and the one it uses when none is named. */
export function directorStillEngineChoices(hardwareProfileId: string | null | undefined = currentRuntimePolicy().id): DirectorStillEngineChoices {
  const offered = stillEnginesOn(hardwareProfileId);
  return {
    engines: STILL_ENGINES.filter((entry) => offered.includes(entry.id)).map(({ id, label, hint }) => ({ id, label, hint })),
    defaultEngine: offered.includes(DIRECTOR_STILL_ENGINE) ? DIRECTOR_STILL_ENGINE : null,
  };
}

/** The accepted design as the still reads it: presence, every accepted place, the style's palette groups. */
export function acceptedDirectorStillDesign(projectId: string): DirectorStillDesign {
  const accepted = (kind: string) => currentAcceptedPlanningArtifact(projectId, kind, "")?.content ?? null;
  const presence = parsePresenceV1(accepted("design.presence"));
  const style = parseDesignStyleV1(accepted("design.style"));
  const places: PlaceV1[] = listPlanningArtifactsOfKind(projectId, "design.place")
    .filter((artifact) => artifact.status === "accepted")
    .flatMap((artifact) => {
      const place = parsePlaceV1(artifact.content);
      return place.ok ? [place.value] : [];
    });
  return {
    presence: presence.ok ? presence.value : null,
    places,
    paletteGroups: style.ok ? style.value.paletteGroups : [],
  };
}

const DEFAULTS: DirectorStillBindDependencies = {
  getProject: getProjectReadOnly,
  staleSketchPanelIds: (project) => storyboardStaleSketchPanelIds(project, project.storyboardBoard ?? null),
  design: acceptedDirectorStillDesign,
  names: async () => (await listCharacters()).map((character) => character.name),
  referenceShas: planningReferenceShas,
  direction: {},
  setStillEngine: async (projectId, shotId, engine) => {
    await updateShot(projectId, shotId, { stillEngine: engine });
  },
  engineRefusal: (engine) => stillEngineHardwareRefusal(engine, currentRuntimePolicy().id),
  maintenance: (projectId, shotId, action) => withShotSourceMutationMaintenance(projectId, shotId, "Bind the Director's still", action),
  planOutOfDate: defaultPlanOutOfDate,
};

/** The identity view a panel's wardrobe asks for: the whole figure for full and back, the headshot otherwise. */
export function directorStillIdentityView(wardrobe: "upper" | "full" | "hand" | "back"): StillReferenceView {
  return wardrobe === "full" || wardrobe === "back" ? "body" : "source";
}

function sameDirection(existing: unknown, draft: StillDirectionDraft, panelId: string, runId: string): boolean {
  const accepted = parseStillDirection(existing);
  if (!accepted || accepted.exactInstruction !== draft.exactInstruction) return false;
  const composition = accepted.inputs.find((input) => input.role === "composition");
  if (composition?.origin.kind !== "drawing" || composition.origin.panelId !== panelId || composition.origin.runId !== runId) return false;
  const identities = accepted.inputs.flatMap((input) => (input.origin.kind === "character" ? [`${input.origin.characterId}:${input.origin.view}`] : []));
  const wanted = draft.identities.map((identity) => `${identity.characterId}:${identity.view}`);
  return identities.length === wanted.length && identities.every((entry, index) => entry === wanted[index]);
}

/** An accepted direction that is a landing of `opening` with these words and no identity: the Director's own landing binding. */
function landingBindingOf(existing: unknown, exactInstruction: string, opening: Pick<Shot, "id">): { readonly runId: string } | null {
  const accepted = parseStillDirection(existing);
  if (!accepted || accepted.exactInstruction !== exactInstruction) return null;
  const composition = accepted.inputs.find((input) => input.role === "composition");
  if (composition?.origin.kind !== "landing" || composition.origin.shotId !== opening.id) return null;
  if (accepted.inputs.some((input) => input.role === "identity")) return null;
  return { runId: composition.origin.runId };
}

/** The still a shot is drawing right now, which a landing must not bind to. */
function stillInFlight(shot: Pick<Shot, "status" | "stage">): boolean {
  return (shot.status === "queued" || shot.status === "rendering") && shot.stage === "keyframe";
}

/**
 * BIND A LANDING'S STILL: an edit of the opening's accepted still with the
 * one change (§8bw). See the module note for what it binds and refuses.
 */
async function bindLanding(
  projectId: string,
  shot: Shot,
  project: Project,
  panel: StoryboardPanelV1 & { readonly plan: NonNullable<StoryboardPanelV1["plan"]> },
  landing: StoryboardPlannedLandingV1,
  input: { readonly names: readonly string[]; readonly confirmed: boolean; readonly engine: StillEngine },
  deps: DirectorStillBindDependencies,
): Promise<DirectorStillBindOutcome> {
  const base = { shotId: shot.id, label: shot.label } as const;
  const outOfDate = await deps.planOutOfDate(project, panel.plan.artifactId);
  if (outOfDate) return { ...base, outcome: "refused", reason: outOfDate };
  const paired = landingOpeningOf(project, shot, panel.plan);
  if (!paired.ok) return { ...base, outcome: "refused", reason: paired.reason };
  const opening = paired.opening;
  /*
   * THE LANDING DRAWS WITH ITS OPENING'S STILL MODEL (review of 3efa35ef): the
   * edit package follows the model, and an edit on another model than the
   * picture it edits changes its look. Where this machine cannot draw with
   * the opening's model, the bind's own model is used, as before.
   */
  const engine = opening.stillEngine && deps.engineRefusal(opening.stillEngine) === null ? opening.stillEngine : input.engine;
  const awaiting = (reason: string): DirectorStillBindOutcome => ({ ...base, outcome: "refused", reason, awaitingShotId: opening.id });
  if (stillInFlight(opening)) {
    return awaiting(`This panel is a landing, an edit of the still of “${opening.label}”, which is being drawn now. Bind this one once that still has landed.`);
  }
  if (!opening.keyframe || !opening.keyframeRunId) {
    return awaiting(`This panel is a landing, an edit of the still of “${opening.label}”, which has no still drawn by a Run yet. Render that shot's still first, then bind this one.`);
  }
  const openingStale = landingStillOpeningChange(project, opening);
  if (openingStale) {
    return awaiting(`This panel is a landing, an edit of the still of “${opening.label}”, and that still is out of date: ${openingStale} Draw it again first, then bind this one.`);
  }
  const text = composeDirectorLandingStillText(landing, { names: input.names });
  if (!text.ok) return { ...base, outcome: "refused", reason: text.error };
  const draft: StillDirectionDraft = {
    version: 1,
    composition: { source: "landing", text: "" },
    identities: [],
    subjectText: "",
    treatment: { mode: "custom", text: "" },
    exactInstruction: text.text,
  };
  const own = landingBindingOf(shot.stillDirection, draft.exactInstruction, opening);
  if (own?.runId === opening.keyframeRunId) return { ...base, outcome: "already-bound" };
  if (shot.stillDirection && !own && !input.confirmed) {
    return { ...base, outcome: "skipped", reason: "This shot already carries a different still direction. Confirm it to replace that direction with the landing." };
  }
  const notes: string[] = [];
  try {
    await acceptDraft(projectId, shot.id, draft, engine, notes, deps);
  } catch (error) {
    return { ...base, outcome: "refused", reason: error instanceof Error ? error.message : "The landing's still direction could not be bound." };
  }
  return { ...base, outcome: "bound", ...(notes.length ? { notes } : {}) };
}

/**
 * WHICH SHOT A LANDING'S STILL EDITS: the one BUILT FROM ITS PLAN'S OPENING
 * (review of 3efa35ef). The plan pairs slot N+1 with slot N of the same
 * shots artifact; the shot before it in its scene (`journeyPreviousInScene`)
 * is only where that opening must also be. Judged by position alone, a shot
 * deleted or moved between them handed the landing somebody else's still,
 * and a derived landing would have edited a picture of another place, frame
 * or person. So the opening must be the shot built from the panel with the
 * same `artifactId` and the slot before, it must come right before the
 * landing in its scene, and the two plans must be an opening and its landing
 * (`directorLandingPairRefusal`: the same place and facet, the same frame,
 * the same presence). Anything else is refused, naming what differs.
 */
function landingOpeningOf(
  project: Project,
  shot: Shot,
  plan: NonNullable<StoryboardPanelV1["plan"]>,
): { readonly ok: true; readonly opening: Shot } | { readonly ok: false; readonly reason: string } {
  const panels = project.storyboardBoard?.panels ?? [];
  const openingPanel = plan.slot > 0
    ? panels.find((candidate) => candidate.plan?.artifactId === plan.artifactId && candidate.plan.slot === plan.slot - 1) ?? null
    : null;
  if (!openingPanel?.plan) {
    return { ok: false, reason: `This panel is a landing, an edit of the still of its opening (slot ${plan.slot - 1} of the same shots), and that panel is not on the board. Accept the section's shots again.` };
  }
  const opening = project.shots.find((candidate) => candidate.storyboardPanelId === openingPanel.id) ?? null;
  if (!opening) {
    return { ok: false, reason: "This panel is a landing, an edit of the still of its opening, and no shot has been built from the opening's panel. Build the shots from the board again." };
  }
  const previous = journeyPreviousInScene(project, shot);
  if (!previous) {
    return { ok: false, reason: `This panel is a landing, an edit of the still of “${opening.label}”, and its shot opens its scene. A landing comes right after its opening.` };
  }
  if (previous.id !== opening.id) {
    return { ok: false, reason: `This panel is a landing, an edit of the still of “${opening.label}”, and “${previous.label}” comes before it in its scene. Put the landing right after its opening.` };
  }
  const pair = directorLandingPairRefusal(openingPanel.plan, plan);
  if (pair) {
    return { ok: false, reason: `This panel is a landing of “${opening.label}”, and the two plans are not an opening and its landing: ${pair}` };
  }
  return { ok: true, opening };
}

/** Preview and accept one draft under the shot's own fence, then ask for klein base where this machine draws with it. */
async function acceptDraft(
  projectId: string,
  shotId: string,
  draft: StillDirectionDraft,
  engine: StillEngine,
  notes: string[],
  deps: DirectorStillBindDependencies,
): Promise<void> {
  await deps.maintenance(projectId, shotId, async () => {
    const current = await deps.getProject(projectId);
    const now = current?.shots.find((candidate) => candidate.id === shotId);
    if (!current || !now) throw new Error("The shot disappeared while binding.");
    /*
     * The proof as the preview reads it: a board place's newly kept angle,
     * which the read shows and acceptance freezes (2026-11-17), would
     * otherwise make the stored project's proof disagree with the preview's.
     */
    const { expected } = await observedStillDirectionSource(projectId, shotId, deps.direction);
    const { preview } = await previewStillDirection(projectId, shotId, { expected, draft }, deps.direction);
    await acceptStillDirection(projectId, shotId, { expected, draft, previewSha256: preview.previewSha256 }, deps.direction);
    if (now.stillEngine !== engine) {
      if (deps.engineRefusal(engine) === null) await deps.setStillEngine(projectId, shotId, engine);
      else notes.push(`This machine does not draw with ${engineName(engine)}, so the shot keeps its still model.`);
    }
  });
}

async function bindOne(
  projectId: string,
  shot: Shot,
  input: {
    readonly stale: ReadonlySet<string>;
    readonly design: DirectorStillDesign;
    readonly names: readonly string[];
    readonly referenceShas: Readonly<Record<string, string | null>>;
    readonly confirmed: boolean;
    readonly engine: StillEngine;
    /** The artist named the engine for this bind, rather than taking the Director's default. */
    readonly engineNamed: boolean;
  },
  deps: DirectorStillBindDependencies,
): Promise<DirectorStillBindOutcome> {
  const base = { shotId: shot.id, label: shot.label } as const;
  const project = await deps.getProject(projectId);
  const panel = project?.storyboardBoard?.panels.find((candidate) => candidate.id === shot.storyboardPanelId) ?? null;
  if (!project || !panel?.plan) return { ...base, outcome: "refused", reason: "This shot's panel was not planned by the Director." };
  if (shot.film || panel.film || panel.plan.timing === "frames") return { ...base, outcome: "refused", reason: FILM_STILL_REVIEW_REQUIRED };
  /*
   * A LANDING, while its words are the Director's: an edit of its opening's
   * still, never its own drawing. A panel a person edited is the artist's
   * again, and binds from its words below once confirmed, as any panel does.
   */
  const edited = storyboardPanelArtistEdited(panel);
  if (!edited && panel.plan.landing !== undefined && panel.plan.landing !== null) {
    const landing = storyboardPlannedLanding(panel.plan.landing);
    if (!landing) {
      return { ...base, outcome: "refused", reason: "This panel's landing is not well formed: it needs one change and at least one thing that stays." };
    }
    const current = project.shots.find((candidate) => candidate.id === shot.id) ?? shot;
    return bindLanding(projectId, current, project, { ...panel, plan: panel.plan }, landing, input, deps);
  }
  if (!panel.art) return { ...base, outcome: "refused", reason: "Its panel has no drawing yet. Sketch the board first." };
  if (input.stale.has(panel.id)) {
    return { ...base, outcome: "refused", reason: "Its panel's drawing is older than its words. Sketch the panel again before binding its still." };
  }
  if (edited && !input.confirmed) {
    return { ...base, outcome: "skipped", reason: "A person edited this panel's words. Confirm it to bind a still from them." };
  }
  const outOfDate = await deps.planOutOfDate(project, panel.plan.artifactId);
  if (outOfDate) return { ...base, outcome: "refused", reason: outOfDate };
  const text = composeDirectorStillText(panel, input.design, { names: input.names, referenceSha256ByCharacter: input.referenceShas });
  if (!text.ok) return { ...base, outcome: "refused", reason: text.error };

  const notes: string[] = [];
  /* The identity view by the panel's wardrobe; a view the reference lacks is refused by the preview, in its words. */
  const presence = panel.plan.presence;
  const cast = shot.castMemberIds ?? [];
  const wantedView = presence.kind === "cast" ? directorStillIdentityView(presence.wardrobe) : "source";
  /*
   * A WHOLE-FIGURE PANEL WITH NO ADOPTED FULL-BODY REFERENCE binds the
   * headshot and says so, rather than leaving the shot without a still: on
   * Love Has a Shape the lead's full-body image was an upload never adopted as
   * a reference, and 22 of 81 shots were refused (2026-09-25). The words carry
   * the whole figure and its full wardrobe either way. With no headshot either,
   * the preview's own refusal still comes back.
   */
  const available = stillIdentityOptions(project, shot);
  const identities = cast.map((characterId) => {
    const option = available.find((candidate) => candidate.characterId === characterId);
    const views = option?.views ?? [];
    if (wantedView !== "source" && !views.some((view) => view.view === wantedView) && views.some((view) => view.view === "source")) {
      notes.push(`${option?.name ?? characterId} has no adopted full-body reference, so this whole-figure still binds the headshot; the words carry the figure and its wardrobe. Adopt a full-body reference to bind it instead.`);
      return { characterId, view: "source" as StillReferenceView };
    }
    return { characterId, view: wantedView };
  });
  const draft: StillDirectionDraft = {
    version: 1,
    composition: { source: "drawing", text: "" },
    identities,
    subjectText: "",
    treatment: { mode: "custom", text: "" },
    exactInstruction: text.text,
  };
  if (sameDirection(shot.stillDirection, draft, panel.id, panel.art.runId)) {
    /* The same direction, asked for on a model the shot does not draw with: set only the model, under the shot's fence. */
    if (!input.engineNamed || shot.stillEngine === input.engine) return { ...base, outcome: "already-bound" };
    try {
      await deps.maintenance(projectId, shot.id, () => deps.setStillEngine(projectId, shot.id, input.engine));
    } catch (error) {
      return { ...base, outcome: "refused", reason: error instanceof Error ? error.message : "The still model could not be set." };
    }
    return { ...base, outcome: "already-bound", notes: [`Its direction was already bound; its still model is now ${engineName(input.engine)}.`] };
  }
  if (shot.stillDirection && !input.confirmed) {
    return { ...base, outcome: "skipped", reason: "This shot already carries a different still direction. Confirm it to replace that direction." };
  }
  try {
    await acceptDraft(projectId, shot.id, draft, input.engine, notes, deps);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The still direction could not be bound.";
    /* A body view the reference does not have yet is the one refusal worth a clearer word. */
    return {
      ...base,
      outcome: "refused",
      reason: /view is unavailable/i.test(message) && wantedView === "body"
        ? `${message} This panel shows the whole figure, so its still binds the full-body reference; adopt one first.`
        : message,
    };
  }
  return { ...base, outcome: "bound", ...(notes.length ? { notes } : {}) };
}

export const FILM_STILL_REVIEW_REQUIRED = "Film shots keep their recorded instruction draft. On Still, review the exact instruction and ordered images before accepting it.";

export async function bindDirectorStills(
  projectId: string,
  options: DirectorStillBindOptions = {},
  overrides: Partial<DirectorStillBindDependencies> = {},
): Promise<DirectorStillBindResult> {
  const deps: DirectorStillBindDependencies = { ...DEFAULTS, ...overrides };
  const engine: StillEngine = options.stillEngine ?? DIRECTOR_STILL_ENGINE;
  const engineNamed = options.stillEngine !== undefined;
  /* A model the artist named that this machine cannot draw with binds nothing: the picker offers only this machine's. */
  const refusal = engineNamed ? deps.engineRefusal(engine) : null;
  if (refusal) throw new DirectorStillBindError(refusal, 409);
  const project = await deps.getProject(projectId);
  if (!project) throw new DirectorStillBindError("That project is not in the library.", 404);
  const planned = new Set((project.storyboardBoard?.panels ?? []).filter((panel) => panel.plan).map((panel) => panel.id));
  const wanted = options.shotIds ? new Set(options.shotIds) : null;
  const shots = project.shots.filter((shot) => shot.storyboardPanelId && planned.has(shot.storyboardPanelId) && (!wanted || wanted.has(shot.id)));
  if (wanted) {
    const unknown = [...wanted].filter((id) => !shots.some((shot) => shot.id === id));
    if (unknown.length) throw new DirectorStillBindError(`Not a built shot of a planned panel: ${unknown.join(", ")}.`, 400);
  }
  const filmIds = new Set(shots.filter((shot) => {
    const panel = project.storyboardBoard?.panels.find((entry) => entry.id === shot.storyboardPanelId);
    return shot.film || panel?.film || panel?.plan?.timing === "frames";
  }).map((shot) => shot.id));
  // A Film-only request never consults the music design or previews/accepts images.
  const musicShots = shots.filter((shot) => !filmIds.has(shot.id));
  const stale = new Set(musicShots.length ? await deps.staleSketchPanelIds(project) : []);
  const design = musicShots.length ? deps.design(projectId) : null;
  const names = musicShots.length ? await deps.names() : [];
  const referenceShas = musicShots.length ? await deps.referenceShas() : {};
  const confirmed = new Set(options.confirmShotIds ?? []);
  const outcomes: DirectorStillBindOutcome[] = [];
  /* One shot at a time: each accept commits under that shot's own maintenance fence. */
  for (const shot of [...shots].sort((a, b) => a.index - b.index)) {
    if (filmIds.has(shot.id)) outcomes.push({ shotId: shot.id, label: shot.label, outcome: "refused", reason: FILM_STILL_REVIEW_REQUIRED });
    else outcomes.push(await bindOne(projectId, shot, { stale, design: design!, names, referenceShas, confirmed: confirmed.has(shot.id), engine, engineNamed }, deps));
  }
  const count = (outcome: DirectorStillBindOutcome["outcome"]) => outcomes.filter((entry) => entry.outcome === outcome).length;
  return {
    projectId,
    bound: count("bound"),
    alreadyBound: count("already-bound"),
    skipped: count("skipped"),
    refused: count("refused"),
    shots: outcomes,
  };
}
