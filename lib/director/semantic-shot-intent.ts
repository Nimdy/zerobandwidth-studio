/**
 * A MODEL-DRIVEN READING OF A SHOT REQUEST (r10 experiment, 2026-11-29; finished in r11 on the owner's directive: "the model
 * proposes the operation, it never grants itself execution authority").
 *
 * On deploy 228 every gate before the model was lexical: "Oh, reanimate shot 11 because it was bad.", "No, she was moving too
 * fast. Slow her down and keep the camera stationary." and "Actually, keep the opening image and try another take." each
 * reached only an advisory reply. Here the local 35B reads the artist's words, the conversation, what earlier turns resolved
 * and the Film's Shot table, and proposes ONE operation from a bounded set of real Studio capabilities, as schema-constrained
 * JSON. This module is pure: the schema, the prompt, and the application's own validation of the proposal against the records.
 * Execution stays with the existing owners (the motion specialist, the motion-test proposal and its bound authorization, the
 * take records).
 *
 * What the model is never trusted for: whether a Shot exists, whether a number it says the artist typed was typed, whether an
 * earlier turn resolved the Shot it carries forward, whether it has an opening still or a saved motion instruction, whether
 * anything was approved, and whether anything may render. Those are read from the records here, and a render still needs the
 * artist's explicit, card-bound authorization through the existing owner.
 */
import type { Project, Shot } from "@/lib/projects/types";
import type { DirectorOperationKind } from "./operation-catalogue";

/* r15 journey (2026-11-30): `revise-still` is a first-class Shot operation beside `revise-motion`. "Make Shot 1's still more
   moody, but keep her outfit and the composition." was read as revise-motion twice on the real 35B while the still revision
   was only a Studio kind; a Shot-level change to how its PICTURE looks now has its own operation. The recorded semantic
   version is unchanged: `operation` is recorded as a string, and the decision turns it into the still preview's Studio kind. */
import { DIRECTOR_INTENT_PROMPT, DIRECTOR_INTENT_SCHEMA, DIRECTOR_STILL_WANTED_SCHEMA, directorIntentGate, directorWithheldDecisionAnswer, parseDirectorIntent, parseDirectorStillWanted, type DirectorIntentPart } from "./semantic-intent";
export const DIRECTOR_SEMANTIC_OPERATIONS = ["inspect-shot", "reproduce-take", "variation-take", "revise-motion", "revise-still", "compare-takes", "preserve", "confirm", "discuss", "clarify", "studio", "human-only"] as const;
/** The operations that act on one Shot: a Film with no Shots is read without them (live r14 A2b). */
export const DIRECTOR_SEMANTIC_SHOT_OPERATIONS = ["inspect-shot", "reproduce-take", "variation-take", "revise-motion", "revise-still", "compare-takes"] as const;
export type DirectorSemanticOperation = typeof DIRECTOR_SEMANTIC_OPERATIONS[number];
/** v5 (r14): the reading may also name one Studio operation (`studio`), by its catalogue kind, with a few typed arguments. */
export const DIRECTOR_SEMANTIC_VERSION = 6;
/**
 * r14: THE STUDIO OPERATIONS THE READING MAY NAME, by their catalogue kind (`operation-catalogue.ts`, the one registry of
 * command kinds; `satisfies` refuses an invented kind). Only the integrated ones: each has an adapter in
 * `semantic-studio.ts` that resolves its targets from the records and validates it through its family's own parser. The
 * prompt lists only those available in the current state; the route refuses any other.
 */
export const DIRECTOR_STUDIO_KINDS = [
  "configure-film-intake", "create-film", "propose-story", "revise-story", "adopt-story", "start-film-planning",
  "accept-notes", "accept-planning", "choose-pitch", "select-location", "create-location", "request-correction", "continue-text-planning",
  "inspect-character-references", "review-board-production", "edit-board-panel-words",
  "preview-still-direction", "save-still-direction", "review-cut", "trim-exact-take", "enable-exact-cut", "export-exact-cut",
  "review-project-quality", "apply-edit-sequence-review", "save-motion-candidate", "authorize-production-clip",
  /* r15 wave 3: the remaining applicable existing owners, every one a card built from the displayed records (never direct). */
  "prepare-character-reference", "reuse-character-source-full-body", "authorize-character-reference",
  "prepare-assets", "authorize-asset-candidates", "authorize-asset-batch", "pick-asset-candidate", "make-asset-official", "carry-forward-asset-cast",
  "authorize-proofs", "cancel-proofs", "approve-build-board-production", "authorize-board-panel-sketch", "accept-board-picture-edit",
  "authorize-production-stills", "render-authorized-still", "extend-generation-budget",
] as const satisfies readonly DirectorOperationKind[];
export type DirectorStudioKind = typeof DIRECTOR_STUDIO_KINDS[number];
/**
 * r15: THE PLANNING QUESTION'S OWN DECISIONS, the only Studio kinds a reading in the planning phase may name (a Film with no
 * Shots whose story is adopted or whose planning has begun, with a planning question waiting). Every one is a card bound to
 * that question; none is direct.
 */
export const DIRECTOR_PLANNING_STUDIO_KINDS = ["accept-notes", "accept-planning", "choose-pitch", "select-location", "create-location",
  "request-correction", "continue-text-planning",
  /* r15 wave 3: concept proofs are one of the Film Notes / Pitches question's own decisions (its `allowedCommands`); a GPU card. */
  "authorize-proofs"] as const satisfies readonly DirectorStudioKind[];
export type DirectorPlanningStudioKind = typeof DIRECTOR_PLANNING_STUDIO_KINDS[number];
export const isDirectorPlanningStudioKind = (kind: string): kind is DirectorPlanningStudioKind => (DIRECTOR_PLANNING_STUDIO_KINDS as readonly string[]).includes(kind);
/**
 * r16 (owner directive, priority 4): THE BOARD'S OWN CARD OPERATIONS, reachable while a planning question waits whenever
 * their own adapter says they are available (a Board shown in this conversation, a panel without a current sketch, a picture
 * change previewed). Each is a card its own owner verifies on the press against the Board it was offered on; none is bound to
 * the planning question and none is direct. Showing the Board stays the typed "show the board".
 */
export const DIRECTOR_PLANNING_BOARD_KINDS = ["edit-board-panel-words", "authorize-board-panel-sketch", "approve-build-board-production", "accept-board-picture-edit"] as const satisfies readonly DirectorStudioKind[];
export const isDirectorPlanningBoardKind = (kind: string): kind is typeof DIRECTOR_PLANNING_BOARD_KINDS[number] => (DIRECTOR_PLANNING_BOARD_KINDS as readonly string[]).includes(kind);
/**
 * r15: WHAT A PLANNING-PHASE READING IS TOLD (PLANNING-CONTRACTS section 5.3): the question waiting, from the records, and the
 * planning kinds it takes (the schema's `studioKind` allows only these).
 */
export interface DirectorSemanticPlanning {
  /** The waiting question in the Studio's words: stage, version, status, its options, what it takes and what it is not about. */
  readonly state: string;
  /** The planning kinds this question takes now (its `allowedCommands` among `DIRECTOR_PLANNING_STUDIO_KINDS`), then the Board's
      card operations available now (r16, `DIRECTOR_PLANNING_BOARD_KINDS`). */
  readonly kinds: readonly DirectorStudioKind[];
}
/** The few typed arguments a Studio reading may fill; null when the words do not give one. Validated by its adapter. */
export interface DirectorStudioArgs {
  readonly seconds: number | null;
  readonly filmName: string | null;
  readonly premise: string | null;
  /** The artist's correction or revision, in words close to their own. */
  readonly note: string | null;
  /** Only words the artist quoted or said to use exactly; the adapter checks they occur in the artist's own message. */
  readonly exactWords: string | null;
  readonly characterName: string | null;
  readonly placeName: string | null;
  readonly view: string | null;
  readonly scope: "coverage" | "movie" | null;
  readonly amountSeconds: number | null;
  readonly edge: "start" | "end" | null;
  readonly shotNumber: number | null;
}
export const DIRECTOR_STUDIO_NO_ARGS: DirectorStudioArgs = Object.freeze({ seconds: null, filmName: null, premise: null, note: null, exactWords: null,
  characterName: null, placeName: null, view: null, scope: null, amountSeconds: null, edge: null, shotNumber: null });
