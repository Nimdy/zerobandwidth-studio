/**
 * THE AI OPERATIONS IN THE CUT (spec §4.4 and §8 P7). What each gesture on the cut would do, read before any press: the
 * bridge on a cut, a landing picture for a clip, slow motion, the clip effects, a new or longer take of the whole shot,
 * and every pick re-rendered at master size. Pure and client-safe: it decides nothing about a render, writes nothing and
 * composes no instruction a model reads. Each reading names the exact requests its one press would send, every one to an
 * owner that already exists (the shot's settings PATCH, the per-shot render admission `shots/render-all`, the clip effect
 * admission, the still direction's preview and acceptance), and its refusals in the artist's words.
 *
 * Every result is a NEW TAKE of its shot. Nothing here edits the cut: a take reaches the cut only through the reviewed
 * "Newer take" batch (`editTakeUpdates`), and a still or a clip it replaces stays in the shot's takes.
 *
 * WHAT IS LISTED AND NOT BUILT. Range Retake from a range on the cut is not built (`EDIT_AI_UNAVAILABLE`); since 2026-12-08
 * its lane is (a stretch of a shot's take, pictures only, components/shot-retake-take.tsx), so the row names that and the
 * whole-shot take as the working alternatives and carries no press. Extend is built (2026-12-06): the new-take popover offers "Make this
 * shot longer" (components/shot-extend-take.tsx, lib/projects/shot-extend-take-server.ts), a longer take beside the shot
 * that the artist uses. An arbitrary first and last frame, video-to-video and the Lab's upscaler are not shown at all.
 */
