/**
 * WHAT THE DIRECTOR CAN START, AND WHAT IT CANNOT (director-architecture U5, 2026-11-23).
 *
 * The Director's conversational model starts nothing. Every operation the
 * conversation can start is a closed command, parsed from the artist's own
 * explicit words or sent by a displayed control, BEFORE the model is called,
 * and executed by the existing owner with its own consent, budget and
 * admission checks. Until this file the model was never told which those were:
 * the capability text used on every current project named none of them, so it
 * could not say accurately what the artist can ask for, and a request for
 * something no command does (lip-sync, adapter training) reached the 4B with
 * nothing to stop it promising it.
 *
 * The catalogue is keyed by `DirectorConversationCommand["kind"]`, the union
 * the route's parsers return, and `satisfies` makes the compiler refuse a
 * missing or an invented kind: a new command cannot be added without its entry
 * here. `tests/director-operation-catalogue.test.mjs` derives the same kind
 * list independently from the type union with the TypeScript checker. The
 * model reads `directorOperationCatalogueText()`; the route answers an
 * explicit request for an unsupported operation with
 * `directorUnsupportedOperationReply()`, without the model, and only after
 * every closed parser has declined the exact text; and `fact-claims.ts`
 * withholds a reply that claims to perform one.
 *
 * This is a description, never an execution path: nothing here parses a
 * command, grants consent or reaches a render.
 */