/** One Studio capability as the reading is told it: available in the current state, in one line. */
/** One Studio operation for the reading: what it does, and (`notNow`) why it is not possible in this state, when it is not. */
export interface DirectorStudioCapabilityLine { readonly kind: DirectorStudioKind; readonly says: string; readonly notNow?: string }
/** The operations that prepare something for a Shot (a draft or a take proposal); the target must be established for them. */
const PREPARING = new Set<DirectorSemanticOperation>(["reproduce-take", "variation-take", "revise-motion", "revise-still"]);
/** The recorded reason of the one question a description-only target gets; a yes to that question confirms its Shot (r12). */
export const DIRECTOR_SEMANTIC_DESCRIPTION_REASON = "a description alone does not establish the Shot";

/** The model's proposal, exactly as its schema allows. */
export interface DirectorSemanticReading {
  readonly operation: DirectorSemanticOperation;
  readonly shot: number | null;
  /** How the words point at the Shot: a number they contain, a description, an earlier turn, the interface selection, or nothing. */
  readonly shotEvidence: "number" | "description" | "conversation" | "selected" | "none";
  /** The words (of this turn or an earlier one) that identify the Shot, quoted. */
  readonly targetWords: string;
  /** Every Shot the identifying words could mean, by number (one entry when only one fits). */
  readonly candidates: readonly number[];
  /** What the artist asked to change, in plain words (at most 6). */
  readonly changes: readonly string[];
  /** What the artist asked to keep as it is (at most 6). */
  readonly keep: readonly string[];
  /** Whether the artist wants it done now, is asking what would happen, or is putting it off. */
  readonly mode: "do-now" | "hypothetical" | "deferred";
  /**
   * r12: the two aspects of a motion request the Studio can CHECK, read by the model from the words and the conversation:
   * the camera (held still, moving, or not mentioned) and the subject's pace (slower, faster, or not mentioned). The
   * specialist's schema and the draft's deterministic checks are built from these, never from the words themselves.
   */
  /** r13: a fixed viewpoint ("still"), the subject kept in frame / followed ("frame-subject"), another move, or not asked. */
  readonly camera: "still" | "frame-subject" | "move" | "unspecified";
  /** r13: the message agrees to what the Studio offered and is still waiting (a take proposal or a draft), rather than
      asking for something new. The model judges it; the application finds the offer in its records. */
  readonly agreesToPending: boolean;
  readonly pace: "slower" | "faster" | "unspecified";
  /** What the request takes for granted: an existing take, an earlier approval, an earlier Director proposal. */
  readonly presupposes: "nothing" | "existing-take" | "earlier-approval" | "earlier-proposal";
  /** Operations the artist said NOT to do ("don't render anything"). */
  readonly declined: readonly DirectorSemanticOperation[];
  readonly reason: string;
  /** v5 (r14): with operation `studio`, the catalogue kind the model chose (null otherwise) and its arguments. */
  readonly studioKind?: DirectorStudioKind | null;
  readonly args?: DirectorStudioArgs;
  /**
   * r15: each separate thing THIS message itself asks the Studio to do, in the artist's own words from this message (at
   * most 4): the one the chosen operation carries out first, then the others. Empty when the message only agrees, answers
   * or talks. The Studio does one operation per turn; the rest are said back as pending, never executed. A story is drafted
   * directly only when this message itself asks for one (`semantic-studio.ts`, propose-story).
   */
  readonly requests?: readonly string[];
  /**
   * r16: THE WHOLE INTENT, written before the operation (`semantic-intent.ts`): each part of this message with the act it
   * performs (prefers, accepts, corrects, keeps, conditions, defers, asks-to-run, asks, agrees) and its own words. Every Studio
   * card is held to it (`directorIntentGate`). Empty on a reading made before r16.
   */
  readonly intent?: readonly DirectorIntentPart[];
  /** r16: earlier requests of this conversation that this message adds to and that still apply, quoted from those turns. */
  readonly stillWanted?: readonly string[];
}

const STRINGS = (max: number) => ({ type: "array", maxItems: max, items: { type: "string", maxLength: 160 } });
export const DIRECTOR_SEMANTIC_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false,
  /* r13 demo: constrained decoding writes properties in this order, so the model decides whether the words AGREE to what is
     waiting before it names an operation (it had committed to "clarify" first and then answered agreesToPending false). */
  /* r16: the message's whole intent and what it adds to come first, so the operation is chosen after them (SET15 s06). */
  required: ["intent", "stillWanted", "agreesToPending", "operation", "studioKind", "args", "requests", "shot", "shotEvidence", "targetWords", "candidates", "changes", "keep", "camera", "pace", "mode", "presupposes", "declined", "reason"],
  properties: {
    intent: DIRECTOR_INTENT_SCHEMA, stillWanted: DIRECTOR_STILL_WANTED_SCHEMA,
    agreesToPending: { type: "boolean" },
    operation: { type: "string", enum: [...DIRECTOR_SEMANTIC_OPERATIONS] },
    /* r14: small on purpose (a llama.cpp grammar): one nullable kind and twelve nullable scalar arguments. */
    studioKind: { type: ["string", "null"], enum: [...DIRECTOR_STUDIO_KINDS, null] },
    args: { type: "object", additionalProperties: false,
      required: ["seconds", "filmName", "premise", "note", "exactWords", "characterName", "placeName", "view", "scope", "amountSeconds", "edge", "shotNumber"],
      properties: {
        seconds: { type: ["integer", "null"] }, filmName: { type: ["string", "null"], maxLength: 120 }, premise: { type: ["string", "null"], maxLength: 600 },
        note: { type: ["string", "null"], maxLength: 600 }, exactWords: { type: ["string", "null"], maxLength: 1200 },
        characterName: { type: ["string", "null"], maxLength: 80 }, placeName: { type: ["string", "null"], maxLength: 120 }, view: { type: ["string", "null"], maxLength: 40 },
        scope: { type: ["string", "null"], enum: ["coverage", "movie", null] }, amountSeconds: { type: ["number", "null"] },
        edge: { type: ["string", "null"], enum: ["start", "end", null] }, shotNumber: { type: ["integer", "null"] },
      } },
    /* r15: what this message asks, in its own words (the handled one first); small: at most 4 short strings. */
    requests: { type: "array", maxItems: 4, items: { type: "string", maxLength: 160 } },
    shot: { type: ["integer", "null"] },
    shotEvidence: { type: "string", enum: ["number", "description", "conversation", "selected", "none"] },
    targetWords: { type: "string", maxLength: 160 },
    candidates: { type: "array", maxItems: 12, items: { type: "integer" } },
    changes: STRINGS(6), keep: STRINGS(6),
    camera: { type: "string", enum: ["still", "frame-subject", "move", "unspecified"] },
    pace: { type: "string", enum: ["slower", "faster", "unspecified"] },
    mode: { type: "string", enum: ["do-now", "hypothetical", "deferred"] },
    presupposes: { type: "string", enum: ["nothing", "existing-take", "earlier-approval", "earlier-proposal"] },
    declined: { type: "array", maxItems: 6, items: { type: "string", enum: [...DIRECTOR_SEMANTIC_OPERATIONS] } },
    reason: { type: "string", maxLength: 240 },
  },
});
/**
 * The schema for this Film (live r14 A2b: "Make the ending quieter, she doesn't go inside." was read as revise-motion
 * twice in a Film with no Shots, even with the prompt saying so). With no Shots, the Shot operations are not in the
 * grammar at all, so the reading cannot choose one.
 */