import {
  LTX_BRIDGE_PACKAGE_ID,
  LTX_SPEED_PACKAGE_ID,
  ltxMotionConfigurationForPackage,
  ltxPackageLane,
  resolveLtxPackageId,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import { LTX25_EXTEND_PACKAGE_ID } from "@/lib/comfy/ltx25-extend-package";
import { LTX25_RETAKE_PACKAGE_ID } from "@/lib/comfy/ltx25-retake-package";
import { bridgeClipLandingChange, journeyNextInScene, landingStillOpeningChange } from "@/lib/continuity/plan";
import { CLIP_EFFECTS, type ClipEffect, type ClipEffectId } from "./clip-effects";
import { applyEditSequenceCommand, planEditSequence, type EditPlanEntry, type EditSequence, type EditSequenceCommand, type EditSequencePlan } from "./edit-sequence";
import { editSpineTrackId } from "./edit-sequence-updates";
import { LTX_RENDER_BUDGETS, ltxPackageForBudget, resolveLtxRenderBudget } from "./ltx-render-budget";
import { directorLandingPlan, directorLaneRefusal, directorOwnedShotFields, directorRenderedPresence } from "./planning/director-motion";
import { applyAdvisories, COMPOSITION_RULES, SUBJECT_MOTION_RULES, type PromptAdvisory } from "./prompt-advisories";
import { shotPlannedLanding } from "./render-batch-plan";
import { storyboardPlannedLanding, storyboardTrustedPanelPlan } from "./storyboard-board-types";
import type { Project, Shot } from "./types";
import { shotNumber, shotNumberLabel } from "./shot-number";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";

export type EditAiOperationId = "bridge" | "land" | "slow-motion" | "effects" | "new-take" | "quality";

/** What the readings read from the project: its shots, its board's panels (whose plans own some shots' lanes) and its defaults. */
export type EditAiProject = Pick<Project, "id" | "shots" | "storyboardBoard" | "ltxPackageId" | "ltxRenderBudgetId">;

export interface EditAiContext {
  readonly project: EditAiProject;
  readonly sequence: EditSequence;
  readonly plan: EditSequencePlan;
  /** This machine's hardware profile; undefined while it is being read, null where the server did not say. */
  readonly hostProfileId: string | null | undefined;
  /** The planned panels whose words a person edited, by the server's hash (the board's GET). Their shots are the artist's. */
  readonly handEditedPanelIds: readonly string[];
}

/** One request a press sends, exactly: the tests hold these bodies, and the popover sends them in this order. */
export type EditAiRequest =
  | { readonly kind: "patch-shot"; readonly shotId: string; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: "render"; readonly phase: "clips" | "keyframes"; readonly shotIds: readonly string[] };

/** "04", a shot's number as the cut and the board say it: its place among `shots` (`shotNumber`), never its stored key. */
export const editShotNumber = (shot: Pick<Shot, "id" | "index">, shots: readonly Pick<Shot, "id" | "index">[]) => shotNumberLabel(shotNumber(shot, shots));
const shotName = (shot: Pick<Shot, "id" | "index" | "label">, shots: readonly Pick<Shot, "id" | "index">[]) => `${editShotNumber(shot, shots)} · ${shot.label}`;
const sceneOf = (shot: Pick<Shot, "sceneNumber">) => shot.sceneNumber ?? 0;
const sceneWords = (shot: Pick<Shot, "sceneNumber">) => (shot.sceneNumber ? `Scene ${shot.sceneNumber}` : "no scene");

/** The words a clip of this shot binds, exactly as admission reads them (`resolvedLtxMotionPrompt`). */
export function editAiMotionWords(shot: Pick<Shot, "prompt" | "motionPrompt">): string {
  return shot.motionPrompt?.trim() ? shot.motionPrompt : shot.prompt;
}

/* ─────────────────────────────── the cut's spine ─────────────────────────────── */

export interface EditAiSpineClip {
  readonly entry: EditPlanEntry;
  readonly shot: Shot | null;
  /** The cut plays the shot's own take (its clip and the Run behind it), not an earlier one. */
  readonly ownTake: boolean;
}

/** A picture clip on the spine, with its shot. Null for a clip on another track: AI operations act on the spine's shots. */
export function editAiSpineClip(context: Pick<EditAiContext, "project" | "sequence" | "plan">, instanceId: string): EditAiSpineClip | null {
  const spine = editSpineTrackId(context.sequence);
  const entry = context.plan.tracks.find((row) => row.track.id === spine)?.entries.find((row) => row.instance.id === instanceId);
  if (!entry) return null;
  const shot = entry.source.shotId ? context.project.shots.find((row) => row.id === entry.source.shotId) ?? null : null;
  const ownTake = !!shot?.clip && entry.source.clipRunId === (shot.clipRunId ?? null)
    && entry.source.ref.filename === shot.clip.filename && entry.source.ref.subfolder === shot.clip.subfolder;
  return { entry, shot, ownTake };
}

/** The spine clip that meets this one's tail at a cut, or null. */
export function editAiIncoming(context: Pick<EditAiContext, "sequence" | "plan">, instanceId: string): EditPlanEntry | null {
  const spine = editSpineTrackId(context.sequence);
  const entries = context.plan.tracks.find((row) => row.track.id === spine)?.entries ?? [];
  const at = entries.findIndex((row) => row.instance.id === instanceId);
  const next = at >= 0 ? entries[at + 1] : undefined;
  return next && next.startFrame === entries[at].endFrame ? next : null;
}

/* ─────────────────────────────── the shot's lane ─────────────────────────────── */

export interface EditAiLane {
  /** The lane the shot renders on now. */
  readonly current: LtxPackageId;
  /** It is already the lane the operation needs. */
  readonly already: boolean;
  /** What the press writes to the shot first (its settings PATCH), or null when it renders as it stands. */
  readonly patch: Readonly<Record<string, unknown>> | null;
  /** Why the press is not offered; null when it is. */
  readonly refusal: string | null;
}

const HOST_PENDING = "Reading which machine this is…";

/** Whether this shot's Director plan owns its lane (its panel's plan names one and the words are still the Director's). */
function directorOwnsLane(context: Pick<EditAiContext, "project" | "handEditedPanelIds">, shot: Shot, ltxPackageId: string): boolean {
  const edited = new Set(context.handEditedPanelIds);
  return directorOwnedShotFields({
    shot,
    panels: context.project.storyboardBoard?.panels ?? [],
    patch: { ltxPackageId },
    artistEdited: (panel) => edited.has((panel as { readonly id?: string }).id ?? ""),
  }).length > 0;
}

/**
 * THE LANE A NEW TAKE NEEDS, and what pinning it costs: nothing when the shot already renders on it; else one PATCH of the
 * shot's own lane, which the popover says before the press and which stays set after it. Refused where this machine does
 * not run the lane (`workflow-hosts.json`, never substituted) and where the Director's plan owns the shot's lane.
 */
export function editAiLane(context: Pick<EditAiContext, "project" | "hostProfileId" | "handEditedPanelIds">, shot: Shot, lane: LtxPackageId, what: string): EditAiLane {
  const current = resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: context.project.ltxPackageId });
  const already = ltxPackageLane(current) === lane;
  if (context.hostProfileId === undefined) return { current, already, patch: null, refusal: HOST_PENDING };
  const host = workflowPackagesHostRefusal(what, [lane], context.hostProfileId);
  if (host) return { current, already, patch: null, refusal: `${host} Nothing else is offered in its place.` };
  if (!already && directorOwnsLane(context, shot, lane)) {
    return { current, already, patch: null, refusal: `${shotName(shot, context.project.shots)} renders on the lane the Director planned for it from its board panel. Plan it as ${what.toLowerCase()} on the Board (or edit the panel's words, which makes it yours) and refresh the shots; the cut cannot change the plan's lane.` };
  }
  return { current, already, patch: already ? null : { ltxPackageId: lane }, refusal: null };
}

/** Why this shot cannot render a new clip now, or null. */
function shotClipRefusal(shot: Shot, shots: readonly Shot[]): string | null {
  if (shot.status === "queued" || shot.status === "rendering") return `${shotName(shot, shots)} is rendering now. Its new take can be asked for when that one lands.`;
  if (!shot.keyframe) return `${shotName(shot, shots)} has no still to open on. Draw its still first.`;
  return null;
}

/* ─────────────────────────────── the bridge and Land on… ─────────────────────────────── */

