/**
 * THE MOTION SPECIALIST'S DRAFT, CHECKED AGAINST WHAT THE ARTIST ASKED (owner, round 12, 2026-11-29).
 *
 * Measured on the r11 journey: "She was moving too fast" came back as the saved "walks slowly… at a calm, steady pace"
 * copied into two fields, with "The camera follows her movement along the wall." added; the take tracked off its still.
 * The specialist had been told "slower" in a prose note and nothing checked what it returned. Three layers now:
 *
 *  1. THE SCHEMA IS BUILT FROM THE READING. The 35B's reading carries `camera` (still / move / unspecified) and `pace`
 *     (slower / faster / unspecified). A held camera admits only `{"mode":"static"}` (the compiler's measured framing
 *     sentence, §8v); an unrequested camera admits static or the saved camera wording exactly; a move admits text.
 *  2. DETERMINISTIC CHECKS on the exact fields and the compiled instruction: a camera that moves against the request, a
 *     camera move nobody asked for, a sentence said twice, a pace change that leaves the saved wording in place.
 *  3. THE LOCAL 35B CHECKS THE MEANING: for each requested change, whether the proposed words make it, and for each keep,
 *     whether it holds (structured JSON). Words only: a correct instruction is not proof the pixels will follow it.
 *
 * A draft that fails is never offered as satisfying the request (the route says what failed and offers no Save).
 */
import type { LtxI2vGuideV1Fields } from "@/lib/projects/prompt-authorship";
import { DIRECTOR_MOTION_DRAFT_REPLY_SCHEMA } from "./motion-proposal";
import { HELD_FRAMING_PHRASE } from "@/lib/projects/presets";

export type DirectorMotionCamera = "still" | "frame-subject" | "move" | "unspecified";
export type DirectorMotionPace = "slower" | "faster" | "unspecified";
/** What the Director's reading handed the specialist (`admittedBy` on the draft request). */
export interface DirectorMotionAsked {
  readonly changes?: readonly string[]; readonly keep?: readonly string[];
  readonly camera?: DirectorMotionCamera; readonly pace?: DirectorMotionPace;
}

type Schema = Record<string, unknown> & { properties: Record<string, unknown> };
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The draft schema for this request: the camera field admits only what the artist's request allows. */
export function directorMotionDraftSchemaFor(asked: DirectorMotionAsked | null, savedCamera: string | null): Record<string, unknown> {
  const schema = clone(DIRECTOR_MOTION_DRAFT_REPLY_SCHEMA) as unknown as Schema;
  if (!asked) return schema;
  const fields = ((schema.properties.motionProposal as Schema).properties.fields as Schema).properties;
  const staticCamera = { type: "object", additionalProperties: false, required: ["mode"], properties: { mode: { const: "static" } } };
  const textCamera = (text?: string) => ({ type: "object", additionalProperties: false, required: ["mode", "text"],
    properties: { mode: { const: "text" }, text: text === undefined ? { type: "string", minLength: 1 } : { const: text } } });
  const camera = asked.camera ?? "unspecified";
  /* A fixed viewpoint has no measured instruction; the held-framing sentence (static) is the closest and is reported as a
     tradeoff, never as meeting it (r13). Keeping the subject framed is what that sentence was measured to do (§8v). */
  fields.camera = camera === "still" || camera === "frame-subject" ? staticCamera
    : camera === "move" ? { anyOf: [textCamera(), staticCamera] }
    : savedCamera ? { anyOf: [staticCamera, textCamera(savedCamera)] } : staticCamera;
  return schema;
}