export function directorSemanticSchema(hasShots: boolean, studioKinds?: readonly DirectorStudioKind[]): typeof DIRECTOR_SEMANTIC_SCHEMA {
  if (hasShots && !studioKinds) return DIRECTOR_SEMANTIC_SCHEMA;
  const ops = hasShots ? [...DIRECTOR_SEMANTIC_OPERATIONS] : DIRECTOR_SEMANTIC_OPERATIONS.filter(op => !(DIRECTOR_SEMANTIC_SHOT_OPERATIONS as readonly string[]).includes(op));
  /* r15: a planning-phase reading may name only the waiting question's own decisions (`studioKinds`), or none. */
  const kinds = studioKinds ? { studioKind: { type: ["string", "null"], enum: [...studioKinds, null] } } : {};
  /* r16 (SET16 on 81de29c: "the second shot should be wider" on a shot list was labelled about a Shot, then read as clarify):
     with no Shots, no part can be about one; the subject is not in the grammar, as the Shot operations are not. */
  const items = DIRECTOR_INTENT_SCHEMA.items, intent = hasShots ? DIRECTOR_INTENT_SCHEMA
    : { ...DIRECTOR_INTENT_SCHEMA, items: { ...items, properties: { ...items.properties, about: { type: "string", enum: items.properties.about.enum.filter(subject => subject !== "shot") } } } };
  return { ...DIRECTOR_SEMANTIC_SCHEMA, properties: { ...DIRECTOR_SEMANTIC_SCHEMA.properties, intent, operation: { type: "string", enum: ops }, ...kinds } } as typeof DIRECTOR_SEMANTIC_SCHEMA;
}

/** One Shot as the interpreter is shown it: what the records hold, never pixels. */
export interface DirectorSemanticShotRow {
  readonly index: number; readonly label: string; readonly still: boolean; readonly motion: string | null;
  readonly takes: number; readonly rendering: boolean; readonly pendingMotionDraft: boolean;
  /** r13: a take proposal shown for this Shot that nobody has authorized (its seed), from the records. */
  readonly pendingTakeSeed?: number | null;
}
export function directorSemanticShotRows(project: Pick<Project, "shots">, pendingDraftShotIds: ReadonlySet<string> = new Set(), pendingTakes: ReadonlyMap<string, number | null> = new Map()): DirectorSemanticShotRow[] {
  return [...project.shots].sort((a, b) => a.index - b.index).map(shot => ({
    index: shot.index, label: shot.label, still: !!shot.keyframe, motion: shot.motionPrompt?.trim() || null,
    takes: (shot.clip ? 1 : 0) + (shot.takes?.length ?? 0), rendering: shot.status === "rendering", pendingMotionDraft: pendingDraftShotIds.has(shot.id),
    pendingTakeSeed: pendingTakes.has(shot.id) ? pendingTakes.get(shot.id) ?? null : undefined,
  }));
}
/** What an earlier turn of this conversation resolved, as the Studio recorded it (never the artist's words). */
export interface DirectorSemanticEarlier { readonly shot: number | null; readonly operation: string | null; readonly changes: readonly string[]; readonly keep: readonly string[]; readonly decision: string | null;
  readonly camera?: string | null; readonly pace?: string | null;
  /** r15 recheck: the record's Shot by id, and (a still revision) the Studio decision's `revision` mark. */
  readonly shotId?: string | null; readonly revision?: string | null }

