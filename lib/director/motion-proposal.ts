import { compileLtxI2vGuideV1, type LtxI2vGuideV1Fields } from "@/lib/projects/prompt-authorship";
import { motionPromptNameLeak, motionPromptRefusal } from "@/lib/projects/motion-prompt-policy";
import type { Project, Shot } from "@/lib/projects/types";
import { directorRequestMoodAt } from "./message-intent";

/** A motion reply this parser refuses; its message is written for the artist (P0 #18). */
export class DirectorMotionReplyError extends Error {
  constructor(message: string) { super(message); this.name = "DirectorMotionReplyError"; }
}

/** One optional creative proposal, never a model-authored execution command. */
export interface DirectorMotionReply {
  readonly reply: string;
  readonly fields: LtxI2vGuideV1Fields | null;
  readonly error?: string;
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: readonly string[]) => Object.keys(value).sort().join() === [...expected].sort().join();
const shape = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const marker = (mode: string) => shape({ mode: { const: mode } });
// Large decoder repetitions exceed this installation's grammar limits. The
// existing compiler still enforces its exact accepted text-length contract.
const text = shape({ mode: { const: "text" }, text: { type: "string", minLength: 1 } });
export const DIRECTOR_MOTION_REPLY_SCHEMA = shape({
  reply: { type: "string", minLength: 1 },
  motionProposal: { anyOf: [{ type: "null" }, shape({ fields: shape({
    initialFraming: marker("source-owned"), action: text,
    interaction: { anyOf: [text, marker("not-applicable")] },
    performance: { anyOf: [text, marker("not-applicable")] },
    camera: { anyOf: [text, marker("static")] },
    audio: { anyOf: [text, marker("not-applicable")] }, atmosphere: marker("source-owned"),
  }) })] },
});
export const DIRECTOR_MOTION_DRAFT_REPLY_SCHEMA = shape({
  ...DIRECTOR_MOTION_REPLY_SCHEMA.properties,
  motionProposal: (DIRECTOR_MOTION_REPLY_SCHEMA.properties.motionProposal as { anyOf: readonly unknown[] }).anyOf[1],
});