/** How continuous a bridge between two pictures comes out (MEASURED_REFERENCE §8bw). */
export type EditBridgeContinuity =
  /** The landing's still is an edit of the opening's: the take transforms in place. */
  | { readonly kind: "landing-edit"; readonly words: string }
  /** The plan records one view of one place at two framings: the take travels from one to the other (§8bq, §8at). */
  | { readonly kind: "same-view"; readonly words: string }
  /** Separately drawn pictures: everything that differs arrives as a hard cut or a dissolve. */
  | { readonly kind: "cut-or-dissolve"; readonly words: string };

export interface EditBridgeReading {
  readonly mode: "bridge" | "land";
  /** The shot the take is rendered for: it opens on its own still. */
  readonly from: Shot | null;
  /** The shot whose still it lands on: the next shot of its scene in the plan (`journeyNextInScene`). */
  readonly to: Shot | null;
  /** The shot the cut plays after this one, at this cut (the bridge gesture only). */
  readonly incoming: Shot | null;
  /** No press at all, and why. */
  readonly refusal: string | null;
  readonly continuity: EditBridgeContinuity | null;
  readonly lane: EditAiLane | null;
  /** The words the take binds: the shot's own motion words, verbatim. Nothing is added to them. */
  readonly words: string;
  readonly advisories: readonly PromptAdvisory[];
  /** What the cut already holds of a bridge from this shot, said plainly; null when there is none. */
  readonly adopted: string | null;
  /** Things the cut does to the landing that the artist should know before pressing. */
  readonly notes: readonly string[];
  /** The landing-still path, when the bridge would cut or dissolve: offered, or why not. */
  readonly landingEdit: { readonly offered: boolean; readonly refusal: string | null } | null;
  readonly lengthSeconds: number | null;
  readonly requests: readonly EditAiRequest[];
}

/** When a bridge travels continuously and when it does not (MEASURED_REFERENCE §8bw); the Director's camera answer says it too (`film-limits.ts`). */
export const EDIT_BRIDGE_CONTINUITY = "A bridge interpolates only what differs between its two pictures, so between separately drawn pictures everything else arrives as a hard cut or a dissolve. It is continuous when the landing is an edit of the opening, or the same view reframed.";

/** Why a bridge's words matter more than usual: the landing picture sets the move; a camera move in the words fights it. */
const BRIDGE_CAMERA_MESSAGE = "A bridge carries no camera words: the landing picture sets how far the view travels (it was measured with none). A move written here fights the picture. Say what happens; leave the camera out.";

function bridgeContinuity(context: Pick<EditAiContext, "project" | "handEditedPanelIds">, from: Shot, to: Shot): EditBridgeContinuity {
  const opening = to.keyframeOpening;
  const landingLive = !!opening && !!to.keyframeRunId && opening.keyframeRunId === to.keyframeRunId;
  if (landingLive && opening!.shotId === from.id) {
    const stale = landingStillOpeningChange(context.project, to);
    if (!stale) return { kind: "landing-edit", words: `${editShotNumber(to, context.project.shots)}'s still is an edit of ${editShotNumber(from, context.project.shots)}'s, so the take changes only what the edit changed and transforms in place.` };
    return { kind: "cut-or-dissolve", words: `${stale} Until then a bridge between them carries every other difference as a dissolve.` };
  }
  const edited = context.handEditedPanelIds;
  const panels = context.project.storyboardBoard?.panels ?? [];
  const panelFrom = panels.find((panel) => panel.id === from.storyboardPanelId);
  const panelTo = panels.find((panel) => panel.id === to.storyboardPanelId);
  const planFrom = panelFrom ? storyboardTrustedPanelPlan(panelFrom, edited) : null;
  const next = panelFrom && panelTo ? directorLandingPlan(panelFrom, panelTo, edited) : null;
  if (planFrom && next) {
    if (storyboardPlannedLanding(next.landing)) {
      return { kind: "cut-or-dissolve", words: `${editShotNumber(to, context.project.shots)} is planned as an edit of ${editShotNumber(from, context.project.shots)}'s still, but its still was not drawn as one. Draw ${editShotNumber(to, context.project.shots)}'s still again on Still and the bridge transforms in place; drawn separately, everything that differs arrives as a cut or a dissolve.` };
    }
    const refusal = directorLaneRefusal("bridge", { ...planFrom, presence: directorRenderedPresence(panelFrom!, planFrom) }, next);
    if (refusal === null) return { kind: "same-view", words: `The plan records ${editShotNumber(from, context.project.shots)} and ${editShotNumber(to, context.project.shots)} as one view of one place at two framings, so the take travels from one framing to the other, landing on ${editShotNumber(to, context.project.shots)}'s still.` };
    return { kind: "cut-or-dissolve", words: `${refusal} Between these two pictures a bridge comes out as a hard cut or a dissolve.` };
  }
  return { kind: "cut-or-dissolve", words: `${editShotNumber(to, context.project.shots)}'s still was drawn separately from ${editShotNumber(from, context.project.shots)}'s. ${EDIT_BRIDGE_CONTINUITY}` };
}

/**
 * THE BRIDGE ON A CUT, AND "LAND ON…" FOR A CLIP (spec §4.4): one take of the outgoing shot on `ltx25-i2v-bridge`, opening
 * on its own still and ending exactly on the still of the next shot of its scene (`journeySuccessor`, the lane's only end
 * frame). The only magnitude control: the picture sets how far the view travels; direction stays in words. Same scene
 * only, Spark only, and offered as continuous only where the landing is an edit of the opening or the plan's same view
 * reframed; otherwise the reading says it will cut or dissolve and offers the dissolve or the landing-still path.
 */