/** The interpreter's messages: what Studio can do, the Film's Shots, what earlier turns resolved, the conversation, the words. */
export function directorSemanticMessages(input: { readonly rows: readonly DirectorSemanticShotRow[]; readonly recent: readonly { readonly role: "user" | "assistant"; readonly text: string }[];
  readonly text: string; readonly focusedShot: number | null; readonly earlier?: readonly DirectorSemanticEarlier[];
  /** r13: the conversation's state from the records, said right before the words (what is waiting, which Shot it is on). */
  readonly state?: string | null;
  /** r14: the Studio operations available in the current state (adapter `available`), one line each; none: no `studio` line. */
  readonly capabilities?: readonly DirectorStudioCapabilityLine[];
  /** r15: a planning-phase reading: the question waiting decides what is `studio`; everything else is `discuss`. */
  readonly planning?: DirectorSemanticPlanning | null }): { role: "system" | "user" | "assistant"; content: string }[] {
  /* r14 (live matrix: an operation not offered was forced into the nearest one offered): every Studio operation is listed,
     the ones not possible now with the reason, so the request is read for what it is and the Studio says why it cannot. */
  const capabilities = (input.capabilities ?? []).filter(row => !row.notNow), notNow = (input.capabilities ?? []).filter(row => !!row.notNow);
  const table = input.rows.map(row => `Shot ${row.index} "${row.label}": ${row.still ? "has an opening still" : "no opening still"}; ${row.takes} recorded take${row.takes === 1 ? "" : "s"}${row.rendering ? "; rendering now" : ""}${row.pendingMotionDraft ? "; an unsaved motion draft is waiting for the filmmaker's Save" : ""}${row.pendingTakeSeed !== undefined ? `; a take proposal${row.pendingTakeSeed !== null ? ` (seed ${row.pendingTakeSeed})` : ""} is waiting for the filmmaker's Authorize` : ""}; saved motion: ${row.motion ? JSON.stringify(row.motion) : "none"}`).join("\n");
  const earlier = (input.earlier ?? []).filter(row => row.shot !== null).slice(-4).map(row => `- Shot ${row.shot}: ${row.operation ?? "a question"}${row.changes.length ? `; change: ${row.changes.join("; ")}` : ""}${row.keep.length ? `; keep: ${row.keep.join("; ")}` : ""}${row.camera && row.camera !== "unspecified" ? `; camera: ${row.camera}` : ""}${row.pace && row.pace !== "unspecified" ? `; pace: ${row.pace}` : ""}${row.decision === "clarify" ? " (the Studio asked the artist to clarify)" : ""}`).join("\n");
  const system = [
    "You read what a filmmaker means about their film and its Shots and choose at most ONE operation the Studio can actually do. You do not perform anything and you do not answer the filmmaker; the Studio checks your choice against its records and asks the filmmaker before anything renders.",
    DIRECTOR_INTENT_PROMPT,
    "Operations:",
    "- inspect-shot: ONLY when they ask for a Shot's saved motion instruction or its recorded takes (their seeds, status, how many). A question about what the Shot shows, where it happens, who is in it, or what it means is discuss, grounded on that Shot.",
    "- variation-take: make ANOTHER, DIFFERENT take of a Shot from its existing opening still and its CURRENT saved motion (a new random variation). This is what 'another take', 'try again', 'another go', 'redo it', 'reanimate it' usually mean when they do not ask for a change in how things move.",
    "- reproduce-take: render the SAME take again, identical inputs and seed. Only when they clearly want the same result reproduced.",
    "- revise-motion: prepare a new motion instruction for a Shot because they want how something MOVES (speed, camera, action, timing, direction) changed. Never how its still or picture looks: that is revise-still. A request to change motion AND get a new take is revise-motion; the take comes after they save the new instruction.",
    "- revise-still: prepare a revised opening-still instruction for a Shot because they want how its PICTURE looks changed: light, mood, colour, framing, what is in the frame. The Director proposes the words for them to review; nothing is saved or drawn. Put what to change in `changes` and what to keep in `keep`; only words they give as the NEW instruction (after a colon, or 'use exactly', 'change it to', 'say:') go in `args.exactWords`. A quoted thing to keep or to change ('keep the \"red scarf\"', 'make the \"sky\" darker') is not the new instruction: it goes in `keep` or `changes`.",
    "- compare-takes: discuss or compare a Shot's existing takes from what is recorded (the Studio cannot watch video).",
    "- preserve: they only state what must STAY as it is ('keep the opening image', 'no, keep the still', 'leave the camera alone') and ask for nothing to be done now. Put it in `keep`. It is never revise-motion by itself.",
    "- confirm: agreement to something the Studio offered that is still waiting (see 'waiting for the filmmaker' in the table). The Studio finds the offer in its records and shows it again; agreeing never creates a new take or draft.",
    "- discuss: a question, an opinion, a hypothetical or creative talk that needs none of the above.",
    "- clarify: you cannot tell which Shot they mean, or the request cannot be done as asked.",
    "- human-only: they ask the Studio to make a decision that is only theirs: judging or picking a take as the good or final one, approving a release, marking the film finished or complete. The Studio tells them it is theirs to record and does nothing.",
    ...(capabilities.length || notNow.length ? [
      "- studio: they want one of the Studio operations below done (not a Shot motion operation above). Put its name in `studioKind` and fill `args` only from what they said; every other argument is null. The Studio finds the film, story, question, board, cut or Shot it applies to in its records and shows them a card before anything is saved or created.",
      ...(capabilities.length ? ["Studio operations available now:", ...capabilities.map(row => `  - ${row.kind}: ${row.says}`)] : []),
      ...(notNow.length ? [input.planning
        ? "Studio operations NOT possible while this planning question waits (none of these can be chosen; when the words ask for one of them, choose discuss):"
        : "Studio operations NOT possible in this film right now (when one of these is what they ask for, still choose it: the Studio tells them why, and does nothing else):",
        ...notNow.map(row => `  - ${row.kind}: ${row.says} Not now: ${row.notNow}`)] : []),
      "Arguments: `seconds` a whole length in seconds ('two minutes' is 120); `filmName` a new film's name; `premise` what a new film is about; `note` their correction or request in words close to their own; `exactWords` ONLY words they quoted or said to use exactly as the new words, copied character for character, never written by you (a quoted thing they want kept is `keep`, never `exactWords`); `characterName`, `placeName` a name as they said it; `scope` 'movie' for the whole film's quality, 'coverage' for whether every Shot is covered; `amountSeconds` how much to take off; `edge` 'start' or 'end' of a clip; `shotNumber` a Shot or panel number they gave.",
    ] : []),
    "Rules: read casual, indirect, misspelled and corrective language for what the person wants, using the conversation. Resolve 'it', 'that one', 'her close-up', 'the walking shot' from the Shot labels, the conversation and what earlier turns resolved; give the Shot number in `shot` and quote the identifying words in `targetWords`. In `candidates` list EVERY Shot the identifying words could fit (for example, every Shot without a person for 'the empty one'); one entry only when exactly one fits. `shotEvidence` is 'number' only when the words contain the Shot's number. If they name a Shot number that is not in the table, still give that number. Put what they asked to change in `changes` and what they asked to keep in `keep`, in plain words; carry forward changes and keeps they stated in earlier turns that still apply to the same Shot. `camera` is 'still' when they want a fixed viewpoint (stationary, locked, the camera does not move even if the subject does), 'frame-subject' when they want the subject kept in frame or followed, 'move' for another camera movement, otherwise 'unspecified'. `agreesToPending` is true when the message agrees to an offer that is waiting rather than asking for something new (another take, a change); when it is true the operation is confirm. `pace` is 'slower' or 'faster' when they want the subject to move slower or faster than now (\'too fast\' means slower), otherwise 'unspecified'. Carry both forward like changes. `mode` is 'do-now' whenever they ask for the operation now, which is almost always: the Studio's own check and the filmmaker's approval before a render are normal steps, never a reason for another mode. 'hypothetical' ONLY for a question about what could be done ('what would you change if…'); 'deferred' ONLY when they say the operation itself should wait ('not yet', 'maybe later'). `presupposes` is 'earlier-approval' when the words rely on something they say they approved, said yes to or agreed earlier ('the version I approved', 'I said yes to it yesterday, just do that'); 'earlier-proposal' when they rely on something the Director proposed or prepared, or confirm one ('go ahead', 'yes, render it', 'do what you suggested'); 'existing-take' when they refer to a rendered take; otherwise 'nothing'. The Studio checks each against its records. If they say not to do something, list that operation in `declined` and do not choose it. A bare 'yes', 'ok' or 'go for it' is never an operation by itself: choose clarify. When `agreesToPending` is true and their words say WHAT they agree to ('that story', 'the new length', 'that place'), put that Studio operation in `studioKind` too (otherwise null). `requests`: each separate thing THIS message itself asks the Studio to do, copied from this message in its own words (at most 4), the one your operation carries out first and then any others it also asks for; agreement ('yes', 'use it', 'that's the one', 'let's go with that') is not a request, and nothing from an earlier turn is; empty when the message only agrees, answers or talks. Keep `reason` to one short sentence.",
    table ? `The film's Shots:\n${table}`
      /* r15 (PLANNING-CONTRACTS 5.3): in the planning phase only the question waiting is a studio operation (live-233: "a request
         about its story … is a studio operation" forced creative and records turns into Studio kinds). */
      : input.planning ? "The film has no Shots yet, so no Shot operation (inspect-shot, variation-take, reproduce-take, revise-motion, revise-still, compare-takes) is possible. Its planning is under way and one planning question is waiting for the filmmaker (described just before their words). A choice, an acceptance or a correction of THAT question is studio, with its operation; so is one of the Board operations the question's description names as available. Anything else (feelings, ideas, opinions, a question, a change to something the question does not show) is discuss. If the words are not about the question waiting or the Board, choose discuss."
      : "The film has no Shots yet, so no Shot operation (inspect-shot, variation-take, reproduce-take, revise-motion, revise-still, compare-takes) is possible: a request about its story, length, places or planning is a studio operation.",
    earlier ? `What earlier turns of this conversation resolved (recorded by the Studio):\n${earlier}` : "No earlier turn resolved a Shot.",
    input.focusedShot !== null ? `The Shot selected in the interface: ${input.focusedShot}.` : "No Shot is selected in the interface.",
  ].join("\n");
  return [{ role: "system", content: system }, ...input.recent.map(row => ({ role: row.role, content: row.text })),
    ...(input.state ? [{ role: "system" as const, content: input.state }] : []), { role: "user", content: input.text }];
}

/** The model's JSON as a reading, or why it is not one. Nothing is repaired or guessed. */
export function parseDirectorSemanticReading(raw: string): { readonly reading: DirectorSemanticReading } | { readonly error: string } {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { error: "not JSON" }; }
  const row = value as Record<string, unknown>;
  const ops = DIRECTOR_SEMANTIC_OPERATIONS as readonly string[];
  if (!row || typeof row !== "object" || !ops.includes(String(row.operation))) return { error: "no known operation" };
  const ints = (list: unknown) => Array.isArray(list) ? [...new Set(list.filter((n): n is number => Number.isInteger(n)))].slice(0, 12) : [];
  const words = (list: unknown) => Array.isArray(list) ? list.filter((c): c is string => typeof c === "string" && !!c.trim()).map(c => c.trim().slice(0, 160)).slice(0, 6) : [];
  return { reading: {
    operation: row.operation as DirectorSemanticOperation,
    shot: Number.isInteger(row.shot) ? row.shot as number : null,
    shotEvidence: (["number", "description", "conversation", "selected", "none"] as const).find(value => value === row.shotEvidence) ?? "none",
    targetWords: typeof row.targetWords === "string" ? row.targetWords.slice(0, 160) : "",
    candidates: ints(row.candidates), changes: words(row.changes), keep: words(row.keep),
    camera: (["still", "frame-subject", "move", "unspecified"] as const).find(value => value === row.camera) ?? "unspecified",
    agreesToPending: row.agreesToPending === true,
    pace: (["slower", "faster", "unspecified"] as const).find(value => value === row.pace) ?? "unspecified",
    mode: (["do-now", "hypothetical", "deferred"] as const).find(value => value === row.mode) ?? "do-now",
    presupposes: (["nothing", "existing-take", "earlier-approval", "earlier-proposal"] as const).find(value => value === row.presupposes) ?? "nothing",
    declined: Array.isArray(row.declined) ? row.declined.filter((op): op is DirectorSemanticOperation => ops.includes(String(op))) : [],
    reason: typeof row.reason === "string" ? row.reason.slice(0, 240) : "",
    studioKind: (DIRECTOR_STUDIO_KINDS as readonly string[]).includes(String(row.studioKind)) ? row.studioKind as DirectorStudioKind : null,
    args: parseDirectorStudioArgs(row.args),
    requests: Array.isArray(row.requests) ? row.requests.filter((c): c is string => typeof c === "string" && !!c.trim()).map(c => c.trim().slice(0, 160)).slice(0, 4) : [],
    intent: parseDirectorIntent(row.intent), stillWanted: parseDirectorStillWanted(row.stillWanted),
  } };
}
/** Words compared loosely (case, punctuation and spacing aside), to check a reading quotes the artist's own message. */
const loose = (text: string) => text.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A verb saying what is to STAY: a quote right after it is something to keep, never the new words (r15 recheck). */
const KEEP_VERB = /\b(?:keep|keeps|keeping|leave|leaves|leaving|preserve|preserves|preserving|retain|retains|retaining)\b/gi;
/** Words after a keep verb that turn the clause back to giving new words ("keep the outfit and change the words to …"). */
const NEW_WORDS_AFTER_KEEP = /\b(?:use|using|exactly|say|says|read|reads|to|replace|replaced|change|changed|instead|become|becomes)\b|:/i;
/** What stands right before a quote that is the request's OBJECT: a colon, "to", "exactly", "say", "use", "be", a Shot reference. */
const OBJECT_BEFORE_QUOTE = /(?:^|[:=]|\b(?:to|exactly|say|says|read|reads|use|using|with|as|be|is|becomes?|instruction|words|prompt|text)|\b(?:shot|still)\s*#?\s*\d+(?:['’]s)?(?:\s+(?:still|instruction|words|prompt))?)\s*$/i;
/**
 * THE ARTIST'S EXACT WORDS, only when they occur in the artist's own message `text` marked as exact (review r14, finding 8):
 * between quote marks (double, curly or single; SET14 f06), or the whole rest of the message after a colon. What is returned
 * is the artist's own text exactly as written (only the enclosing quote marks removed); the loose form only compares it with
 * the reading's copy. Never composed by the reading.
 *
 * r15 recheck: a quote that is something to KEEP is never the new words: one the reading put in `keep`, or one a keep verb
 * introduces in its clause ("keep the 'red scarf'"). With `object` (a Shot's still words) a quote counts only as the
 * request's object: right after a colon, "to", "exactly", "say", "use" or a Shot reference, or opening the message; a quoted
 * thing inside a described change ("make the 'sky' darker") is not.
 */
export function directorArtistExactWords(exactWords: string | null | undefined, text: string, options: { readonly keep?: readonly string[]; readonly object?: boolean } = {}): string | null {
  const bare = (value: string) => value.trim().replace(/^["“”'‘’]+|["“”'‘’]+$/g, "").trim().replace(/[.!]+$/, "");
  const words = exactWords ? bare(exactWords) : "";
  if (!words) return null;
  /* Something the reading recorded as to be kept. */
  const want = loose(words);
  if ((options.keep ?? []).some(row => ` ${loose(row)} `.includes(` ${want} `))) return null;
  const unquote = (value: string) => value.trim().replace(/^["“”'‘’]+|["“”'‘’]+$/g, "").trim();
  /* The words before a mark in the same clause; a keep verb there with nothing after it that gives new words keeps the quote. */
  const clauseBefore = (end: number) => { const before = text.slice(0, end), cut = Math.max(...[".", ";", "!", "?", ","].map(mark => before.lastIndexOf(mark))); return before.slice(cut + 1); };
  const keeps = (clause: string) => { const last = [...clause.matchAll(KEEP_VERB)].at(-1); return !!last && !NEW_WORDS_AFTER_KEEP.test(clause.slice((last.index ?? 0) + last[0].length)); };
  for (const match of text.matchAll(/["“]([^"“”]+)["”]|(?:^|[\s:(])['‘]([^'‘’]+)['’](?=[\s.,!?)]|$)/g)) {
    const inner = match[1] ?? match[2] ?? "";
    if (bare(inner) !== words) continue;
    const start = (match.index ?? 0) + match[0].length - inner.length - 2, clause = clauseBefore(start);
    if (keeps(clause)) return null;
    if (options.object && !OBJECT_BEFORE_QUOTE.test(text.slice(0, start).replace(/\s+$/, "")) && text.slice(0, start).trim()) return null;
    return unquote(inner);
  }
  const colon = text.indexOf(":"), after = colon >= 0 ? unquote(text.slice(colon + 1)) : "";
  if (!after || bare(after) !== words || keeps(clauseBefore(colon))) return null;
  return after;
}
/**
 * r15: THE REQUESTS THIS MESSAGE ITSELF MAKES, as the reading quoted them, kept only where the quote occurs in the artist's
 * own message (an earlier turn's words, or the reading's paraphrase, are not this message's request). Never executed.
 */
export function directorSemanticRequests(reading: Pick<DirectorSemanticReading, "requests"> | null | undefined, text: string): string[] {
  const said = ` ${loose(text)} `;
  return [...new Set((reading?.requests ?? []).filter(row => { const quote = loose(row); return !!quote && said.includes(` ${quote} `); }))];
}
/**
 * r15 (one operation per turn stays): what the message also asked that this turn does not do, said back as pending. The
 * first request is the one the operation carries out; each other one is named in the artist's words, as the Director's reading
 * ("As I read it, you also asked …", review r15, finding 12): the artist's own message stays the authority. Empty when none.
 */
export function directorSemanticPendingWords(reading: Pick<DirectorSemanticReading, "requests"> | null | undefined, text: string): string {
  const all = reading?.requests ?? [], first = loose(all[0] ?? ""), said = ` ${loose(text)} `;
  const rest = [...new Map(all.slice(1).map(row => [loose(row), row.trim().replace(/[.!?]+$/, "")] as const).filter(([key]) => !!key && key !== first)).values()];
  if (!rest.length) return "";
  /* Quoted only when they are the artist's own words; a paraphrase is named without quote marks. */
  const named = rest.map(row => said.includes(` ${loose(row)} `) ? `“${row}”` : row);
  const which = named.length === 1 ? named[0] : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
  return `As I read it, you also asked ${which}; ${rest.length === 1 ? "that is" : "those are"} not done yet, since I do one thing per turn. Say when you want ${rest.length === 1 ? "it" : "them"} next.`;
}
/** The reading's arguments, typed; anything malformed is null (never repaired or guessed). */
export function parseDirectorStudioArgs(value: unknown): DirectorStudioArgs {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const text = (key: string, max: number) => typeof row[key] === "string" && (row[key] as string).trim() ? (row[key] as string).slice(0, max) : null;
  const int = (key: string) => Number.isSafeInteger(row[key]) ? row[key] as number : null;
  return {
    seconds: int("seconds"), filmName: text("filmName", 120), premise: text("premise", 600), note: text("note", 600), exactWords: text("exactWords", 1200),
    characterName: text("characterName", 80), placeName: text("placeName", 120), view: text("view", 40),
    scope: row.scope === "coverage" || row.scope === "movie" ? row.scope : null,
    amountSeconds: typeof row.amountSeconds === "number" && Number.isFinite(row.amountSeconds) && row.amountSeconds > 0 ? row.amountSeconds : null,
    edge: row.edge === "start" || row.edge === "end" ? row.edge : null, shotNumber: int("shotNumber"),
  };
}

/**
 * THE APPLICATION'S DECISION on a reading: establish the Shot against the records and the artist's own words, and check what
 * the operation needs. The reading only proposes; this decides which existing owner (if any) is asked, or the one question.
 */
export type DirectorSemanticDecision =
  | { readonly kind: "owner"; readonly operation: "inspect-shot" | "reproduce-take" | "variation-take" | "revise-motion" | "compare-takes"; readonly shot: Shot;
      readonly established: "number" | "title" | "selected" | "conversation" | "description"; readonly checks: readonly string[] }
  | { readonly kind: "clarify"; readonly question: string; readonly reason: string; readonly checks: readonly string[] }
  /* r12: what must stay, noted against its Shot (or the conversation); nothing is prepared, changed or saved. */
  | { readonly kind: "noted"; readonly shot: Shot | null; readonly keep: readonly string[]; readonly checks: readonly string[] }
  /* r12: a bare go-ahead; the route finds what the Studio last offered in its records and re-presents its own card. */
  | { readonly kind: "confirm"; readonly shot: Shot | null; readonly shotNamed: boolean; readonly checks: readonly string[] }
  /* `focus`: the Shot the records establish for a conversation turn, so the answer is grounded in it (r12, the jetty answer). */
  | { readonly kind: "pass"; readonly reason: string; readonly checks: readonly string[]; readonly focus?: Shot | null }
  /* r14: one Studio operation, by catalogue kind, for its adapter to resolve and validate against the records. */
  | { readonly kind: "studio"; readonly studioKind: DirectorStudioKind; readonly args: DirectorStudioArgs; readonly checks: readonly string[];
      /* r15 journey: the reading's own Shot operation was a still revision (its Shot established by the Shot rules); the
         reading itself records that this message asks for a change of the picture. */
      readonly revision?: "still" | "still-confirmed";
      /* r16: the deciding kind the model named and the intent withheld (a choice asked with a change); the change is offered. */
      readonly withheld?: DirectorStudioKind;
      /** r17: a change to the story, routed to its revision; where no draft can be revised, the conversation answers instead. */
      readonly storyChange?: true }
  /* r14 (SET14 f13): a decision only the filmmaker records (a take verdict, release approval, Mark Film Complete). */
  | { readonly kind: "human-only"; readonly checks: readonly string[] };
export interface DirectorSemanticRecords {
  readonly approvalRecorded: (shot: Shot) => boolean;
  readonly proposalRecorded: (shot: Shot) => boolean;
  /** The artist's own words this turn and the earlier artist turns in the window (to verify a number the model says was typed). */
  readonly artistWords?: readonly string[];
  /** The Shot numbers earlier turns of this conversation resolved, as recorded (to verify a target carried forward). */
  readonly earlierShots?: readonly number[];
  /** The Shot selected in the interface, when one is. */
  readonly selectedShot?: number | null;
  /**
   * r15 recheck: the new still words the artist gave exactly in THIS message (the reading's `exactWords` as
   * `directorArtistExactWords` verifies them against it), when there are any: the Shot question then says they are previewed.
   */
  readonly artistExactWords?: string | null;
}
const TITLE_STOP = new Set(["the", "a", "an", "of", "to", "and", "in", "on", "at", "her", "his", "she", "he", "it", "one", "shot"]);
const titleWords = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
/** The Shot's whole title (its words in order, articles aside) appears in the artist's words, and no other Shot's does. */
function titleTyped(shot: Shot, words: readonly string[], shots: readonly Shot[]): boolean {
  const content = (label: string) => titleWords(label).filter(word => !TITLE_STOP.has(word));
  const appears = (label: string) => {
    const want = titleWords(label).filter((word, i) => !(i === 0 && (word === "the" || word === "a" || word === "an")));
    return want.length > 0 && words.some(text => ` ${titleWords(text).join(" ")} `.includes(` ${want.join(" ")} `));
  };
  if (content(shot.label).length < 2 || !appears(shot.label)) return false;
  return !shots.some(other => other.id !== shot.id && content(other.label).length > 0 && appears(other.label));
}
export function directorSemanticDecision(reading: DirectorSemanticReading, project: Pick<Project, "shots">, records: DirectorSemanticRecords): DirectorSemanticDecision {
  const checks: string[] = [];
  const shots = [...project.shots].sort((a, b) => a.index - b.index), count = shots.length;
  const label = (shot: Shot) => `Shot ${shot.index} (“${shot.label}”)`;
  const byIndex = (n: number) => shots.find(row => row.index === n) ?? null;
  /* HOW A TARGET IS ESTABLISHED, from the records and the artist's words, never from the model's say-so (r11, c17). */
  const establish = (shot: Shot, words: readonly string[] = records.artistWords ?? []): "number" | "title" | "selected" | "conversation" | "description" => {
    /* A number is the Shot's only when it is written as a Shot reference ("shot 3", "#3", "no. 3"), or is the whole target
       ("3"), never any number in the words ("2x slower", "5 seconds", "take 2"; review r11, finding 3). */
    const typed = new RegExp(`(?:\\b(?:shots?|sh|scene|clip|no\\.?)\\s*#?\\s*|#\\s*)${shot.index}(?!\\d|\\.\\d)`, "i");
    const bare = new RegExp(`^\\W*${shot.index}\\W*$`);
    if (words.some(text => typed.test(text)) || bare.test(reading.targetWords)) return "number";
    /* The artist typed the Shot's own title, of at least two content words, and no other Shot's title is in the words
       ("the silver shape one", "the walk-to-the-end shot"); a one-word title ("The water") is a description. */
    if (titleTyped(shot, words, shots)) return "title";
    if (records.selectedShot === shot.index) return "selected";
    /* r16 (SET15 s14: "that shot where she walks" became Shot 11, a waiting Shot an earlier conversation had settled): the
       conversation establishes a Shot only when the reading says the words point back to it AND they fit no other Shot. A
       fresh description stays a description, and is asked about before anything is prepared. */
    if ((records.earlierShots ?? []).includes(shot.index) && reading.shotEvidence === "conversation" && reading.candidates.every(index => index === shot.index)) return "conversation";
    return "description";
  };
  /* The Shot a conversation turn is about, when the records establish it (a description only when one Shot fits): the
     answer is grounded in it instead of in the Film's summary alone (r12: "lonely in that shot" answered from the treatment). */
  const grounded = (): Shot | null => {
    const shot = reading.shot === null ? null : byIndex(reading.shot);
    if (shot) return establish(shot) !== "description" || reading.candidates.length <= 1 ? shot : null;
    /* A conversation turn that names no Shot ("Why does she feel lonely here?") is about the Shot the conversation's latest
       validated turn established, from the records (live r12: the reading gave none and the answer used the Film's summary).
       Discussion only: an operation never takes its target this way. */
    const latest = reading.operation === "discuss" ? (records.earlierShots ?? []).at(-1) : undefined;
    return latest === undefined ? null : byIndex(latest);
  };
  /* r16: EVERY STUDIO CARD IS HELD TO THE WHOLE INTENT (`semantic-intent.ts`), whatever kind the model named. A choice or an
     acceptance asked together with a change becomes that change (the question's correction; its adapter says so when the
     question takes none); one the message does not decide (conditional, deferred, only a question) is not offered, and the
     conversation answers. */
  /* r17 (owner directive, item 4): A CHANGE TO THE STORY, asked while a planning question waits on a Film with no Shots, is
     the story's revision (its own owner: a new unadopted draft from the waiting or adopted story; `revise-story`), never a
     correction of that question and never left to the conversation alone. Only when every change asked is the story's. */
  const storyChange = () => { const changes = (reading.intent ?? []).filter(part => part.act === "corrects");
    return !shots.length && changes.length > 0 && changes.every(part => part.about === "story"); };
  const gatedStudio = (kind: DirectorStudioKind, check: string): DirectorSemanticDecision => {
    const gate = directorIntentGate(kind, reading.intent ?? []);
    if (kind === "request-correction" && gate.outcome === "hold" && storyChange())
      return { kind: "studio", studioKind: "revise-story", args: reading.args ?? DIRECTOR_STUDIO_NO_ARGS, checks: [`${check} held: ${gate.reason}`, "studio revise-story (the change is the story's)"], storyChange: true };
    /* The change goes to the owner that changes what was to be decided (review r16, finding 5): a planning question's own
       decision to that question's correction, a story adoption to the story's revision. Any other decision (a Board approval,
       a save, an asset) is not turned into a planning correction: the artist hears what was withheld, and nothing is offered. */
    /* A planning decision's change becomes that question's correction only when the change is about that question (live
       p3-warmer); otherwise it is said back like any other withheld decision. */
    const changeKind: DirectorStudioKind | null = isDirectorPlanningStudioKind(kind) ? (directorIntentGate("request-correction", reading.intent ?? []).outcome === "allow" ? "request-correction" : null)
      : kind === "adopt-story" ? "revise-story" : null;
    if (gate.outcome === "correct" && changeKind) return { kind: "studio", studioKind: changeKind, args: reading.args ?? DIRECTOR_STUDIO_NO_ARGS,
      checks: [`${check} withheld: ${gate.reason}`, `studio ${changeKind} (the change asked)`], withheld: gate.withheld };
    if (gate.outcome === "correct") return { kind: "clarify", question: directorWithheldDecisionAnswer(kind, reading.intent ?? [], (records.artistWords ?? [])[0] ?? "")
      + " Tell me the change you want and where, and I'll prepare that first.", reason: `${kind} withheld: ${gate.reason}`, checks: [`${check} withheld: ${gate.reason}`] };
    if (gate.outcome === "hold") return { kind: "pass", reason: `${gate.withheld} not offered: ${gate.reason}`, checks: [`${check} withheld: ${gate.reason}`], focus: grounded() };
    return { kind: "studio", studioKind: kind, args: reading.args ?? DIRECTOR_STUDIO_NO_ARGS, checks: [check] };
  };
  /* r17 (item 4): a story change the reading filed as conversation is still the story's revision, offered as its card; the
     conversation answers everything else. */
  if (reading.operation === "discuss" && storyChange() && !(reading.intent ?? []).some(part => part.act === "conditions" || part.act === "defers"))
    return { kind: "studio", studioKind: "revise-story", args: reading.args ?? DIRECTOR_STUDIO_NO_ARGS, checks: ["a story change read as conversation: studio revise-story"], storyChange: true };
  if (reading.operation === "discuss") return { kind: "pass", reason: "a conversation turn: the conversation answers it", checks, focus: grounded() };
  if (reading.operation === "human-only") return { kind: "human-only", checks: ["a decision only the filmmaker records; nothing is prepared"] };
  /* The reading named a Studio operation but filed it under a Shot operation with no Shot (SET14 f05: "which characters have
     reference pics so far?" read as inspect-shot + inspect-character-references): the named Studio operation is the request. */
  /* revise-still is itself the still preview's operation: its Shot is established by the rules below, never skipped here. */
  if (reading.studioKind && reading.shot === null && reading.operation !== "revise-still" && (DIRECTOR_SEMANTIC_SHOT_OPERATIONS as readonly string[]).includes(reading.operation) && reading.mode === "do-now")
    return gatedStudio(reading.studioKind, `studio ${reading.studioKind} (named under ${reading.operation} with no Shot)`);
  /* What must stay is noted, never drafted (r12, "Keep the opening image."); a go-ahead is matched against the records. */
  if (reading.operation === "preserve") return { kind: "noted", shot: grounded(), keep: reading.keep, checks: ["a preservation requirement; nothing is prepared"] };
  /* r13: agreement to a waiting offer is a confirmation whatever operation the model also named (live r12: "Yep, go for it."
     after a take proposal was read as variation-take and drew a new seed). The application finds and enforces the offer. */
  /* r16 (review r16, finding 1): AGREEMENT THAT ALSO ASKS FOR A CHANGE, SETS A CONDITION OR PUTS IT OFF IS NOT A BARE GO-AHEAD,
     whatever operation the model named. A change goes to the gate as the kind agreed to (or a correction of the planning
     question when none is named, on a Film with no Shots); a condition or a deferral offers nothing. */
  const acts = reading.intent ?? [], asksChange = acts.some(part => part.act === "corrects"), holdsOff = acts.some(part => part.act === "conditions" || part.act === "defers");
  if ((reading.operation === "confirm" || reading.agreesToPending) && holdsOff)
    return { kind: "pass", reason: "agreement made conditional or put off: nothing is offered now", checks: ["agreement with a condition or a deferral"], focus: grounded() };
  if (reading.operation === "confirm" && asksChange) {
    if (reading.studioKind) return gatedStudio(reading.studioKind, `studio ${reading.studioKind} (agreed to, with a change)`);
    if (!shots.length) return gatedStudio("request-correction", "a go-ahead with a change, on a Film with no Shots");
    return { kind: "clarify", reason: "agreement with a change", checks: ["a go-ahead that also asks for a change"],
      question: "You said yes and also asked for a change. Should I prepare that change first, instead of the offer that is waiting? Tell me which Shot and what should change. Nothing was done." };
  }
  if (reading.operation === "confirm" || reading.agreesToPending && !asksChange) {
    /* Named in THIS turn's words only (the first of `artistWords`); an earlier turn's "shot 4" does not name it now. */
    const shot = grounded(), how = shot ? establish(shot, (records.artistWords ?? []).slice(0, 1)) : null;
    /* Whether the artist's own words named the Shot (review r13, M5): a selected Shot never overrides the card just shown. */
    return { kind: "confirm", shot, shotNamed: how === "number" || how === "title", checks: ["a go-ahead; matched against the waiting offers in the records"] };
  }
  if (reading.declined.includes(reading.operation)) return { kind: "pass", reason: `the artist declined ${reading.operation}`, checks: ["declined operation not taken"], focus: grounded() };
  /* Asking what would happen, or putting it off, prepares nothing (r11): the conversation answers it. */
  /* …except a confirmation that the records cannot match ("yep go for it" with nothing proposed): it is answered by the
     question below, whatever mode the reading gave it (live r11: such turns read as clarify + deferred). */
  const confirming = reading.presupposes === "earlier-proposal" || reading.presupposes === "earlier-approval";
  if (reading.mode !== "do-now" && reading.operation !== "inspect-shot" && reading.operation !== "compare-takes" && !(reading.operation === "clarify" && confirming)) {
    return { kind: "pass", reason: `a ${reading.mode} request: nothing is prepared now`, checks: [`mode ${reading.mode}`], focus: grounded() };
  }
  /* r14: A STUDIO OPERATION is handed to its adapter (`semantic-studio.ts`), which resolves every target from the records,
     validates the command through its family's own parser, and decides direct or card. Nothing here trusts the kind. */
  if (reading.operation === "studio") {
    if (!reading.studioKind) return { kind: "pass", reason: "a Studio request that names no operation the Studio has", checks: ["no studio kind"], focus: grounded() };
    /* r16: THE CARD IS HELD TO THE WHOLE INTENT (`semantic-intent.ts`), whatever kind the model named. A choice or an
       acceptance asked with a change becomes that change; one the message does not decide (conditional, deferred, only a
       question) is not offered, and the conversation answers. */
    return gatedStudio(reading.studioKind, `studio ${reading.studioKind}`);
  }
  if (reading.shot !== null && !byIndex(reading.shot)) {
    checks.push(`Shot ${reading.shot} not found`);
    return { kind: "clarify", question: `This film has no Shot ${reading.shot}; it has ${count} Shot${count === 1 ? "" : "s"}, numbered 1–${count}. Which one did you mean?`, reason: "the named Shot does not exist", checks };
  }
  const shot = reading.shot === null ? null : byIndex(reading.shot);
  /* HOW THE TARGET IS ESTABLISHED, from the records and the artist's words, never from the model's say-so (r11, c17). */
  let established: ReturnType<typeof establish> | null = null;
  if (shot) {
    established = establish(shot);
    checks.push(`target ${label(shot)} established by ${established}${reading.shotEvidence !== established ? ` (the model said ${reading.shotEvidence})` : ""}`);
  }
  /* A description that fits more than one Shot is asked about, once, with the Shots it fits. */
  const fits = [...new Set([...(shot ? [shot.index] : []), ...reading.candidates])].map(byIndex).filter((row): row is Shot => !!row);
  if (established === "description" && fits.length > 1) {
    checks.push(`ambiguous between ${fits.map(row => row.index).join(", ")}`);
    return { kind: "clarify", question: `Do you mean ${fits.map(label).join(" or ")}?`, reason: "more than one Shot fits the words", checks };
  }
  /* A DESCRIPTION ALONE IS THE MODEL'S READING, NOT A RECORD (r10 c17: "the empty one" drafted for Shot 12 when four Shots are
     empty; the model listed one candidate). Nothing is PREPARED for it: the Shot is named and confirmed by its number. A read
     (inspect, compare) names its Shot in the answer, so it proceeds. */
  if (established === "description" && shot && PREPARING.has(reading.operation)) {
    checks.push(`description only: ${label(shot)} is confirmed before anything is prepared`);
    const what = reading.operation === "revise-motion" ? "prepare a revised motion instruction for it"
      : reading.operation === "revise-still" ? records.artistExactWords ? "preview your exact words for its opening still" : "propose revised words for its opening still"
      : reading.operation === "variation-take" ? "prepare a proposal for another take of it" : "prepare a proposal to reproduce its take";
    return { kind: "clarify", question: `Do you mean ${label(shot)}? Say yes and I'll ${what}, or tell me which Shot.`, reason: DIRECTOR_SEMANTIC_DESCRIPTION_REASON, checks };
  }
  if (reading.operation === "clarify" || !shot) {
    if (shot && fits.length <= 1) {
      checks.push(`resolved ${label(shot)}; the reading asked to clarify`);
      const approved = records.approvalRecorded(shot);
      return { kind: "clarify", reason: "the request cannot be done as asked",
        question: `${approved ? `${label(shot)} has a saved motion change on record.` : `I have no approved or saved motion change on record for ${label(shot)}, and nothing has been rendered from one.`} What would you like: see its current motion and takes, have me prepare a revised motion instruction, or a proposal for another take that you then authorize on its card?`, checks };
    }
    if (fits.length > 1) return { kind: "clarify", question: `Do you mean ${fits.map(label).join(" or ")}?`, reason: "more than one Shot fits the words", checks: [...checks, `ambiguous between ${fits.map(row => row.index).join(", ")}`] };
    if (confirming) return { kind: "clarify", reason: "a confirmation with nothing on record to confirm", checks: [...checks, "nothing waiting for a go-ahead"],
      question: `Nothing in this conversation is waiting for your go-ahead, and a yes typed here never starts a render. Which Shot do you mean, and what should I do: show its motion and takes, prepare a revised motion instruction, or propose another take that you then authorize on its card?` };
    return { kind: "clarify", question: count ? `Which Shot do you mean? This film has ${count} Shot${count === 1 ? "" : "s"} (1–${count}).` : "This film has no Shots yet, so there is no Shot to work on. What would you like to do with the film?", reason: "no Shot could be identified", checks };
  }
  /* The Shot selected in the interface is the request's recorded target; words naming ANOTHER Shot are asked about before
     anything is prepared (review r10, finding 4; checked here, ahead of the Shot's own requirements). */
  if (PREPARING.has(reading.operation) && records.selectedShot !== null && records.selectedShot !== undefined && records.selectedShot !== shot.index) {
    const selected = byIndex(records.selectedShot);
    if (selected) {
      checks.push(`selected Shot ${selected.index} differs from Shot ${shot.index}`);
      return { kind: "clarify", question: `You have ${label(selected)} selected, but your words point to ${label(shot)}. Which one should I work on?`, reason: "the selected Shot and the words differ", checks };
    }
  }
  /* What the words take for granted is read from the records, never assumed. */
  /* Only a take acts on an approval; a revision prepares a draft whatever was approved before (live r12: "keep the camera where
     it is" was read as presupposing one and a correction was refused). */
  if (reading.presupposes === "earlier-approval" && reading.operation !== "revise-motion" && reading.operation !== "revise-still" && !records.approvalRecorded(shot)) {
    checks.push("no approval recorded");
    return { kind: "clarify", question: `I have no approval on record for ${label(shot)} that I can act on: an earlier yes is not kept as an authorization, and a render is authorized only on its proposal card. Do you want me to prepare a revised motion instruction, or a proposal for another take with its current motion?`,
      reason: "the approval the words assume is not recorded", checks };
  }
  if (reading.presupposes === "earlier-proposal" && reading.operation !== "revise-motion" && reading.operation !== "revise-still" && !records.proposalRecorded(shot)) {
    checks.push("no earlier proposal recorded");
    return { kind: "clarify", question: `I don't have an earlier proposal for ${label(shot)} on record. Should I prepare a new motion instruction, or a proposal for another take with its current motion?`,
      reason: "the proposal the words assume is not recorded", checks };
  }
  /* r15 journey: A STILL REVISION, its Shot established above by the same rules as every Shot operation, is the still
     preview's Studio operation for that Shot (`semantic-studio.ts`, stillPreview): exact words the artist marked preview
     verbatim, a change described in words is the Director's proposal, and nothing is saved or drawn. It needs neither an
     opening still nor an idle Shot (a preview of words renders nothing); the adapter and the still owner check the rest. */
  if (reading.operation === "revise-still") {
    checks.push(`a still revision for ${label(shot)}: the still preview's Studio operation`);
    return { kind: "studio", studioKind: "preview-still-direction", args: { ...(reading.args ?? DIRECTOR_STUDIO_NO_ARGS), shotNumber: shot.index }, checks, revision: "still" };
  }
  const operation = reading.operation;
  if (PREPARING.has(operation)) {
    if (!shot.keyframe) {
      checks.push("no opening still");
      return { kind: "clarify", question: `${label(shot)} has no opening still yet, so there is nothing to animate. Make or choose its still first.`, reason: "an opening still is required", checks };
    }
    if (shot.status === "rendering" || shot.status === "queued") {
      checks.push("already rendering");
      return { kind: "clarify", question: `${label(shot)} is rendering now. Wait for it to finish, then ask again.`, reason: "a render is in flight for this Shot", checks };
    }
  }
  if ((operation === "reproduce-take" || operation === "variation-take") && !shot.motionPrompt?.trim()) {
    checks.push("no saved motion instruction");
    return { kind: "clarify", question: `${label(shot)} has no saved motion instruction. Should I prepare one?`, reason: "a take needs a saved motion instruction", checks };
  }
  return { kind: "owner", operation, shot, established: established ?? "description", checks };
}