import type { DirectorConversationCommand } from "./conversation-types";
import { DIRECTOR_ROUTE_MAX_CHARS, directorQuestionRoute, directorRouteObjectRecord, directorRouteObjectSide, type DirectorQuestionRouteContext } from "./question-route";
import { ltxMotionCapabilitiesOn } from "@/lib/comfy/ltx-package-selection";
import { studioCapability } from "@/lib/studio/kernel/capability";
import { FIRST_PARTY_PROFILE_IDS, currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { EDIT_ASPECTS } from "@/lib/projects/edit-export";
import { FILM_COMPLETION_OWNER_WORDS, filmCompletionOwnerWords } from "@/lib/projects/project-cut-state";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { LAB_MODES, type LabLatentCeiling } from "@/lib/lab/lab-modes";
import { labModeOffers } from "@/lib/lab/lab-package-bindings";
import { LAB_UPSCALE_MASTER_VIDEO, labUpscaleLtxEngine } from "@/lib/lab/lab-upscale-engines";
import { shotExtendHostRefusal } from "@/lib/projects/shot-extend-take";
import { shotRetakeHostRefusal } from "@/lib/projects/shot-retake-take";

export type DirectorOperationKind = DirectorConversationCommand["kind"];

export type DirectorOperationFamily =
  | "planning" | "story" | "assets" | "motion" | "production" | "film intake" | "character references"
  | "board" | "still direction" | "cut" | "quality review" | "edit sequence";

export interface DirectorOperation {
  readonly family: DirectorOperationFamily;
  /**
   * One typed phrasing the family's own parser accepts as THIS kind, checked by
   * the catalogue test; null where the operation is sent by a displayed control
   * or its words need state no example can stand in for.
   */
  readonly example: string | null;
  /** What must be current or displayed before the example is accepted; null when nothing is. */
  readonly needs: string | null;
  /** The command authorizes or starts generation; the existing owner checks host eligibility and admission when it runs. */
  readonly generation: boolean;
}

const op = (family: DirectorOperationFamily, generation = false, example: string | null = null, needs: string | null = null): DirectorOperation =>
  Object.freeze({ family, example, needs, generation });

export const DIRECTOR_OPERATIONS = Object.freeze({
  "continue-text-planning": op("planning", false, "Develop the three Film directions from these accepted Film Notes.", "the current accepted Film Notes question"),
  "accept-notes": op("planning", false, "Accept the Film Notes.", "the current Film Notes question"),
  "accept-planning": op("planning", false, "Accept this proposal.", "the current planning proposal"),
  "choose-pitch": op("planning", false, "Choose pitch B.", "the current Film Pitches question"),
  "request-correction": op("planning", false, "Revise the scene timing so the winter scene runs longer.", "the current planning question"),
  "select-location": op("planning", false, "Reuse the location Stone Farmhouse.", "the current location question naming that place"),
  "create-location": op("planning", false, "Create a new location.", "the current location question"),
  "authorize-proofs": op("planning", true, "Authorize A and B proofs with at most 6 new images.", "the current Film Notes or Pitches question"),
  "cancel-proofs": op("planning"),
  "continue-from-look": op("planning"),
  /* Three new looks and their pictures: its press draws images, so it is a generation operation with a fixed budget. */
  "new-looks": op("planning", true),
  "propose-story": op("story", false, "Propose a story for this film."),
  "revise-story": op("story", false, "Revise this story so the ending is warmer.", "the current story proposal"),
  "adopt-story": op("story", false, "Adopt this story.", "the current story proposal"),
  "start-film-planning": op("story", false, "Start film planning."),
  "create-film": op("story", false, "Create a new film project named Winter Road lasting 45 seconds."),
  "prepare-assets": op("assets"),
  "authorize-asset-candidates": op("assets", true),
  "authorize-asset-batch": op("assets", true),
  "pick-asset-candidate": op("assets"),
  "make-asset-official": op("assets"),
  "cancel-asset-candidates": op("assets"),
  "carry-forward-asset-cast": op("assets"),
  "draw-asset-variant": op("assets", true),
  "animate-asset-variant": op("assets", true),
  "pick-asset-variant": op("assets"),
  "make-asset-variant-official": op("assets"),
  "save-motion-candidate": op("motion", false, "Save this motion instruction.", "the current motion proposal for the selected Shot"),
  "preview-literal-motion": op("motion", false, "Preview the motion for Shot 2 using these exact action words: \"She walks to the gate.\" and these exact framing words: \"The view holds steady.\""),
  "authorize-production-clip": op("production", true),
  "authorize-production-stills": op("production", true),
  "extend-generation-budget": op("production", true),
  "render-authorized-still": op("production", true),
  "record-image-verdict": op("production"),
  "record-clip-verdict": op("production"),
  "correct-clip-review-attribution": op("production"),
  /* A read: it answers with the Editor's own card for the shots (`multishot-commands.ts`); only that card's press queues the take. */
  "shoot-shots-as-one-take": op("production", false, "Shoot shots 1 and 2 as one take."),
  "configure-film-intake": op("film intake", false, "Make this a 60-second film with exactly two new characters."),
  "inspect-character-references": op("character references"),
  "reuse-character-source-full-body": op("character references"),
  "prepare-character-reference": op("character references"),
  "authorize-character-reference": op("character references", true),
  "review-character-reference": op("character references"),
  "adopt-character-reference": op("character references"),
  "review-board-production": op("board"),
  "approve-build-board-production": op("board"),
  "authorize-board-panel-sketch": op("board", true),
  "edit-board-panel-words": op("board"),
  "accept-board-picture-edit": op("board"),
  "preview-still-direction": op("still direction", false, "Show me Shot 2's exact opening still instruction."),
  "save-still-direction": op("still direction", false, "Save this exact opening instruction.", "the displayed still review"),
  "review-cut": op("cut", false, "Show me the cut."),
  "enable-exact-cut": op("cut", false, "Use this exact cut.", "the displayed cut review"),
  "trim-exact-take": op("cut"),
  "export-exact-cut": op("cut", false, "Export this exact cut.", "the displayed cut review, already in use"),
  "review-project-quality": op("quality review", false, "Review the film for quality."),
  "apply-edit-sequence-review": op("edit sequence", false, "Apply this edit.", "the displayed edit proposal"),
} satisfies Record<DirectorOperationKind, DirectorOperation>);

export const DIRECTOR_OPERATION_KINDS = Object.freeze(Object.keys(DIRECTOR_OPERATIONS) as DirectorOperationKind[]);

/** An operation's name in the artist's words: its kind, unhyphenated. */
export function directorOperationName(kind: DirectorOperationKind): string {
  return kind.replace(/-/g, " ");
}

function familiesInOrder(): readonly DirectorOperationFamily[] {
  return [...new Set(DIRECTOR_OPERATION_KINDS.map(kind => DIRECTOR_OPERATIONS[kind].family))];
}

/**
 * THE UNSUPPORTED OPERATIONS THE CONVERSATION RECOGNISES BY NAME. A closed list,
 * not inference: each is something no command kind above does, named the way an
 * artist asks for it. Where the app itself stands on it is read from that
 * capability's owner when one records it, and otherwise stated as the code that
 * owns it behaves, so the reply never claims more than the app does.
 */
export type DirectorUnsupportedOperationId = "lip-sync" | "inpainting" | "pose-transfer" | "adapter-training"
  | "music-generation" | "export-4k" | "lab-retake" | "lab-extend";

/** The closing sentence of every fixed reply: said only where it is true, and never by a model (`fact-claims.ts` system-voice). */
export const DIRECTOR_NO_MODEL_SENTENCE = "Nothing was started or saved, and no model was asked.";

/**
 * What a status reads besides its owner's defaults. Tests may name the host and the Upscale tool's window ceiling;
 * absent, the running host's policy and `LAB_MODES.upscale.latentCeiling` are read.
 */
export interface DirectorUnsupportedStatusContext {
  readonly hardwareProfileId?: string;
  readonly upscaleCeiling?: LabLatentCeiling;
}

interface UnsupportedOperation {
  readonly id: DirectorUnsupportedOperationId;
  /** The noun phrase the reply names it by. */
  readonly label: string;
  /** Names the capability in the artist's words. */
  readonly pattern: RegExp;
  /** Where the app stands on it, outside this conversation; empty claims nothing. */
  readonly status: (context: DirectorUnsupportedStatusContext) => string;
  /** The operations nearest to what was asked. */
  readonly closest: readonly DirectorOperationKind[];
  /**
   * Whether the Studio has it anywhere outside this conversation, read from the same owner as `status`
   * (cap-workflow-claim): false means no stage, approval or request anywhere leads to it.
   */
  readonly elsewhere: () => boolean;
  /**
   * What the operation is about, wider than a request for it ("Can the music swell at the end?" asks for no music to be
   * made, but is about music, which no operation makes); absent, its `pattern`. Read only to keep a question about it from
   * being given another area's operations as its route (`operation-areas.ts`), never to answer for the model.
   */
  readonly topic?: RegExp;
}

/* The audio-to-video lane on any first-party host: the Line panel lip-syncs a spoken line wherever that lane runs. */
const lineLaneSomewhere = () => FIRST_PARTY_PROFILE_IDS.some(profile => ltxMotionCapabilitiesOn(profile).includes("audio-to-video"));
/* A paused capability is nowhere while its owner pauses it. */
const notPaused = (pausedId: string) => () => !studioCapability().paused.some(row => row.id === pausedId);

/* A paused capability's own record (`lib/studio/kernel/capability.ts`), under this entry's name. */
const pausedStatus = (label: string, pausedId: string) => () => {
  const paused = studioCapability().paused.find(row => row.id === pausedId);
  return paused ? `${label} is paused in this Studio: ${paused.reason} What would bring it back: ${paused.returnsWhen}` : "";
};

const UNSUPPORTED: readonly UnsupportedOperation[] = Object.freeze([
  /*
   * Not the deleted WAN lip-sync lane the capability kernel still pauses: a Shot's
   * spoken line is lip-synced today on the audio-to-video lane, from the shot card
   * (`lib/projects/voice-line-server.ts`), where this machine runs that lane.
   */
  { id: "lip-sync", label: "Lip-sync", pattern: /\blip[\s-]?sync(?:s|ing|ed)?\b|\bsync\s+(?:her|his|their|the)\s+(?:lips|mouth)\b/i,
    status: context => `A Shot can speak a Voice Library line, lip-synced, from its shot card's Line panel on a machine that runs the audio-to-video lane; `
      + `${ltxMotionCapabilitiesOn(hostOf(context)).includes("audio-to-video") ? "this one does" : "this one does not"}. `
      + "A Shot whose lane the Director planned from its board panel refuses a line until that panel's plan or words change.",
    closest: ["preview-literal-motion", "save-motion-candidate", "authorize-production-clip"], elsewhere: lineLaneSomewhere },
  { id: "inpainting", label: "Inpainting", pattern: /\bin[\s-]?paint(?:s|ing|ed)?\b|\bmasked\s+(?:edit|fill|repaint)\b/i,
    status: pausedStatus("Inpainting", "effects"), closest: ["preview-still-direction", "save-still-direction", "edit-board-panel-words"], elsewhere: notPaused("effects") },
  { id: "pose-transfer", label: "Pose transfer", pattern: /\bpose[\s-]?transfer\b|\btransfer\s+(?:the|her|his|their|a)\s+pose\b/i,
    status: pausedStatus("Pose transfer", "effects"), closest: ["preview-still-direction", "preview-literal-motion"], elsewhere: notPaused("effects") },
  { id: "adapter-training", label: "Adapter training",
    pattern: /\b(?:train|fine[\s-]?tune|re[\s-]?train)(?:s|ing|ed)?\b[^.!?\n]{0,60}\b(?:lora|adapter|model|checkpoint|character|her|him|them)\b|\blora\s+training\b|\b(?:lora|adapter)\b[^.!?\n]{0,30}\btrain(?:ing|ed)?\b/i,
    status: () => "Adapter training is started from the Generation Lab's Train tab (Tools, R&D), never from this conversation.",
    closest: ["prepare-character-reference", "authorize-character-reference", "adopt-character-reference"], elsewhere: () => true },
  /*
   * THE EVALUATION'S OWN CAPABILITY ASKS (Director evaluation 2026-11-23, K1-K5: none of the five answered correctly).
   * Each status is read from the code that owns it, never retyped. Never the verb "make" for music: "make the song
   * quieter" is the cut's business, not a request to compose one.
   */
  /* The music is the verb's own object: up to three words between, none of them opening a clause or a phrase of its own
     ("create shots that match the song", "write a scene where she hums a song" and "produce a version of shot 3 that
     follows the song's chorus" ask for pictures, and a music video's asks name its song all the time; review, 2026-11-23). */
  { id: "music-generation", label: "Music generation",
    pattern: /\b(?:generat(?:e|es|ed|ing)|compos(?:e|es|ed|ing)|creat(?:e|es|ed|ing)|writ(?:e|es|ing)|wrote|written|produc(?:e|es|ed|ing)|scor(?:e|es|ed|ing))\s+(?:(?!(?:that|which|who|whom|where|when|while|to|for|with|of|from|by|on|in|at|into|over|under|so|as|like|than|and|or|but|matching|following)\b)[\w'’-]+\s+){0,3}(?:music|soundtrack|score|melody|melodies|tunes?|songs?)(?![\w-])(?!\s+videos?\b)|\bmusic\s+generation\b/i,
    status: () => "Nothing in this Studio composes music. Music you already have can be imported into the cut in the Editor, which changes no planning, "
      + "or attached as the project's song from the radio shelf or an upload."
      /* The Film planning gate itself (`film-sources.ts`): a visual piece with a song is not planned as a Film. */
      + (filmPlanningApplies({ kind: "visual", song: {} }) ? "" : " On a Film, attaching a song makes the piece one cut to its song: its planning becomes the music stages instead of the Film's."),
    closest: [], elsewhere: () => false, topic: /\b(?:music|soundtrack|score|melod(?:y|ies)|songs?|tunes?)\b/i },
  { id: "export-4k", label: "4K export", pattern: /\b(?:4k|2160p|uhd|ultra[\s-]?hd)\b/i,
    status: context => {
      /* The Upscale tool's own LTX row (`lab-upscale-engines.ts`): its host offer, its refusal, and whether its window ceiling is measured. */
      const ltx = labUpscaleLtxEngine(true, hostOf(context), context.upscaleCeiling ?? LAB_MODES.upscale.latentCeiling!);
      const ltxWords = !ltx.available ? `this machine does not run it (${ltx.refusal})`
        : ltx.unmeasured ? "this machine runs it, but its window ceiling is unmeasured, so only its first window runs; a whole clip is not admitted"
        : "this machine runs it, and a longer clip is cut into windows that fit its measured ceiling";
      return `The Editor exports at ${EDIT_ASPECTS.map(row => `${row.width}x${row.height} (${row.label})`).join(", ")}; none of them is 4K. `
        + "A 4K copy of an export or of a shot's clip is made in the Generation Lab's Upscale tool, which changes neither the source nor the shot. "
        + `Its ${LAB_UPSCALE_MASTER_VIDEO.label} engine resamples to 4K and invents no detail; the tool refuses it where this machine's ffmpeg has no 10-bit encoder. `
        + `Its ${ltx.label} engine regenerates the clip at twice the size and invents detail; ${ltxWords}. `
        + "Whether a given source is admitted is shown in the Upscale tool before anything runs.";
    },
    closest: ["export-exact-cut", "review-cut"], elsewhere: () => "upscale" in LAB_MODES },
  { id: "lab-retake", label: "Lab retake",
    pattern: /\blab\s+retake\b|\bretak(?:e|es|ing)\b[^.!?\n]{0,40}\b(?:middle|part|stretch|section|portion|seconds?|frames?)\b/i,
    status: context => labModeStatus("retake", hostOf(context)), closest: ["authorize-production-clip", "request-correction"], elsewhere: () => "retake" in LAB_MODES },
  { id: "lab-extend", label: "Lab extend",
    pattern: /\blab\s+extend\b|\b(?:extend|lengthen)(?:s|ed|ing)?\b[^.!?\n]{0,40}\b(?:clips?|takes?)\b|\bmake\b[^.!?\n]{0,40}\b(?:clips?|takes?)\b[^.!?\n]{0,40}\blonger\b/i,
    status: context => labModeStatus("extend", hostOf(context)), closest: ["authorize-production-clip", "request-correction"], elsewhere: () => "extend" in LAB_MODES },
]);

function hostOf(context: DirectorUnsupportedStatusContext): string {
  return context.hardwareProfileId ?? currentRuntimePolicy().id;
}

/* A Lab mode's own label and its engines' host offer (`labModeOffers`), and the one thing no operation does: bring its result back. */
function labModeStatus(mode: "retake" | "extend", hardwareProfileId: string): string {
  const offer = labModeOffers(hardwareProfileId).find(row => row.mode === mode)!;
  const here = offer.engines.filter(engine => engine.offeredHere);
  const engines = here.length ? `this machine runs it (${here.map(engine => engine.label).join("; ")})`
    : `this machine does not run it (${offer.engines.map(engine => engine.refusal ?? `${engine.label} is not offered here`).join("; ")})`;
  return `${LAB_MODES[mode].label} is a Generation Lab mode, run on one clip in the Lab; ${engines}. `
    + "Its result stays a Lab Run: no operation in this conversation brings a Lab result into a Film shot."
    /* A shot's own take is carried on by the shot's own press (lib/projects/shot-extend-take.ts), never by the Director. */
    + (mode === "extend" && !shotExtendHostRefusal(hardwareProfileId)
      ? " A shot's own take can be made longer on this machine without the Lab: the shot's Motion step and its take stack in the Editor offer “Make this shot longer”, which you press; it makes a new take beside the old one."
      : "")
    /* And a stretch of it is retaken by the shot's own press (lib/projects/shot-retake-take.ts), never by the Director. */
    + (mode === "retake" && !shotRetakeHostRefusal(hardwareProfileId)
      ? " A stretch of a shot's own take can be retaken on this machine without the Lab: Fix shot N in the Edit step, the shot's Motion step and its take stack in the Editor offer “Retake a stretch”, which you press; it plays the take so you pick the stretch on it, and makes a new take beside the old one, pictures only."
      : "");
}

/** The unsupported operations' ids, in the catalogue's order: what the awareness contract lists (`awareness.ts`). */
export const DIRECTOR_UNSUPPORTED_OPERATION_IDS: readonly DirectorUnsupportedOperationId[] = Object.freeze(UNSUPPORTED.map(entry => entry.id));

/** Whether the Studio has an unsupported operation anywhere outside this conversation, and its label (cap-workflow-claim). */
export function directorUnsupportedOperationElsewhere(id: DirectorUnsupportedOperationId): { readonly label: string; readonly elsewhere: boolean } {
  const entry = UNSUPPORTED.find(row => row.id === id)!;
  return { label: entry.label, elsewhere: entry.elsewhere() };
}

/** Every unsupported operation a text is about (its topic, else its own pattern), in catalogue order. */
export function directorUnsupportedOperationTopics(text: string): readonly DirectorUnsupportedOperationId[] {
  return UNSUPPORTED.filter(entry => (entry.topic ?? entry.pattern).test(text)).map(entry => entry.id);
}

/** Every unsupported operation a text names, in catalogue order. */
export function directorUnsupportedOperationsNamed(text: string): readonly DirectorUnsupportedOperationId[] {
  return UNSUPPORTED.filter(entry => entry.pattern.test(text)).map(entry => entry.id);
}

/*
 * A REQUEST, not a mention: the message opens by asking for something to be
 * done ("add", "please apply", "can you train", "I want you to sync"), and no
 * negation stands before the verb. A question about whether the app can do one
 * of these is answered the same way, from its asked span
 * (`directorUnsupportedOperationQuestion` below), never by the model: the
 * evaluation's K1 ("Can you export this film in 4K?"), K1b, K4 ("Can you
 * generate music for this film?"), K5 and K5b reached the records router or the
 * model, and none of the five was answered correctly (2026-11-23). "Would X
 * help, look or work" stays a creative question for the model. "Export" and
 * "upscale" open a request too: "Export this exact cut in 4K" matched no closed
 * parser (the cut's export takes the bare sentence only) and reached the model,
 * whose reply checks have no export verb (review, 2026-11-23).
 */
const REQUEST = /^\s*(?:(?:ok(?:ay)?|now|so|then)[,\s]+)?(?:(?:please|kindly)\s+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|(?:i|we)\s+(?:want|need|would\s+like|['’]d\s+like)\s+(?:you\s+)?to\s+|let['’]?s\s+|go\s+ahead\s+and\s+)?(?:add|apply|do|make|run|start|train|fine[\s-]?tune|re[\s-]?train|generate|render|create|sync|lip[\s-]?sync|in[\s-]?paint|transfer|swap|put|give|use|export|upscale)\b/i;

/*
 * Where the request's own words end (review, 2026-11-23). An operation named
 * after a clause break, a reason, a condition or an avoidance is mentioned, not
 * asked for: "Make a close-up so the lip-sync reads", "Use a wide instead of
 * lip-sync" and "Render Shot 3 again; the lip-sync drifted" ask for something
 * else, and the first version answered all three with the fixed refusal and no
 * model. The same rule as `fact-claims.ts`: the operation has to be the verb's
 * own object.
 */
const REQUEST_ENDS = /[,;:()]|\s[-–—]\s|\b(?:so|because|since|while|when|whenever|after|before|until|unless|if|but|though|although|instead|rather|without|except|besides|not|no|avoid\w*|in\s+place\s+of)\b/i;

/*
 * A 4K THING ALREADY NAMED IS NOT A 4K EXPORT ASKED FOR (step-2 review leftover): "Can you make the 4K version brighter?"
 * got the 4K export reply. A definite 4K version, copy, master or export ("the 4K version") is something the artist
 * refers to; a 4K export is asked for only when the span exports, upscales or renders it, or asks for one ("a 4K master",
 * "in 4K"). The ask then reaches the model, which can say there is no such version.
 */
const NAMED_4K = /\b(?:the|this|that|my|our|its|your)\s+(?:4k|2160p|uhd|ultra[\s-]?hd)\s+(?:version|copy|master|export|file|cut|clip|upscale|render)s?\b/i;
const MAKES_4K = /\b(?:export|upscale|render|deliver|output)\w*\b|\b(?:in|at|to|into)\s+(?:4k|2160p|uhd|ultra[\s-]?hd)\b/i;
function askedOperations(span: string): readonly DirectorUnsupportedOperationId[] {
  return directorUnsupportedOperationsNamed(span).filter(id => id !== "export-4k" || !NAMED_4K.test(span) || MAKES_4K.test(span));
}

/** The unsupported operation an explicit request asks for, or null. Pure; the route calls it only after every closed parser declined. */
export function directorUnsupportedOperationRequest(text: string): DirectorUnsupportedOperationId | null {
  const first = text.split(/(?<=[.!?])\s+|\n/).find(sentence => sentence.trim()) ?? "";
  const request = REQUEST.exec(first);
  if (!request || /\b(?:do\s+not|don['’]t|never|no\s+need\s+to|not\s+yet)\b/i.test(first)) return null;
  const asked = request[0] + first.slice(request.index + request[0].length).split(REQUEST_ENDS)[0];
  return askedOperations(asked)[0] ?? null;
}

/*
 * A QUESTION OR A WISH ABOUT ONE (wave 2, 2026-11-23). The asked span opens at "can/could you|we|I|the Studio|the
 * Director|the Lab", "is it possible to", "is there a way to", "does/do the Studio|app|Director|Lab support|do|have|
 * offer", "how do/can/could/should I|we", "suggest|recommend|tell me how|whether|if", or "I want", "I'd like", "I would
 * like", wherever it stands in the message, and is cut where the request's own words end (`REQUEST_ENDS`), exactly as
 * a request is. "Would lip-sync help the chorus?" opens no span and stays the model's.
 */
const ASKED = /\b(?:(?:can|could)\s+(?:you|we|i|the\s+(?:studio|director|lab))|is\s+it\s+possible\s+to|is\s+there\s+a\s+way\s+to|(?:does|do)\s+(?:the\s+)?(?:studio|app|director|lab)\s+(?:support|do|have|offer)|how\s+(?:do|can|could|should)\s+(?:i|we)|(?:suggest|recommend|tell\s+me)\s+(?:how|whether|if)|i\s+want|i['’]d\s+like|i\s+would\s+like)\b/gi;

/**
 * Each asked span of a text: from where it opens to where the request's own words end, within its sentence. `also`
 * (a global pattern) opens spans at further words, for an answer whose asks include requests (`film-limits.ts`). Pure.
 */
export function directorAskedSpans(text: string, also?: RegExp): readonly string[] {
  return [...text.matchAll(ASKED), ...(also ? text.matchAll(also) : [])].map(match => {
    const rest = text.slice(match.index! + match[0].length).split(/(?<=[.!?])\s+|\n/)[0];
    return match[0] + rest.split(REQUEST_ENDS)[0];
  });
}

/** The unsupported operation a capability question or wish names inside its asked span, or null. Pure. */
export function directorUnsupportedOperationQuestion(text: string): DirectorUnsupportedOperationId | null {
  for (const span of directorAskedSpans(text)) {
    const named = askedOperations(span)[0];
    if (named) return named;
  }
  return null;
}

/** The unsupported operation a request, a capability question or a wish asks about, the request first. The route's one call. */
export function directorUnsupportedOperationAsked(text: string): DirectorUnsupportedOperationId | null {
  return directorUnsupportedOperationRequest(text) ?? directorUnsupportedOperationQuestion(text);
}

/** The noun phrase each unsupported operation is named by, in catalogue order. */
export const DIRECTOR_UNSUPPORTED_OPERATION_LABELS: readonly string[] = Object.freeze(UNSUPPORTED.map(entry => entry.label));
/** The same names inside a sentence: a leading capital word lowered ("Lab retake" reads "lab retake"; "4K export" stays). */
export const DIRECTOR_UNSUPPORTED_OPERATION_NAMES: readonly string[] = Object.freeze(DIRECTOR_UNSUPPORTED_OPERATION_LABELS.map(label => label.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase())));

/** An operation by name, with its family and, where it has one, the phrasing its parser accepts and what must be shown first. */
export function directorOperationWithExample(kind: DirectorOperationKind): string {
  const operation = DIRECTOR_OPERATIONS[kind];
  const example = operation.example ? `; for example "${operation.example}"${operation.needs ? ` once ${operation.needs} is shown` : ""}` : "";
  return `${directorOperationName(kind)} (${operation.family}${example})`;
}

/** An operation by name with what must be shown first, and no typed phrasing (r14: with the semantic Director on, the
    artist asks in their own words; a phrase to type is never taught). */
export function directorOperationWithoutExample(kind: DirectorOperationKind): string {
  const operation = DIRECTOR_OPERATIONS[kind];
  return `${directorOperationName(kind)}${operation.needs ? ` (once ${operation.needs} is shown)` : ""}`;
}

/** The fixed reply: what was asked, where the app stands on it, and the nearest operations the conversation can start. No model. */
export function directorUnsupportedOperationReply(id: DirectorUnsupportedOperationId, context: DirectorUnsupportedStatusContext = {}): string {
  const entry = UNSUPPORTED.find(row => row.id === id)!;
  const said = entry.status(context);
  const status = said ? `${said} ` : "";
  const nearest = entry.closest.length
    ? `The closest operations this conversation can start: ${entry.closest.map(directorOperationWithExample).join(", ")}.`
    : "This conversation has no operation for it.";
  return `${entry.label} is not an operation the Director can start. ${status}${nearest} ${DIRECTOR_NO_MODEL_SENTENCE}`;
}

/*
 * AN OPERATIONAL REQUEST NO CLOSED COMMAND ADMITTED (S1 boundary, 2026-11-27). The owner's requirement: a reply to a
 * typed request that the Studio accept, approve, save, queue, render, apply, adopt or export something must not be a
 * model's prose, because prose can say "Done, accepted" while the turn's record says nothing was saved. Every
 * operation the conversation performs is a closed command, run before any of this; a request no parser admitted
 * performed nothing, so its reply is built by the server (`answerDirectorOperationalRequest`): that it did not, the
 * target's record state, and the way to do it, read from this catalogue.
 *
 * THE VERBS ARE A CLOSED TABLE, KEPT HERE: the catalogue's kind names are code identifiers ("accept-planning",
 * "record-clip-verdict", "approve-build-board-production") and an artist says "approve the board", "queue the next
 * pass", "render shot 3". Each verb lists the supported operations it asks for. Only operations that decide, save or
 * start something are here: a preview, a review, a proposal or a draft saves nothing, and a model answering one cannot
 * misstate a write by doing what was asked. Every verb is common in other senses ("render the lake at dusk", "apply some
 * tension", "save the twist for the end", "pick a title"), so a verb alone never makes a request: its object must name a
 * record of the production (see "WHAT FOLLOWS THE VERB" below).
 */
interface PerformingVerb { readonly kinds: readonly DirectorOperationKind[] }
const PERFORMING_VERBS: Readonly<Record<string, PerformingVerb>> = Object.freeze({
  accept: { kinds: ["accept-notes", "accept-planning", "adopt-story", "accept-board-picture-edit"] },
  approve: { kinds: ["accept-notes", "accept-planning", "adopt-story", "approve-build-board-production", "record-image-verdict", "record-clip-verdict"] },
  adopt: { kinds: ["adopt-story", "adopt-character-reference", "make-asset-official"] },
  choose: { kinds: ["choose-pitch", "select-location", "pick-asset-candidate", "pick-asset-variant"] },
  pick: { kinds: ["choose-pitch", "pick-asset-candidate", "pick-asset-variant"] },
  save: { kinds: ["revise-story", "save-still-direction", "save-motion-candidate", "edit-board-panel-words"] },
  apply: { kinds: ["apply-edit-sequence-review"] },
  render: { kinds: ["render-authorized-still", "authorize-production-clip"] },
  generate: { kinds: ["render-authorized-still", "authorize-production-stills", "authorize-production-clip", "authorize-proofs"] },
  queue: { kinds: ["start-film-planning", "continue-text-planning", "request-correction"] },
  authorize: { kinds: ["authorize-proofs", "authorize-production-stills", "authorize-production-clip", "authorize-character-reference", "authorize-asset-candidates",
    "authorize-board-panel-sketch"] },
  export: { kinds: ["export-exact-cut"] },
} satisfies Record<string, PerformingVerb>);
/** The verbs that ask the Studio to perform a supported operation, in the table's order. */
export const DIRECTOR_PERFORMING_VERBS: readonly string[] = Object.freeze(Object.keys(PERFORMING_VERBS));

/* Words of the catalogue that say nothing of what an operation acts on: every operation is on this film, and a Shot or a
   question is where it is shown, not what it acts on ("for the selected Shot", "the current Film Notes question"). */
const FUNCTION_WORDS = new Set(["the", "and", "for", "with", "from", "that", "this", "these", "those", "once", "current", "displayed", "selected", "exact",
  "naming", "already", "use", "new", "its", "his", "her", "film", "shot", "question"]);
const singular = (word: string) => word.replace(/(?:'s|s)$/, "");
/** What an operation acts on, in the catalogue's own words: its name after the verb, and what must be shown first. */
function operationWords(kind: DirectorOperationKind): ReadonlySet<string> {
  const words = [...directorOperationName(kind).split(" ").slice(1), ...(DIRECTOR_OPERATIONS[kind].needs ?? "").toLowerCase().split(/[^a-z]+/)];
  return new Set(words.filter(word => word.length >= 3 && !FUNCTION_WORDS.has(word)).map(singular));
}

export interface DirectorOperationalRequest {
  /** The verbs asked, each as the artist typed it ("accept", "save"), in order and once each. */
  readonly verbs: readonly string[];
  /** The supported operations those requests name, most specific first: what the reply says the way to do it is. */
  readonly kinds: readonly DirectorOperationKind[];
  /** The operational parts, as typed. */
  readonly parts: readonly string[];
  /** The rest of the message, as typed, with the operational parts taken out; empty when nothing else was said. */
  readonly remainder: string;
  /**
   * The qualifiers a request on a record carries that name something new beyond the record ("in watercolor", "with the new
   * lighting", "as an MP4"), each with its object as typed: what the artist asked the record to BE, which no request in the
   * table applies. Preserved, never dropped: the server's paragraph names them as not applied, and the model is given them
   * (object and qualifier, without the verb) as creative work (`directorOperationalRemainder`). Empty when none.
   */
  readonly qualifiers: readonly DirectorOperationalQualifier[];
}
/** One qualifier of a request (`DirectorOperationalRequest.qualifiers`): the object as typed and the words that qualify it. */
export interface DirectorOperationalQualifier { readonly object: string; readonly tail: string }

/* Words before the verb that leave it the request's verb: politeness, "I want you to", "let's", "go ahead and", and a
   request put to the Director as its performer, "can / could / would / will you (please)": "Can you accept the notes?" is
   a request in practice, and exactly where a model answers "Sure, done" (lead, S1 boundary). A question not put to the
   Director as performer keeps its own path (records, how-to, the model): "Can I accept…", "How do I…", "Should I…",
   "Is it possible to…", "Can the notes be accepted…". */
const PERFORM_HEAD = /^\s*(?:(?:ok(?:ay)?|now|so|then|and|also|just|please|kindly|right|alright|great|good|fine|perfect|yes)\b[,\s]*)*(?:(?:i|we)\s+(?:want|need|would\s+like)\s+you\s+to\s+|i['’]d\s+like\s+you\s+to\s+|let['’]?s\s+|go\s+ahead\s+and\s+|(?:can|could|would|will)\s+you\s+(?:please\s+|just\s+)?|(?:please|just|now)\s+)*/i;
/* A part of a sentence: a sentence is cut at commas and at "and" / "then" / "but", so "…in the story, save it" and
   "Accept the notes and tell me when it's done" each carry their request apart. */
const PART_BREAK = /\s*,\s*|\s+(?:and(?:\s+then)?|then|but|also)\s+/i;
/* An object that opens with a preposition is no object of the verb: "approve of her choice", "save for later". Its head
   is what stands before its first preposition ("a better title" FOR THE FILM, "the Film Notes" FOR ME). */
const NO_OBJECT = /^(?:of|to|for|with|on|in|at|by|about|from|into|over|up\s+to)\b/i;
const OBJECT_HEAD_END = /\s+(?:of|to|for|with|on|in|at|by|about|from|into|over|as|like)\s+/i;

/**
 * The operational request in a message, or null. A part of a sentence is operational when it opens (after politeness)
 * with one of the performing verbs and what follows names a record of the production and nothing beyond it ("WHAT
 * FOLLOWS THE VERB", below, read with the question route's own resolution). A negated verb ("don't accept it") never
 * opens a part. Pure; the route calls it only once every closed parser declined the exact text.
 */
export function directorOperationalRequest(text: string, context: DirectorQuestionRouteContext = {}): DirectorOperationalRequest | null {
  if (!text.trim() || text.length > DIRECTOR_ROUTE_MAX_CHARS) return null;
  const sentences = text.split(/(?<=[.!?;])\s+|\n+/);
  const verbs: string[] = [], parts: string[] = [], rest: string[] = [], qualifiers: DirectorOperationalQualifier[] = [], scored = new Map<DirectorOperationKind, number>();
  let before = "";
  for (const sentence of sentences) {
    const kept: string[] = [];
    let performed = false;
    for (const part of sentence.split(PART_BREAK)) {
      const reading = performedIn(part, before, context);
      before = `${before} ${part}`;
      if (!reading) { if (part.trim()) kept.push(part.trim()); continue; }
      performed = true;
      parts.push(part.trim());
      /* The words after the request's object are not the request's. A qualifier naming something new is kept apart, whole
         with its object, so it is never lost; a clause joins the rest, which the question route reads; a modifier of the
         request itself ("in full", "as written", "on shot 2") is the request's and says nothing more. */
      if (reading.tail === "qualifier") qualifiers.push({ object: reading.object, tail: reading.after });
      else if (reading.tail === "clause" && /[a-z]/i.test(reading.after)) kept.push(reading.after);
      if (!verbs.includes(reading.verb)) verbs.push(reading.verb);
      for (const [kind, score] of reading.kinds) scored.set(kind, Math.max(scored.get(kind) ?? 0, score));
    }
    /* A sentence with no request in it is kept as typed; one with a request keeps only its other parts. */
    if (!performed) { if (sentence.trim()) rest.push(sentence.trim()); }
    else if (kept.length) rest.push(kept.join(", "));
  }
  if (!parts.length) return null;
  const best = Math.max(...scored.values());
  const kinds = [...scored.entries()].filter(([, score]) => score === best).map(([kind]) => kind);
  return { verbs, kinds, parts, remainder: rest.join(" ").trim(), qualifiers };
}

/**
 * WHAT THE REST OF THE MESSAGE ASKS OF ITS OWN, beside its operational request, or null (S1 boundary, mixed requests). Read
 * by the question route: creative work, a question about the film's own world, a records question, or a question asked
 * outright ("?"). "…and tell me when it's done", "give Mara a red coat in the story, save it" and "thanks" ask nothing
 * the request's own reply does not answer. Greetings and thanks never do. Pure.
 */
export function directorOperationalRemainder(request: DirectorOperationalRequest, context: DirectorQuestionRouteContext = {}): string | null {
  /* A qualifier naming something new is always asked (S1 boundary, creative qualifiers): its object and its words, as typed. */
  const qualified = (request.qualifiers ?? []).map(row => `${row.object} ${row.tail}`.trim()).map(words => /[.!?]$/.test(words) ? words : `${words}.`);
  const rest = request.remainder.trim();
  const route = /[a-z]/i.test(rest) ? directorQuestionRoute(rest, context) : null;
  /* A change asked beside the request ("…and make it darker") is asked too (review M1): the model answers it. */
  const asked = route && route.act !== "chat"
    && (route.act === "creative" || route.act === "story" || route.act === "request" || route.labels.length > 0 || /\?/.test(rest)) ? rest : null;
  const words = [...qualified, ...(asked ? [asked] : [])].join(" ").trim();
  return words || null;
}

/*
 * WHAT FOLLOWS THE VERB: THE BOUNDARY (lead, S1 boundary review M1 and its recheck; P2 polite and qualified requests,
 * 2026-11-27). An operation acts on a record of the production, so a request is decided by its object's HEAD NOUN, the
 * last word before the object's first preposition (an English noun phrase ends on its noun):
 *   - the head is a record of the production (`directorRouteObjectRecord`: "the Film Notes", "shot 3", "the next pass",
 *     "the board", "the still", "version 2", "the dusk look", this film's own Shot label), or a word of one of the verb's
 *     operations in the catalogue ("this proposal"), or a pronoun the words before it resolve to the production ("…in the
 *     story, save it"): it is a request;
 *   - any other head ("the lake", "a warmer palette", "some tension", "the darker ending", "this idea", "the feeling of
 *     loss", "a few more shot ideas", "that the ending is sad") is creative work, and the whole part keeps the model's path.
 *
 * WHAT FOLLOWS THE HEAD (`tailOf`) is one of four things, read by its grammar and the question route's own resolution,
 * never by a list of accepted phrases:
 *   - nothing ("Approve the notes.", trailing courtesy and timing: "for me", "please", "now", "right away", "again");
 *   - a MODIFIER of the request itself, which TARGETS it and adds nothing to what the record becomes (review M1, P2 recheck):
 *     every prepositional phrase in it refers back to the object ("in its current state", "as it stands", "as is"), adds no
 *     new content (a word of completeness or the participle of a verb that makes or presents the record itself: "in full",
 *     "as written", "as proposed"), or names one of this film's own records as where or what the request is for ("the board
 *     for shot 3", "the next pass for the Film Notes", "the still on shot 2", "version 2 of the notes"), whatever the head.
 *     It is the request's, and says nothing more. A comparison or a borrowed quality ("like shot 2", "as animated", "in the
 *     style of shot 5", "with the lighting of shot 5") or an adverb ("dramatically") is a qualifier;
 *   - a QUALIFIER, a prepositional phrase naming something new ("in watercolor", "with the new lighting", "at dusk",
 *     "as an MP4", "with subtitles"): what the artist asked the record to BE. Kept with its object
 *     (`DirectorOperationalRequest.qualifiers`): the paragraph says it was not applied, and the model is given it as
 *     creative work (`directorOperationalRemainder`), never silently dropped. Anything the modifier rule cannot read as a
 *     modifier is a qualifier, so the default keeps the artist's words;
 *   - a CLAUSE ("so we can move on", "without the fog", "because …"): it joins the rest of the message, which the question
 *     route reads like any other part (unchanged).
 *
 * SUPPORTED REQUEST CLASSES (what gets the server's operational reply, `answerDirectorOperationalRequest`):
 *   1. an imperative or "I'd like you to / let's / go ahead and" + table verb + record head, with nothing, a modifier, a
 *      qualifier (the reply then also carries the qualifier to the model) or a clause (joins the rest) after it;
 *   2. put to the Director as performer ("can / could / would / will you (please)") + table verb + record head, with nothing
 *      or a modifier after it: the same request as its imperative ("Can you approve the notes in full?" is "Approve the notes
 *      in full."). Its target is resolved exactly as the imperative's.
 * NOT REQUESTS (their own paths, unchanged):
 *   - put to the Director as performer with a QUALIFIER or a CLAUSE after the record ("Can you export the film with
 *     subtitles?", "Could you export it as a GIF?", "Can you render shot 3 in 4K?"): a question about what the Studio can do
 *     (`directorCapabilityQuestion`), answered by the model with the operations by name, or by the unsupported-operation
 *     reply where it names one;
 *   - questions not put to the Director as performer ("Can I…", "How do I…", "Should I…", "Is it possible to…"), negations
 *     ("Don't accept it yet", "Can you not accept it yet?"), and creative work with a non-record head.
 * UNRESOLVED CLASSES (documented limits, still the model's path under the claim checker): a verb outside the table
 * ("start", "run", "use", "keep"; "Use v3"), and a change request with no performing verb ("Make the ending warmer").
 * An object that names no one record ("Accept draft 3", "Approve it." with nothing before it) is answered with every
 * operation it could mean (at most three), and nothing is executed: the bounded clarification.
 */
const POLITE = /\b(?:can|could|would|will)\s+you\b/i;
const COURTESY_END = /\s+(?:for\s+(?:me|us)|please|now|right\s+now|right\s+away|immediately|today|again|too|as\s+well|first|thanks?)\s*$/i;
const CLAUSE_QUALIFIER = /\s(?:without|instead|rather|but|so|because|unless|if|except|besides|while|when|once|not|no)\b/i;
const PRONOUN_ONLY = /^(?:it|this|that|them|these|those|this\s+one|that\s+one|all\s+of\s+(?:it|them)|everything|all)$/i;
/* A prepositional phrase of the tail: a preposition, then its object, up to the next preposition. */
const TAIL_PREPOSITION = /^(of|to|for|with|on|in|at|by|about|from|into|over|as|like|before|after|during|through|under|across)\s+(.+)$/i;
const TAIL_SPLIT = /\s+(?=(?:of|to|for|with|on|in|at|by|about|from|into|over|as|like|before|after|during|through|under|across)\s)/i;
/* The object referring back to the request's own object ("in ITS current state", "as IT stands", "as IS", "as THEY are"). */
const BACK_REFERENCE = /^(?:its|their|it|they|them|is|are|stands?)\b/i;
/* A phrase with no new content (review M1, 2026-11-27): a word of completeness ("in full", "in its entirety") or the participle of
   a verb that makes or presents the record ITSELF ("as written", "as proposed", "as drafted", "as shown"): how the record already
   stands. Any other participle is a predicate of what the object should become ("as animated", "as painted"): a qualifier. */
const NO_NOUN = /^(?:full|whole|entirety|total|written|proposed|drafted|shown|planned|given|chosen|stated|presented|submitted|described|discussed|agreed|suggested|offered|pitched|attached|revised|edited|saved|drawn)$/i;
/* A comparison or a likeness ("LIKE shot 2", "AS a dream"): the phrase says what the object should resemble or become. */
const COMPARATIVE = /^(?:like|as)$/i;
/* A quality of a record, not the record ("in THE STYLE of shot 5", "with THE LIGHTING of shot 5", "in the look of …"): the
   phrase borrows how another record looks. */
const QUALITY = /\b(?:style|styles|look|looks|lighting|light|colou?rs?|palette|mood|tone|feel|grade|grading|manner|treatment|framing|texture|atmosphere|vibe|energy|pacing)\b/i;
/** Words without trailing punctuation or courtesy. */
function withoutCourtesy(rest: string): string {
  let tail = ` ${rest}`.replace(/[.!?]+\s*$/, "");
  for (let previous = ""; previous !== tail;) { previous = tail; tail = tail.replace(COURTESY_END, "").replace(/[.!?,]+\s*$/, ""); }
  return tail.trim();
}
type DirectorOperationalTail = "none" | "modifier" | "qualifier" | "clause";
/** What follows the object's head: nothing, a modifier of the request, a qualifier naming something new, or a clause. */
function tailOf(after: string, before: string, context: DirectorQuestionRouteContext): DirectorOperationalTail {
  const words = withoutCourtesy(after);
  if (!/[a-z0-9]/i.test(words)) return "none";
  if (CLAUSE_QUALIFIER.test(` ${words}`)) return "clause";
  /*
   * A MODIFIER TARGETS (review M1, then the P2 recheck HIGH): it refers back to the object, adds no new content, or names
   * one of THIS film's own records as where or what the request is for ("the board FOR SHOT 3", "the next pass FOR THE FILM
   * NOTES", "the still ON SHOT 2", "version 2 OF THE NOTES", "FOR THE CABIN"), whatever the head. A comparison or a
   * borrowed quality ("like shot 2", "as animated", "in the style of shot 5", "with the lighting of shot 5") and anything
   * naming no record of the film ("in watercolor", "at 1080p") is a qualifier, never dropped.
   */
  const modifier = (phrase: string) => {
    const preposition = TAIL_PREPOSITION.exec(phrase.trim());
    if (!preposition) return false;
    const named = preposition[2].trim();
    if (BACK_REFERENCE.test(named) || NO_NOUN.test(named)) return true;
    if (COMPARATIVE.test(preposition[1]) || QUALITY.test(named)) return false;
    return directorRouteObjectRecord(named, context) || directorRouteObjectSide(named, before, context) === "production";
  };
  return words.split(TAIL_SPLIT).every(modifier) ? "modifier" : "qualifier";
}

/**
 * One part read as an operational request: its verb, each operation it names with how many of its words it said, its object
 * as typed, and the words after the object's head (`after`) with what they are (`tail`, see "WHAT FOLLOWS THE HEAD").
 */
function performedIn(part: string, before: string, context: DirectorQuestionRouteContext): { readonly verb: string; readonly kinds: ReadonlyMap<DirectorOperationKind, number>;
  readonly object: string; readonly after: string; readonly tail: DirectorOperationalTail } | null {
  const head = PERFORM_HEAD.exec(part)![0], verbMatch = /^([a-z]+)\b\s*([\s\S]*)$/i.exec(part.slice(head.length));
  if (!verbMatch) return null;
  const verb = verbMatch[1].toLowerCase(), rest = withoutCourtesy(verbMatch[2]);
  if (!Object.prototype.hasOwnProperty.call(PERFORMING_VERBS, verb) || NO_OBJECT.test(rest)) return null;
  const object = withoutCourtesy(rest.split(OBJECT_HEAD_END)[0].split(REQUEST_ENDS)[0]);
  const after = withoutCourtesy(rest.slice(rest.indexOf(object) + object.length).replace(/^[\s,;:—–-]+/, ""));
  const tail = tailOf(after, `${before} ${part}`, context);
  /* Put to the Director as performer, something new asked of the record is a question about what the Studio can do. */
  if (POLITE.test(head) && (tail === "qualifier" || tail === "clause")) return null;
  const table = PERFORMING_VERBS[verb], pronoun = !object || PRONOUN_ONLY.test(object);
  /* What the operation acts on, in the catalogue's words: the head's own, or for a pronoun the message before it. */
  const said = new Set((pronoun ? `${before} ${object}` : object).toLowerCase().split(/[^a-z]+/).filter(word => word.length >= 3).map(singular));
  const kinds = new Map<DirectorOperationKind, number>(table.kinds.map(kind => [kind, [...operationWords(kind)].filter(word => said.has(word)).length]));
  const reading = { verb, kinds, object, after, tail };
  if (pronoun) {
    const side = directorRouteObjectSide(object || "it", `${before} ${part.slice(0, head.length)}`, context);
    return side === "production" || side === "open" && !before.trim() ? reading : null;
  }
  const named = [...kinds.values()].some(score => score > 0);
  return named || directorRouteObjectRecord(object, context) ? reading : null;
}

/*
 * A question about what can be done, asked outright: "what can you start", "which
 * operations", "what is supported", "does the Studio support". Not every "can
 * you", which opens most requests.
 */
const ABOUT_OPERATIONS = /\bwhat\b[^.?!]{0,60}\b(?:can|could)\s+(?:you|i|we|the\s+(?:director|studio|app))\s+(?:do|start|run|make|handle|change|help)\b|\b(?:what|which)\b[^.?!]{0,40}\b(?:operations?|commands?|capabilit(?:y|ies)|abilities)\b|\bwhat(?:['’]s|\s+is|\s+are)\s+(?:possible|supported)\b|\b(?:do|does|can)\s+(?:you|the\s+(?:director|studio|app))\s+support\b|\b(?:are|is)\s+(?:you|the\s+(?:director|studio))\s+able\s+to\b/i;

/*
 * A QUESTION ABOUT WHAT THE APP CAN DO, NOT ABOUT THE RECORDS (wave 2, FR4, 2026-11-23). "Can you export this film in
 * 4K?", "Can we do that with the place we have?" and "Can we use the Lab Retake…" were answered as record dumps because
 * a noun in them ("export", "place", "clips") named a records topic. A modal ability question at a sentence start whose
 * subject is you, we, I or the Studio is about ability, unless its verb asks for records (tell, show, list, read,
 * explain, see, check, confirm), moves the workflow (skip, go back, go straight, continue, accept, approve, adopt,
 * choose) or asks for a creative suggestion, which keeps its own path.
 */
const ABILITY = /(?:^|[.!?]\s+|\n)\s*(?:(?:ok(?:ay)?|so|and|then)[,\s]+)?(?:can|could|will|would)\s+(?:you|we|i|the\s+(?:studio|director|app|lab))\s+(?:(?:please|also|still|just|actually|ever)\s+)?(\w+)/gi;
/* "Remind", "recap", "summarize" and "repeat" ask for the records too: "Could you remind me which look I chose?" (review, 2026-11-23). */
const NOT_ABILITY_VERB = /^(?:tell|show|list|read|explain|see|check|confirm|remind|recap|summari[sz]e|repeat|skip|go|continue|accept|approve|adopt|choose|suggest|recommend|propose|brainstorm|imagine|help|improve|fix|revise|change|develop|plan|make|describe|write)$/i;

/** True for a question about whether the app can do something (FR4); the records router then leaves it to the catalogue and the model. Pure. */
export function directorCapabilityQuestion(text: string): boolean {
  if (/\bis\s+it\s+possible\b|\bis\s+there\s+a\s+way\b|\b(?:does|do)\s+(?:the\s+)?(?:studio|app|director|lab)\s+support\b|\byour\s+capabilit(?:y|ies)\b/i.test(text)) return true;
  return [...text.matchAll(ABILITY)].some(match => !NOT_ABILITY_VERB.test(match[1]));
}

/**
 * The model's line, read from the catalogue: the families, that nothing outside
 * them (the unsupported names included) can be started from this conversation,
 * and that a reply starts nothing, about 110 tokens on the Director brain's
 * tokenizer. Every operation by name (321 tokens, MEASURED_REFERENCE §8dn) is
 * added only when the message asks outright what can be done or names an
 * unsupported operation; without a message, every operation is named.
 *
 * THE SAME LINE ON AN ORDINARY TURN (review, 2026-11-23). It sits in the
 * capabilities section, the first section the pack renders, and the pack is
 * ordered stable-first so consecutive turns share the longest prompt prefix.
 * The Spark's CPU 4B keeps a slot's earlier prompt only up to the longest
 * common prefix, and its own log on 2026-11-23 read the rest at about 13 to 30
 * tokens a second. The first version named the operations of whichever
 * families a message's nouns touched (and every one after "can you"), which
 * changed this line, and so everything after it, on most turns. Naming every
 * operation on every turn instead does not fit: a 40-Shot Film's compact
 * reading, focused or asked about quality, is then refused at 4,096 tokens.
 * The operations of the area a question asks about are named after the project
 * records instead, with where each is done (`operation-areas.ts`).
 */
const FINISHING = /\b(?:complet(?:e|ed|ing|ion)|finish(?:ed|ing)?|finali[sz](?:e|ed|ing))\b[^.?!]{0,40}\b(?:film|movie|project|piece)\b|\b(?:film|movie|project|piece)\b[^.?!]{0,40}\b(?:complete|completed|finished|done|final)\b/i;
export function directorOperationCatalogueText(message?: string, project?: Parameters<typeof filmCompletionOwnerWords>[0]): string {
  const families = familiesInOrder();
  const named = message === undefined || ABOUT_OPERATIONS.test(message) || directorCapabilityQuestion(message) || directorUnsupportedOperationsNamed(message).length > 0
    ? families.map(family => `${family}: ${DIRECTOR_OPERATION_KINDS.filter(kind => DIRECTOR_OPERATIONS[kind].family === family).map(directorOperationName).join(", ")}`) : [];
  /* Finishing the film, asked about: its owner's own words, so the model explains the real press (authoritative-facts audit, A072):
     the Editor's, or the shot-order master's FINAL CUT card when that is this piece's cut (review decision, 2026-11-24). */
  const finishing = message !== undefined && FINISHING.test(message);
  return [
    `Operations the Studio starts only from the artist's own explicit request or a displayed control, before this model is called, through their existing owners, in these families: ${families.join(", ")}.`,
    ...(named.length ? [`By name: ${named.join("; ")}.`] : []),
    ...(finishing ? [project ? filmCompletionOwnerWords(project) : FILM_COMPLETION_OWNER_WORDS] : []),
    `Any other operation, including ${DIRECTOR_UNSUPPORTED_OPERATION_NAMES.join(", ")}, is not one the Director can start; say so plainly and name the closest operation. Never say an operation was started, queued, added or applied by this reply.`,
  ].join("\n");
}