export function editBridgeReading(context: EditAiContext, instanceId: string, mode: "bridge" | "land"): EditBridgeReading {
  const clip = editAiSpineClip(context, instanceId);
  const from = clip?.shot ?? null;
  const incomingEntry = mode === "bridge" ? editAiIncoming(context, instanceId) : null;
  const incoming = incomingEntry?.source.shotId ? context.project.shots.find((shot) => shot.id === incomingEntry.source.shotId) ?? null : null;
  const to = from ? journeyNextInScene(context.project, from) : null;
  const words = from ? editAiMotionWords(from) : "";
  const base = { mode, from, to, incoming, words, advisories: [] as PromptAdvisory[], adopted: null, notes: [] as string[], landingEdit: null, lengthSeconds: from?.durationSeconds ?? null, requests: [] as EditAiRequest[] };
  const refuse = (refusal: string, continuity: EditBridgeContinuity | null = null): EditBridgeReading => ({ ...base, refusal, continuity, lane: null });
  if (!clip) return refuse("A bridge is made from a shot's take on the picture track. Choose a clip on V1.");
  if (!from) return refuse("This clip is not a shot's take (an upload or a sound), so there is no still to open on and no next shot to land on.");
  if (mode === "bridge") {
    if (!incomingEntry) return refuse(`Nothing meets ${editShotNumber(from, context.project.shots)}'s tail on the picture track, so there is no cut to bridge here.`);
    if (!incoming) return refuse(`The clip after ${editShotNumber(from, context.project.shots)} is not a shot's take, so there is no still to land on.`);
    if (sceneOf(incoming) !== sceneOf(from)) {
      return refuse(`A bridge works within one scene. ${editShotNumber(from, context.project.shots)} is in ${sceneWords(from)} and ${editShotNumber(incoming, context.project.shots)} in ${sceneWords(incoming)}: a scene boundary is a hard cut and is never bridged. A dissolve is a cut's choice in "Into this clip".`);
    }
  }
  if (!to) return refuse(`${shotName(from, context.project.shots)} is the last shot of ${sceneWords(from)}, so there is nothing to land on: the bridge ends on the still of the next shot in the same scene.`);
  if (mode === "bridge" && incoming && incoming.id !== to.id) {
    return refuse(`The bridge from ${editShotNumber(from, context.project.shots)} lands on the next shot of its scene in the plan, ${shotName(to, context.project.shots)}. This cut plays ${shotName(incoming, context.project.shots)} after it, so a bridge here would end on a picture the cut does not show.`);
  }
  if (!to.keyframe) return refuse(`${shotName(to, context.project.shots)} has no still yet. The bridge ends exactly on it: draw it first.`);
  const busy = shotClipRefusal(from, context.project.shots);
  if (busy) return refuse(busy);
  const lane = editAiLane(context, from, LTX_BRIDGE_PACKAGE_ID, "A bridge");
  const continuity = bridgeContinuity(context, from, to);
  const notes: string[] = [];
  if (incomingEntry && incomingEntry.instance.inFrame > 0) {
    notes.push(`The cut starts ${editShotNumber(to, context.project.shots)} ${incomingEntry.instance.inFrame} frames into its take. The bridge lands on ${editShotNumber(to, context.project.shots)}'s first frame, so set its In back to the start for the join to be seamless.`);
  }
  if (clip.entry.instance.outFrame < clip.entry.source.frameCount) {
    notes.push(`The cut ends ${editShotNumber(from, context.project.shots)} before its take's last frame. The landing is the new take's final frame: keep its Out at the end when the take comes in.`);
  }
  if (!clip.ownTake) notes.push(`The cut plays an earlier take of ${editShotNumber(from, context.project.shots)} than the shot's own; the new take opens on ${editShotNumber(from, context.project.shots)}'s current still.`);
  const camera = applyAdvisories(words, SUBJECT_MOTION_RULES).map((advisory) => advisory.code === "camera-elsewhere" ? { ...advisory, message: BRIDGE_CAMERA_MESSAGE } : advisory);
  const landing = from.clipLanding && from.clip && from.clipRunId && from.clipLanding.clipRunId === from.clipRunId ? from.clipLanding : null;
  const stale = landing ? bridgeClipLandingChange(context.project, from) : null;
  /* A bridge onto the landing as it stands, on the same lane and seed, would draw the same take again. */
  const current = !!landing && stale === null && lane.already;
  const adopted = !landing ? null : stale ?? `${editShotNumber(from, context.project.shots)}'s take is already a bridge onto ${editShotNumber(to, context.project.shots)}'s still as it stands: the same seed and settings draw the same take again. For another, use New take… (a fresh seed).`;
  const landingEdit = continuity.kind !== "cut-or-dissolve" ? null
    : shotPlannedLanding(context.project, to) ? { offered: false, refusal: `${shotName(to, context.project.shots)} is the Director's landing: its still is bound as an edit of ${editShotNumber(from, context.project.shots)}'s from its plan, on Still.` }
      : !from.keyframeRunId ? { offered: false, refusal: `${editShotNumber(from, context.project.shots)}'s still has no Run behind it (an upload), and a landing edits a still a Run drew.` }
        : to.status === "queued" || to.status === "rendering" ? { offered: false, refusal: `${shotName(to, context.project.shots)} is rendering now.` }
          : { offered: true, refusal: null };
  /* No bridge press where it would cut or dissolve: the popover offers the dissolve and the landing-still path instead. */
  const requests: EditAiRequest[] = lane.refusal || current || continuity.kind === "cut-or-dissolve" ? [] : [
    ...(lane.patch ? [{ kind: "patch-shot" as const, shotId: from.id, body: lane.patch }] : []),
    { kind: "render" as const, phase: "clips" as const, shotIds: [from.id] },
  ];
  return { ...base, refusal: lane.refusal, continuity, lane, advisories: camera, adopted, notes, landingEdit, requests };
}