const SENTENCE = /(?<=[.!?]["”']?)\s+/u;
const norm = (text: string) => text.trim().replace(/\s+/gu, " ").replace(/[.!?]["”']?$/u, "").toLowerCase();
const sentences = (text: string) => text.split(SENTENCE).map(norm).filter(row => row.split(" ").length >= 3);

/** What the exact draft contradicts or leaves unchanged, from its fields and compiled text alone. */
export function directorMotionDraftChecks(input: { readonly fields: LtxI2vGuideV1Fields; readonly motionPrompt: string; readonly saved: string | null;
  readonly savedCamera: string | null; readonly asked: DirectorMotionAsked }): string[] {
  const out: string[] = [];
  const { fields, asked } = input, camera = asked.camera ?? "unspecified", pace = asked.pace ?? "unspecified";
  if (camera === "still" && fields.camera.mode !== "static") out.push("the camera moves although you asked for it to stay still");
  /* A requested move must be written (review r12, M5): a static draft for "the camera follows her" does not make it. */
  if (camera === "move" && fields.camera.mode !== "text") out.push("it does not write the camera move you asked for");
  if (camera === "unspecified" && fields.camera.mode === "text" && norm(fields.camera.text) !== norm(input.savedCamera ?? "")) out.push("it adds a camera move you did not ask for");
  /* A field's mode written as its text ("not-applicable") would reach the renderer as words (live r12). */
  if (([fields.action, fields.interaction, fields.performance, fields.camera, fields.audio] as const)
    .some(field => field.mode === "text" && /^\W*(?:not[- ]applicable|source[- ]owned|static|n\/?a)\W*$/i.test(field.text))) out.push("a field holds a placeholder instead of words");
  const said = ([fields.action, fields.interaction, fields.performance, fields.camera] as const)
    .flatMap(field => field.mode === "text" ? sentences(field.text) : []);
  if (said.length !== new Set(said).size) out.push("it says the same sentence twice");
  if (pace !== "unspecified" && input.saved) {
    const kept = sentences(input.saved), proposed = new Set(sentences(input.motionPrompt));
    if (kept.length && kept.every(row => proposed.has(row))) out.push(`it keeps the saved wording that sets her current pace, so nothing makes the movement ${pace}`);
  }
  return out;
}

/**
 * r13: WHAT THE STUDIO CANNOT PROMISE, said beside the draft. §8v measured the held-framing sentence ("Handheld camera, small
 * constant drift, never leaving the subject.") as face width held 0.97x on a subject who stayed in place: the subject's SCALE
 * holds; the viewpoint drifts by design, and on a walking subject "never leaving the subject" follows her (the r11 and r12
 * journeys). "Hold steady" failed (0.61x) and locked-off wording held about 5 of 12. So a fixed viewpoint is never met by
 * any instruction the Studio has measured.
 */
export function directorMotionDraftTradeoffs(input: { readonly fields: LtxI2vGuideV1Fields; readonly asked: DirectorMotionAsked;
  readonly pace?: DirectorMotionPaceEffect | null; readonly shotSeconds?: number | null }): string[] {
  const out: string[] = [];
  if (input.asked.camera === "still" && input.fields.camera.mode === "static") {
    out.push("a fixed viewpoint: the camera sentence keeps her framed (“never leaving the subject”), so if she moves the camera follows her. No instruction measured here holds a fixed viewpoint; asking for stillness in words held about 5 times in 12");
  }
  const p = input.pace;
  if (input.asked.pace === "slower" && p?.velocity === "slower" && p.distance === "same") {
    out.push(`the same ending at a slower pace: she still reaches the same end within the Shot's ${input.shotSeconds ? `${input.shotSeconds} seconds` : "length"}, so the model may compromise (stop short or speed up). A slower walk to the same end needs a longer Shot; or she covers less of the way`);
  }
  return out;
}

/** The 35B's check of the meaning: the request, item by item, against the proposed words. */
export const DIRECTOR_MOTION_VERIFY_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false, required: ["changes", "keeps", "contradictions", "pace"],
  properties: {
    changes: { type: "array", maxItems: 8, items: { type: "object", additionalProperties: false, required: ["asked", "addressed", "how"],
      properties: { asked: { type: "string", maxLength: 160 }, addressed: { type: "boolean" }, how: { type: "string", maxLength: 200 } } } },
    keeps: { type: "array", maxItems: 8, items: { type: "object", additionalProperties: false, required: ["asked", "kept", "how"],
      properties: { asked: { type: "string", maxLength: 160 }, kept: { type: "boolean" }, how: { type: "string", maxLength: 200 } } } },
    contradictions: { type: "array", maxItems: 6, items: { type: "string", maxLength: 200 } },
    /* r13: what the words do to the subject's movement, kept apart (a pause is not slower walking). */
    pace: { type: "object", additionalProperties: false, required: ["velocity", "pauses", "distance", "how"], properties: {
      velocity: { type: "string", enum: ["slower", "faster", "same", "unclear"] }, pauses: { type: "string", enum: ["added", "removed", "same"] },
      distance: { type: "string", enum: ["shorter", "same", "longer", "unclear"] }, how: { type: "string", maxLength: 200 } } },
  },
});
export interface DirectorMotionPaceEffect { readonly velocity: "slower" | "faster" | "same" | "unclear"; readonly pauses: "added" | "removed" | "same"; readonly distance: "shorter" | "same" | "longer" | "unclear"; readonly how: string }
export interface DirectorMotionVerification {
  readonly changes: readonly { readonly asked: string; readonly addressed: boolean; readonly how: string }[];
  readonly keeps: readonly { readonly asked: string; readonly kept: boolean; readonly how: string }[];
  readonly contradictions: readonly string[];
  readonly pace?: DirectorMotionPaceEffect | null;
}

/** The requirements the check is asked about: the reading's own words plus its camera and pace, said plainly. */
export function directorMotionRequirements(asked: DirectorMotionAsked): { readonly changes: string[]; readonly keeps: string[] } {
  const changes = [...asked.changes ?? []], keeps = [...asked.keep ?? []];
  if (asked.pace === "slower") changes.push("the movement the artist asked about is slower than in the saved instruction");
  if (asked.pace === "faster") changes.push("the movement the artist asked about is faster than in the saved instruction");
  /* The camera is the Studio's to check from the field itself (a held camera is `static`, which compiles to the measured
     framing sentence); the meaning check is not asked about it (live r12: it read that sentence as a camera move). */
  return { changes: [...new Set(changes)], keeps: [...new Set(keeps)] };
}

export function directorMotionVerifyMessages(input: { readonly saved: string | null; readonly proposed: string; readonly asked: DirectorMotionAsked }) {
  const want = directorMotionRequirements(input.asked);
  /* The Studio owns the camera only when the reading named it (held or moved): then the field decides it, deterministically.
     A camera request the reading did not mark is the meaning check's to judge (review r12, M5). */
  const studioCamera = input.asked.camera === "still" || input.asked.camera === "frame-subject";
  return [
    { role: "system" as const, content: [
      "You check a proposed motion instruction for an image-to-video model against what a filmmaker asked for. You judge the WORDS only: whether the proposed instruction, read by the video model, asks for each requested change and keeps each thing that must stay. You never judge or imagine the video.",
      "A change is addressed only when the proposed words differ from the saved words in a way that asks for it. Repeating or lightly rewording the saved words does not address a change. Report a contradiction when any proposed sentence asks for the opposite of a requirement (for example camera movement when the camera must stay still).",
      studioCamera ? `The sentence "${HELD_FRAMING_PHRASE}" is the Studio's own framing sentence and is checked by the Studio, not here: for a requested item about the camera, the view or the framing answer addressed or kept = true with how = "checked by the Studio from the camera field".`
        : "Judge requested camera items like any other, against every sentence of the proposed instruction, the camera sentence included.",
      "An item to keep that is not about how things move (the opening image, a take, a record) is kept unless the proposed words contradict it.",
      "In `pace`, judge the subject's movement against the saved words separately: velocity (how fast it moves while moving), pauses, and distance (how far it gets by the end). A pause or a shorter distance is not slower velocity. A slower-pace change is addressed only when velocity is slower.",
      "For each item, quote or name the proposed words that address or keep it in `how`, or say what is missing.",
    ].join("\n") },
    { role: "user" as const, content: [
      `SAVED instruction: ${JSON.stringify(input.saved ?? "(none)")}`,
      `PROPOSED instruction: ${JSON.stringify(input.proposed)}`,
      `REQUESTED CHANGES (one entry each in \`changes\`):\n${want.changes.map(row => `- ${row}`).join("\n") || "- (none)"}`,
      `MUST STAY (one entry each in \`keeps\`):\n${want.keeps.map(row => `- ${row}`).join("\n") || "- (none)"}`,
    ].join("\n\n") },
  ];
}

function paceOf(value: unknown): DirectorMotionPaceEffect | null {
  const row = value as Record<string, unknown> | null;
  if (!row || typeof row !== "object") return null;
  const velocity = (["slower", "faster", "same", "unclear"] as const).find(v => v === row.velocity), pauses = (["added", "removed", "same"] as const).find(v => v === row.pauses);
  const distance = (["shorter", "same", "longer", "unclear"] as const).find(v => v === row.distance);
  return velocity && pauses && distance ? { velocity, pauses, distance, how: typeof row.how === "string" ? row.how.slice(0, 200) : "" } : null;
}
export function parseDirectorMotionVerification(raw: string): DirectorMotionVerification | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const row = value as Record<string, unknown>;
  if (!row || typeof row !== "object" || !Array.isArray(row.changes) || !Array.isArray(row.keeps) || !Array.isArray(row.contradictions)) return null;
  const str = (v: unknown, n: number) => typeof v === "string" ? v.slice(0, n) : "";
  return {
    changes: row.changes.filter(item => item && typeof item === "object" && typeof (item as Record<string, unknown>).addressed === "boolean").slice(0, 8)
      .map(item => { const r = item as Record<string, unknown>; return { asked: str(r.asked, 160), addressed: r.addressed as boolean, how: str(r.how, 200) }; }),
    keeps: row.keeps.filter(item => item && typeof item === "object" && typeof (item as Record<string, unknown>).kept === "boolean").slice(0, 8)
      .map(item => { const r = item as Record<string, unknown>; return { asked: str(r.asked, 160), kept: r.kept as boolean, how: str(r.how, 200) }; }),
    contradictions: row.contradictions.filter((item): item is string => typeof item === "string" && !!item.trim()).map(item => item.slice(0, 200)).slice(0, 6),
    pace: paceOf(row.pace),
  };
}

/**
 * r12 (live): the full specialist context anchors the 35B to the saved wording (it copied "walks slowly… steady pace" on its
 * second attempt too, with the PACE requirement in front of it). The one second attempt is therefore a FOCUSED REWRITE by the
 * same local 35B: only the saved instruction, the requirements, the camera rule and the first draft's findings, the same
 * structured fields back.
 */
export function directorMotionRewriteMessages(input: { readonly saved: string | null; readonly firstDraft: string; readonly failures: readonly string[];
  readonly asked: DirectorMotionAsked; readonly savedCamera: string | null }) {
  const want = directorMotionRequirements(input.asked), camera = input.asked.camera ?? "unspecified";
  return [
    { role: "system" as const, content: [
      "You rewrite one motion instruction for an image-to-video model that animates an existing opening still. Make exactly the requested changes, keep everything else, and return the fields in the given JSON shape.",
      "action.text: the subject's visible movement and where it ends, in plain present-tense sentences. performance: only what action does not already say (breathing, expression), otherwise {\"mode\":\"not-applicable\"}. interaction: only physical contact with an object or another person, otherwise {\"mode\":\"not-applicable\"}. audio: {\"mode\":\"not-applicable\"}. A field with nothing to say uses that mode, never text. Write each sentence once. No names, no camera equipment, no numbers, settings or speed scores the model has no control for.",
      "A change in pace must be written as visibly different movement within the clip (how far the subject gets by the end, the length of steps or pauses), never by repeating or lightly rewording the saved words.",
      camera === "still" ? "camera: return {\"mode\":\"static\"}; describe no camera movement anywhere."
        : camera === "move" ? "camera: describe the requested movement in camera.text only, toward something visible in the picture."
        : input.savedCamera ? `camera: keep exactly ${JSON.stringify(input.savedCamera)} or return static.` : "camera: return {\"mode\":\"static\"}.",
      "reply: one plain sentence saying what changed.",
    ].join("\n") },
    { role: "user" as const, content: [
      `SAVED instruction: ${JSON.stringify(input.saved ?? "(none)")}`,
      `CHANGES TO MAKE:\n${want.changes.map(row => `- ${row}`).join("\n") || "- (none)"}`,
      `KEEP:\n${want.keeps.map(row => `- ${row}`).join("\n") || "- (nothing else named)"}`,
      `A FIRST DRAFT (rejected): ${JSON.stringify(input.firstDraft)}`,
      `WHY IT WAS REJECTED:\n${input.failures.map(row => `- ${row}`).join("\n")}`,
    ].join("\n\n") },
  ];
}

/** The draft's standing: it fails on any deterministic finding or any item the meaning check found unmet. */
export interface DirectorMotionDraftAssessment {
  readonly verdict: "satisfies" | "partial" | "fails" | "unverified";
  readonly checks: readonly string[];
  /** r13: what the draft cannot promise (a fixed viewpoint; a slower walk to the same end in the same seconds). */
  readonly tradeoffs?: readonly string[];
  readonly model: DirectorMotionVerification | null;
  readonly modelError: string | null;
  readonly roomPassId: string | null;
}
/** The meaning check answered every requirement it was asked about (review r12, M6: empty answers are not a pass). */
export function directorMotionVerificationComplete(model: DirectorMotionVerification, asked: DirectorMotionAsked): boolean {
  const want = directorMotionRequirements(asked);
  /* A pace request needs the check's pace reading (review r13, M2): without it "slower" would pass on a pause. */
  const paceNeeded = asked.pace === "slower" || asked.pace === "faster";
  return model.changes.length >= want.changes.length && model.keeps.length >= want.keeps.length && (!paceNeeded || !!model.pace);
}
export function directorMotionDraftVerdict(checks: readonly string[], model: DirectorMotionVerification | null, modelError: string | null, roomPassId: string | null,
  extra: { readonly asked?: DirectorMotionAsked; readonly tradeoffs?: readonly string[] } = {}): DirectorMotionDraftAssessment {
  /* A slower pace is met only by slower velocity (a pause or a shorter distance is not), when the check said what the words do. */
  const paceMissed = !!model && extra.asked?.pace === "slower" && model.pace && model.pace.velocity !== "slower" ? [`it does not make her move slower: ${model.pace.how || `velocity ${model.pace.velocity}, pauses ${model.pace.pauses}, distance ${model.pace.distance}`}`] : [];
  const unmet = !!model && (model.changes.some(row => !row.addressed) || model.keeps.some(row => !row.kept) || model.contradictions.length > 0);
  const tradeoffs = [...extra.tradeoffs ?? []];
  return { verdict: checks.length || unmet || paceMissed.length ? "fails" : !model ? "unverified" : tradeoffs.length ? "partial" : "satisfies",
    checks: [...checks, ...paceMissed], ...(tradeoffs.length ? { tradeoffs } : {}), model, modelError, roomPassId };
}
/** The failures in the artist's terms, deterministic first. */
export function directorMotionDraftFailures(assessment: DirectorMotionDraftAssessment): string[] {
  const model = assessment.model;
  return [...assessment.checks,
    ...(model?.changes.filter(row => !row.addressed).map(row => `it does not make this change: ${row.asked}${row.how ? ` (${row.how})` : ""}`) ?? []),
    ...(model?.keeps.filter(row => !row.kept).map(row => `it does not keep: ${row.asked}${row.how ? ` (${row.how})` : ""}`) ?? []),
    ...(model?.contradictions.map(row => `it contradicts the request: ${row}`) ?? [])];
}