/** A requested draft uses the same closed fields, without the advice-only exit. */
export function directorMotionDraftRequested(message: string): boolean {
  for (const request of message.matchAll(/\b(?:prepare|draft|write)\s+(?:(?:a|the|my|one|new|revised|corrected|exact|replacement|shot\s*#?\s*\d+['’]s)\s+){0,5}(?:motion|animation)(?:\s+(?:instruction|prompt|direction)s?)?\b/gi)) {
    const before = message.slice(0, request.index).split(/[.!?;\n]/).at(-1)!;
    if (/\bhow\s+(?:to|(?:should|can|could|would|do|does|did)\s+(?:I|we|you))\s*(?:best\s+)?$/i.test(before)
      || /\b(?:explain|describe|discuss|show|teach|tell)\b[^.!?;\n]*\bhow\b[^.!?;\n]*$/i.test(before)) continue;
    if (/\b(?:do\s+not|don't|never)\s+(?:please\s+)?$/i.test(before)) continue;
    /* V1 closeout (C3): a draft asked for later, hedged, on a condition or in someone else's words, or taken back after it
       ("Later, once the stills are settled, I'll want you to draft the motion for Shot 18. Not now."), is not asked now. */
    if (directorRequestMoodAt(message, request.index)) continue;
    return true;
  }
  return false;
}

/** Ordinary revision language requires an authoritative current candidate first. */
export function directorMotionCandidateRevisionRequested(message: string): boolean {
  // A question about editing, a decline, or a save/render command alone is not
  // authorization to spend the candidate's one specialist completion.
  const wording=message.replace(/[‘’]/g,"'");
  if (/^\s*(?:why|how|what|when|where|which|should\s+(?:I|we))\b/i.test(wording)) return false;
  if (/\b(?:fix|revise|rewrite|correct|adjust|update|change|improve)\s+(?:that|this|the)\s+(?:image|still|photo|story|asset|location|character|pitch|project|style)\b/i.test(wording)) return false;
  for (const request of wording.matchAll(/\b(?:fix|revise|rewrite|correct|adjust|update|change|improve)\s+(?:that|this|it|the\s+(?:draft|candidate|proposal|wording|instruction))\b/gi)) {
    const before=wording.slice(0,request.index).split(/[.!?;\n]/).at(-1)!;
    if (/\b(?:do\s+not|don't|never|not\s+to|without|how\s+(?:to|would\s+you|could\s+you))\s*(?:please\s+)?$/i.test(before)) continue;
    if (/\b(?:do\s+not|don't)\s+want\s+(?:you\s+)?to\s*$/i.test(before)
      || /\b(?:explain|describe|discuss|show|teach|tell)\b[^.!?;\n]*\b(?:how|why)\b[^.!?;\n]*$/i.test(before)) continue;
    return true;
  }
  return false;
}

/** Eligibility selects an existing resource; language alone grants no mutation. */
export function directorMotionProposalRequested(project: Project, focus: Shot | null, message: string, candidateFeedback = false): boolean {
  if (!focus?.keyframe || !project.shots.some(shot => shot.id === focus.id)) return false;
  // One preview belongs to the selected resource. A later Shot may describe
  // continuity without being the resource the artist asks us to revise.
  if (/\b(?:shots?|scenes?)\s*#?\s*\d+\s*(?:[-–—,]|and|to|through)\s*#?\s*\d+/i.test(message)) return false;
  for (const mention of message.matchAll(/\b(?:shots?|scenes?)\s*#?\s*(\d+)\b/gi)) {
    if (Number(mention[1]) === focus.index) continue;
    const at = mention.index!;
    const before = message.slice(0,at).split(/[.!?;\n]/).at(-1)!
      .replace(/[\s\S]*\b(?:shots?|scenes?)\s*#?\s*\d+\b/i, "");
    const after = message.slice(at+mention[0].length).split(/[.!?;\n]/)[0];
    const preserved = /\b(?:do\s+not|don't|never)\s+(?:(?:change|revise|edit|touch|alter|the|motion|animation|clip|instruction|for|in|of)\s*)+$/i.test(before);
    const contextual = /\b(?:unlike|before|after|until|continuity\s+(?:with|for)|instead\s+of|rather\s+than|compared\s+(?:with|to))\s*$/i.test(before);
    if (preserved || contextual) continue;
    const explicitBefore = /\b(?:fix|revise|change|improve|adjust|correct|rewrite|edit|review|prepare|draft|write|animate)\b[^.!?;\n]*$/i.test(before);
    const explicitAfter = /^\s*(?:,\s*(?:please\s+)?(?:fix|revise|change|prepare|draft|review)\b|(?:['’]s\s+)?(?:(?:motion|animation|clip|instruction)\s+)?(?:(?:should|must|will|needs?)(?:\s+to)?\s+(?:be\s+)?)?(?:chang(?:e|ed)|revis(?:e|ed)|fix(?:ed|ing)?|edit(?:ed|ing)?|rewrit(?:e|ten)|prepar(?:e|ed)|animat(?:e|ed)|adjust(?:ed)?|improv(?:e|ed)|correct(?:ed)?)\b)/i.test(after)
      || /^\s+(?:needs?|requires?)\s+(?:a\s+)?(?:new|revised|corrected|different|updated)\s+(?:motion|animation|clip|instruction)\b/i.test(after)
      || /\b(?:motion|animation|clip|instruction)\b[^.!?;\n]*\b(?:changed|revised|fixed|edited|adjusted|rewritten|corrected|prepared)\b/i.test(after);
    if (explicitBefore || explicitAfter) return false;
    const reservedAction = /\bonly\s*$/i.test(before) && /^\s+\w/i.test(after);
    const laterReference = /^\s+(?:is|remains?|will\s+be)\s+(?:the\s+)?(?:next|following|later|previous)\b|^\s+(?:for|as)\s+(?:continuity|reference|comparison)\b/i.test(after);
    if (!reservedAction && !laterReference) return false;
  }
  return candidateFeedback && directorMotionCandidateRevisionRequested(message) || /\b(?:motion|animation|animate|movement|clip|video)\b/i.test(message)
    && /\b(?:fix|revise|change|improve|adjust|help|suggest|propose|prepare|draft|write|correct|rewrite|approach|try|want|should|needs?|crouch|lower|move)\b/i.test(message);
}

/**
 * THE REPLY'S FORMAT (third check of plain names, 2026-11-24): the envelope and its fields, an output-format and schema
 * description the plain-names guard reads as a directive whole (`DirectorInstruction`'s `format`). The rules after it
 * are read clause by clause, so a statement of how a draft works stays a fact.
 */
export const DIRECTOR_MOTION_REPLY_FORMAT: readonly string[] = Object.freeze([
  "Return only the supplied envelope. reply: two plain filmmaking sentences; names and Shot labels are allowed there. motionProposal: the selected Shot only, required when the schema requires it; null only when permitted for clarification.",
  "The next line is a format-only field example, never source material or a candidate. Never copy its person, action or object.",
  `FORMAT_ONLY_FIELD_EXAMPLE_JSON: ${JSON.stringify({ reply: "Mara turns the wheel.", action: { mode: "text", text: "The potter turns the wheel." }, audio: { mode: "not-applicable" } })}`,
  "In real fields.*.text use this Shot's accepted unnamed forms alone: no names, aliases or identity parentheses. Check every field; no later name replacement occurs. Keep initialFraming and atmosphere source-owned.",
  "Field ownership: action.text describes physical subject movement and its intended ending only. camera.text describes viewpoint movement and framing only. Put each complete camera instruction in camera.text once; never repeat it in action.text. Preserve every requested physical action, stopping point and spatial relationship explicitly rather than replacing it with framing prose.",
  'For unspecified audio use audio:{"mode":"not-applicable"}, never text claiming silence or describing instruction status.',
]);
/** The specialist's rules beside the format. */
export const DIRECTOR_MOTION_REPLY_RULES: readonly string[] = Object.freeze([
  "Reserving a later Shot's distinct event does not cancel this Shot's artist-requested preparatory action. Preserve the requested movement and stopping point, rather than making it passive. Write wanted visible action positively. The following Shot is continuity only.",
  "Camera words are guidance, never a guarantee of static framing, travel amount or subject retention. Review notes are reports, not pixels you saw; manual KEEP alone is not artist approval. A draft changes nothing and grants no render allowance or visual approval. Keep IDs, hashes and API/internal labels in technical evidence only.",
]);
export const DIRECTOR_MOTION_REPLY_GUIDANCE = [...DIRECTOR_MOTION_REPLY_FORMAT, ...DIRECTOR_MOTION_REPLY_RULES].join("\n");

/** Comparison only: never edit the model's fields or the shared compiler. */
function repeatedCameraSentence(fields: LtxI2vGuideV1Fields): boolean {
  if (fields.camera.mode !== "text") return false;
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  const sentences = (text: string) => [...segmenter.segment(text)]
    .map(row => row.segment.trim().replace(/\s+/gu, " ").toLowerCase())
    .filter(sentence => /[.!?]["”']?$/u.test(sentence)
      && (sentence.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= 3);
  const action = fields.action.text.trim().replace(/\s+/gu, " ").toLowerCase();
  return sentences(fields.camera.text).some(sentence => {
    // A complete camera instruction can also be copied after “while” or “as”
    // inside an action sentence. Compare its exact wording at word boundaries;
    // terminal punctuation is not part of that wording. No similarity matching.
    const wording = sentence.replace(/[.!?]["”']?$/u, "");
    const escaped = wording.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "u").test(action);
  });
}

export function parseDirectorMotionReply(raw: string, project: Project, shot: Shot, requireProposal = false): DirectorMotionReply {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new DirectorMotionReplyError("The Director did not return a readable motion proposal. Nothing was saved to the Shot."); }
  if (!object(value) || !keys(value, ["reply", "motionProposal"]) || typeof value.reply !== "string" || !value.reply.trim()) {
    throw new DirectorMotionReplyError("The Director's motion reply contains unsupported or missing fields. Nothing was saved to the Shot.");
  }
  if (value.motionProposal === null) {
    if (requireProposal) throw new DirectorMotionReplyError("The Director did not return the motion instruction you requested. Nothing was saved to the Shot.");
    return { reply: value.reply, fields: null };
  }
  const refusal = (error: string): DirectorMotionReply => ({ reply: value.reply as string, fields: null, error });
  const proposal = value.motionProposal;
  if (!object(proposal) || !keys(proposal, ["fields"])) return refusal("The proposed motion contains unsupported fields; no actionable preview was issued.");
  const compiled = compileLtxI2vGuideV1(proposal.fields);
  if (!compiled.ok) return refusal(compiled.issues.map(issue => issue.message).join(" "));
  if (compiled.fields.initialFraming.mode !== "source-owned" || compiled.fields.atmosphere.mode !== "source-owned") {
    return refusal("This motion proposal changes the opening. Keep its framing and atmosphere source-owned before reviewing a motion-only revision.");
  }
  if (repeatedCameraSentence(compiled.fields)) {
    return refusal("The model repeated a complete camera sentence in action.text and camera.text. No candidate was issued; the original model output is preserved. Review a new draft rather than silently deduplicating it.");
  }
  if (compiled.fields.audio.mode === "silence") return refusal("This motion-only proposal cannot infer an audio-design decision. Review audio separately.");
  const leak = motionPromptNameLeak(project, { ...shot, motionPrompt: compiled.motionPrompt });
  if (leak) return refusal(leak.message);
  const invalid = motionPromptRefusal(compiled.motionPrompt);
  return invalid ? refusal(invalid) : { reply: value.reply, fields: compiled.fields };
}