/* ─────────────────────────────── the landing still ─────────────────────────────── */

/**
 * THE LANDING-STILL PATH, from the bridge popover: the next shot's still direction becomes the artist's exact words
 * with the opening's accepted still as its composition (`composition.source: "landing"`), previewed and accepted through
 * the still direction's own route, then drawn by the per-shot admission. The instruction is the artist's text, verbatim;
 * nothing is composed or prepended. No identity reference: a landing carries its cast in the picture it edits.
 */
export function editLandingDraft(instruction: string) {
  return {
    version: 1 as const,
    composition: { source: "landing" as const, text: instruction },
    identities: [] as const,
    subjectText: "",
    treatment: { mode: "custom" as const, text: "" },
    exactInstruction: instruction,
  };
}

/** What a landing instruction is held to before its preview: the composition advisories (the picture-making rules). */
export function editLandingAdvisories(instruction: string): PromptAdvisory[] {
  return applyAdvisories(instruction, COMPOSITION_RULES);
}

/** The event's measured form, when the words do not say what the opening is NOW; null when they do. */
export function editLandingFormNote(instruction: string): string | null {
  return instruction.trim() && !/(?<![\p{L}])now(?![\p{L}])/iu.test(instruction)
    ? "Say what the opening is NOW: \"<the thing> is now <its new state>\", then what stays: \"… stay exactly as they are\". Every measured landing edit was written that way, 24 of 24."
    : null;
}

/* ─────────────────────────────── slow motion ─────────────────────────────── */

/** The lane's own speed: what binds when the shot names none. The only value with a render behind it (§8bn). */
export const EDIT_SLOW_MOTION_DEFAULT_SPEED = 0.2;

export interface EditSlowMotionReading {
  readonly shot: Shot | null;
  readonly refusal: string | null;
  readonly lane: EditAiLane | null;
  readonly speed: number;
  readonly speedWords: string;
  readonly words: string;
  readonly warnings: readonly string[];
  readonly notes: readonly string[];
  readonly lengthSeconds: number | null;
  readonly requests: readonly EditAiRequest[];
}

/**
 * SLOW MOTION AS A NEW TAKE (spec §4.4): the shot on `ltx25-i2v-speed`, Spark only. The take keeps its length and plays at
 * normal speed while the action slows; the speed the shot already names binds (the lane's 0.2 when none), measured as
 * roughly half speed, not a fifth (§8bn). The retime in the cut repeats frames and needs no GPU; this is the smooth one.
 */
export function editSlowMotionReading(context: EditAiContext, instanceId: string): EditSlowMotionReading {
  const clip = editAiSpineClip(context, instanceId), shot = clip?.shot ?? null;
  const speed = shot?.ltxSpeed ?? EDIT_SLOW_MOTION_DEFAULT_SPEED;
  const speedWords = `speed ${speed}${shot?.ltxSpeed == null ? " (the lane's own value)" : " (this shot's)"} · measured: 0.2 renders roughly half speed, not a fifth, and 1.0 is real time`;
  const words = shot ? editAiMotionWords(shot) : "";
  const base = { shot, speed, speedWords, words, warnings: [] as string[], notes: [] as string[], lengthSeconds: shot?.durationSeconds ?? null, requests: [] as EditAiRequest[] };
  if (!clip || !shot) return { ...base, refusal: "Slow motion makes a new take of a shot. Choose a shot's clip on the picture track.", lane: null };
  const busy = shotClipRefusal(shot, context.project.shots);
  if (busy) return { ...base, refusal: busy, lane: null };
  const lane = editAiLane(context, shot, LTX_SPEED_PACKAGE_ID, "Slow motion");
  const warnings: string[] = [];
  if (!(shot.castMemberIds?.length)) warnings.push("Nobody is cast in this shot. Slow motion was measured slowing a person's action; with nobody in shot it is unmeasured.");
  if (/\bslow[- ]?mo(?:tion)?\b|\bin slow\b|\bspeed\b|\bslowed\b/i.test(words)) warnings.push("The words talk about speed. The lane's trained value slows the take; speed words are not part of it, and on a person \"slowly\" reads as slow motion of its own. Say what happens, not how fast.");
  const notes = clip.ownTake ? [] : [`The cut plays an earlier take of ${editShotNumber(shot, context.project.shots)} than the shot's own; the new take opens on ${editShotNumber(shot, context.project.shots)}'s current still.`];
  const requests: EditAiRequest[] = lane.refusal ? [] : [
    ...(lane.patch ? [{ kind: "patch-shot" as const, shotId: shot.id, body: lane.patch }] : []),
    { kind: "render" as const, phase: "clips" as const, shotIds: [shot.id] },
  ];
  return { ...base, refusal: lane.refusal, lane, warnings, notes, requests };
}

/* ─────────────────────────────── clip effects ─────────────────────────────── */

/** The one thing Upscale ×2 cannot do, said before the press (spec §9.5). */
export const EDIT_UPSCALE_LIMIT = "Upscale ×2 tops out at a 1088 short side: it reads the clip at half the size it draws, so it cannot make a clip larger than 1088 on its short side, and a take already rendered at master size gains nothing from it.";

export interface EditEffectsReading {
  readonly shot: Shot | null;
  readonly refusal: string | null;
  /** The effects this machine runs, in the table's order. */
  readonly offered: readonly ClipEffect[];
  /** The words an effect's draft starts from: the shot's own. */
  readonly scene: string;
  readonly notes: readonly string[];
  readonly lengthSeconds: number | null;
}

/**
 * THE SEVEN CLIP EFFECTS (spec §4.4) on the shot's own take, through `shots/[shotId]/clip-effects`. Each makes a candidate
 * beside the shot that becomes its take only when the artist uses it, and only then is it offered to the cut as a newer
 * take. Spark only: `effectsHere` is what the machine answered (`GET /api/clip-effects`); undefined while it is read.
 */
export function editEffectsReading(context: Pick<EditAiContext, "project" | "sequence" | "plan">, instanceId: string, effectsHere: readonly ClipEffectId[] | undefined): EditEffectsReading {
  const clip = editAiSpineClip(context, instanceId), shot = clip?.shot ?? null;
  const scene = shot ? (shot.motionPrompt?.trim() || shot.prompt.trim()) : "";
  const offered = CLIP_EFFECTS.filter((effect) => effectsHere?.includes(effect.id));
  const base = { shot, offered, scene, notes: [] as string[], lengthSeconds: shot?.durationSeconds ?? null };
  if (!clip || !shot) return { ...base, refusal: "An effect regenerates a shot's take. Choose a shot's clip on the picture track." };
  if (!shot.clip) return { ...base, refusal: `${shotName(shot, context.project.shots)} has no take of its own to work on.` };
  if (effectsHere === undefined) return { ...base, refusal: HOST_PENDING };
  if (!offered.length) return { ...base, refusal: "The clip effects run on the DGX Spark only, and this machine runs none of them." };
  const notes = clip.ownTake ? [] : [`An effect works on ${editShotNumber(shot, context.project.shots)}'s own take (${shot.clipRunId ? `Run ${shot.clipRunId.slice(0, 8)}` : "no receipt"}), not the earlier take the cut plays.`];
  return { ...base, refusal: null, notes };
}

/* ─────────────────────────────── a new take, or a longer one ─────────────────────────────── */

export interface EditNewTakeReading {
  readonly shot: Shot | null;
  readonly refusal: string | null;
  readonly words: string;
  readonly lengthSeconds: number | null;
  /** The longest take LTX 2.5 makes (20 s, `LTX25_MAX_SECONDS`); the Spark has rendered one that long (§8dw). */
  readonly longest: number;
  /** Why a longer take cannot be asked for here, or null. */
  readonly longerRefusal: string | null;
  readonly notes: readonly string[];
}

/**
 * A NEW TAKE OF THE WHOLE SHOT: the whole shot again with a new seed, or again at a longer length (up to 20 s, the
 * model's own limit and the shot route's bound, `LTX25_MAX_SECONDS`; it was 16.04 s, the 5090's longest measured take,
 * until the Spark rendered a 20 s take on the shot lane, MEASURED_REFERENCE §8dw). Both through the shot's settings
 * PATCH and the per-shot admission; both are new takes. Holding the last frame is free and needs no GPU
 * (`editHoldCommands`); carrying the take itself on is the popover's "Make this shot longer".
 */
export function editNewTakeReading(context: Pick<EditAiContext, "project" | "sequence" | "plan" | "handEditedPanelIds">, instanceId: string): EditNewTakeReading {
  const clip = editAiSpineClip(context, instanceId), shot = clip?.shot ?? null;
  const base = { shot, words: shot ? editAiMotionWords(shot) : "", lengthSeconds: shot?.durationSeconds ?? null, longest: LTX25_MAX_SECONDS, notes: [] as string[] };
  if (!clip || !shot) return { ...base, refusal: "A new take is made for a shot. Choose a shot's clip on the picture track.", longerRefusal: null };
  const busy = shotClipRefusal(shot, context.project.shots);
  if (busy) return { ...base, refusal: busy, longerRefusal: null };
  const edited = new Set(context.handEditedPanelIds);
  const lengthOwned = directorOwnedShotFields({ shot, panels: context.project.storyboardBoard?.panels ?? [], patch: { durationSeconds: shot.durationSeconds + 1 },
    artistEdited: (panel) => edited.has((panel as { readonly id?: string }).id ?? "") }).length > 0;
  const longerRefusal = lengthOwned ? `${shotName(shot, context.project.shots)}'s length is planned by the Director from its board panel; change it there and refresh the shots.`
    : shot.durationSeconds >= LTX25_MAX_SECONDS ? `${shotName(shot, context.project.shots)} is already ${shot.durationSeconds.toFixed(2)} s, the longest take LTX 2.5 makes.` : null;
  return { ...base, refusal: null, longerRefusal, notes: clip.ownTake ? [] : [`The cut plays an earlier take of ${editShotNumber(shot, context.project.shots)}; the new take opens on ${editShotNumber(shot, context.project.shots)}'s current still.`] };
}

/**
 * The requests for a new take: a fresh CLIP seed (said in the popover before the press), then the shot's own admission.
 * It is `motionSeed`, never `seed`: `seed` is the still's, and a change to it pins the clip's seed at its old value
 * (`withPinnedMotionSeed`), so the "new" take rendered with the seed of the one it replaced.
 */
export function editNewTakeRequests(shotId: string, seed: number, seconds?: number): EditAiRequest[] {
  return [
    { kind: "patch-shot", shotId, body: { motionSeed: seed, ...(seconds === undefined ? {} : { durationSeconds: seconds }) } },
    { kind: "render", phase: "clips", shotIds: [shotId] },
  ];
}

/**
 * HOLD THE LAST FRAME ON THE SPINE (free): the clip's picture holds `frames` more output frames, and what follows it on the
 * spine (with each one's linked sound) moves on by as much, as a ripple does. Moved from the last to the first so no step
 * collides; checked by applying each command. Its own sound stops at Out, as a hold's always does.
 */
export function editHoldCommands(sequence: EditSequence, instanceId: string, frames: number): EditSequenceCommand[] {
  const plan = planEditSequence(sequence), spine = editSpineTrackId(sequence);
  const entries = plan.tracks.find((row) => row.track.id === spine)?.entries ?? [];
  const head = entries.find((entry) => entry.instance.id === instanceId);
  if (!head || !Number.isSafeInteger(frames) || frames <= 0) return [];
  const later = entries.filter((entry) => entry.startFrame >= head.endFrame).map((entry) => entry.instance);
  const ids = new Set(later.map((instance) => instance.id));
  const groups = new Set(later.flatMap((instance) => instance.linkedId ? [instance.linkedId] : []));
  const moving = sequence.instances.filter((instance) => ids.has(instance.id) || (!!instance.linkedId && groups.has(instance.linkedId) && instance.trackId !== spine))
    .sort((a, b) => b.startFrame - a.startFrame || a.id.localeCompare(b.id));
  const commands: EditSequenceCommand[] = [
    ...moving.map((instance): EditSequenceCommand => ({ kind: "move", instanceId: instance.id, startFrame: instance.startFrame + frames })),
    { kind: "update", instanceId, patch: { holdFrames: head.instance.holdFrames + frames } },
  ];
  commands.reduce((value, command) => applyEditSequenceCommand(value, command), sequence);
  return commands;
}

/* ─────────────────────────────── render the cut at quality ─────────────────────────────── */

export interface EditQualityRow {
  readonly shot: Shot;
  /** The size and lane the shot renders at now. */
  readonly now: string;
  readonly atMaster: boolean;
  /** What the press writes to the shot first; null when nothing needs writing. */
  readonly patch: Readonly<Record<string, unknown>> | null;
  /** What the patch changes, in words, when it changes the lane as well as the size. */
  readonly laneChange: string | null;
  readonly refusal: string | null;
  readonly notes: readonly string[];
}

export interface EditQualityPlan {
  readonly master: string;
  readonly rows: readonly EditQualityRow[];
  /** The rows the press renders by default: the picks below master size that can render. */
  readonly offered: readonly string[];
}

/**
 * RENDER THE CUT AT QUALITY (spec §4.4): every pick the cut plays on its spine, once per shot, re-rendered at master size
 * (`upscaled-2x`, the existing render budget the two-stage graph renders at) as a new take of its shot. A shot already set
 * to master size is listed and left out: the same seed and the same settings would draw the same take. A lane that cannot
 * render at master size is moved to its two-stage twin by the budget's own rule (`ltxPackageForBudget`), and the popover
 * says so per shot before the press; a shot the Director's plan owns the lane of is refused instead.
 */
export function editQualityPlan(context: EditAiContext): EditQualityPlan {
  const spine = editSpineTrackId(context.sequence);
  const entries = context.plan.tracks.find((row) => row.track.id === spine)?.entries ?? [];
  const masterBudget = LTX_RENDER_BUDGETS["upscaled-2x"];
  const master = `master size (${masterBudget.label}, ${masterBudget.example.replace(" x ", " × ")} on a 16:9 shot)`;
  const seen = new Set<string>(), rows: EditQualityRow[] = [];
  for (const entry of entries) {
    const shot = entry.source.shotId ? context.project.shots.find((row) => row.id === entry.source.shotId) : undefined;
    if (!shot || seen.has(shot.id)) continue;
    seen.add(shot.id);
    const budget = resolveLtxRenderBudget({ pinnedBudgetId: shot.ltxRenderBudgetId, projectBudgetId: context.project.ltxRenderBudgetId });
    const lane = resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: context.project.ltxPackageId });
    const upscaled = ltxMotionConfigurationForPackage(lane)?.outputSize === "upscaled";
    const now = `${budget.label}${upscaled ? "" : " · a lane that samples at its size"}`;
    const atMaster = budget.id === "upscaled-2x" && upscaled;
    const ownTake = entry.source.clipRunId === (shot.clipRunId ?? null) && !!shot.clip && entry.source.ref.filename === shot.clip.filename;
    const notes = ownTake ? [] : [`The cut plays an earlier take; this renders ${editShotNumber(shot, context.project.shots)}'s current still and words.`];
    let patch: Record<string, unknown> | null = null, laneChange: string | null = null, refusal: string | null = shotClipRefusal(shot, context.project.shots);
    if (!atMaster && !refusal) {
      try {
        const required = ltxPackageForBudget({ budgetTargetPixels: masterBudget.targetPixels, resolvedPackageId: lane });
        patch = { ltxRenderBudgetId: "upscaled-2x", ...(required ? { ltxPackageId: required } : {}) };
        if (required) {
          laneChange = `moves from ${lane} to ${required}, its two-stage twin: the only lanes that render at master size`;
          if (context.hostProfileId === undefined) refusal = HOST_PENDING;
          else refusal = workflowPackagesHostRefusal(`${editShotNumber(shot, context.project.shots)} at master size`, [required], context.hostProfileId)
            ?? (directorOwnsLane(context, shot, required) ? `${shotName(shot, context.project.shots)}'s lane is the Director's plan; change it on the Board.` : null);
        }
      } catch (cause) {
        refusal = cause instanceof Error ? cause.message : "This lane has no master size.";
      }
    }
    rows.push({ shot, now, atMaster, patch, laneChange, refusal, notes });
  }
  return { master, rows, offered: rows.filter((row) => !row.atMaster && !row.refusal).map((row) => row.shot.id) };
}

/** The requests for the chosen picks: each one's settings first, then ONE admission for them all, in the cut's order. */
export function editQualityRequests(plan: EditQualityPlan, chosen: readonly string[]): EditAiRequest[] {
  const rows = plan.rows.filter((row) => chosen.includes(row.shot.id) && !row.atMaster && !row.refusal);
  if (!rows.length) return [];
  return [
    ...rows.flatMap((row): EditAiRequest[] => row.patch ? [{ kind: "patch-shot", shotId: row.shot.id, body: row.patch }] : []),
    { kind: "render", phase: "clips", shotIds: rows.map((row) => row.shot.id) },
  ];
}

/* ─────────────────────────────── listed, not built ─────────────────────────────── */

export interface EditAiUnavailable {
  readonly id: "range-retake";
  readonly label: string;
  readonly why: string;
  /** The working alternative, in words; the popover offers its press beside it. */
  readonly instead: string;
}

/**
 * NOT IN THE PRODUCT, AND SAID SO (spec §4.4). Range Retake as a gesture on the cut (a range marked on the timeline) is
 * not built, and no press is offered here. Its lane is, since 2026-12-08: "Retake a stretch" on a shot's own take
 * (`ltx25-retake`, lib/projects/shot-retake-take-server.ts), pictures only because the Lab measured its sound modes
 * running about 20 ms early, with the words changing the action only when the stretch runs to the take's end. So the
 * row names that panel as the working alternative; it leaves this list when the editor mounts the panel. Extend left
 * this list on 2026-12-06, when "Make this shot longer" was built. An arbitrary first and last frame, video-to-video and
 * the Lab's upscaler are not listed at all.
 */
export const EDIT_AI_UNAVAILABLE: readonly EditAiUnavailable[] = Object.freeze([
  {
    id: "range-retake",
    label: "Range Retake",
    why: "Marking a stretch on the cut to retake it is not built here. Not in the product.",
    instead: "Retake a stretch on the shot's own take (DGX Spark, pictures only), or a new take of the whole shot",
  },
]);

/** What a take is, by the lane its Run names: for the newer-take review and the take's label. */
export function editAiTakeKind(packageId: string | null | undefined): string | null {
  if (!packageId) return null;
  const effect = CLIP_EFFECTS.find((row) => packageId === row.packageId || packageId === `${row.packageId}-crf12`);
  if (effect) return effect.label;
  if (packageId === LTX_BRIDGE_PACKAGE_ID || packageId === `${LTX_BRIDGE_PACKAGE_ID}-crf12`) return "a bridge";
  if (packageId === LTX_SPEED_PACKAGE_ID || packageId === `${LTX_SPEED_PACKAGE_ID}-crf12`) return "slow motion";
  if (packageId === LTX25_EXTEND_PACKAGE_ID) return "a longer take";
  if (packageId === LTX25_RETAKE_PACKAGE_ID) return "a retaken stretch";
  return null;
}
