/**
 * EACH KIND OF DIRECTOR ANSWER HAS ITS OWN OUTPUT LIMIT (wave 2 step 3, owner requirement 4, 2026-11-24).
 *
 * One 600-token limit covered every general answer. The Director U3 replay (2026-11-24) cut 4 of the 35B's 8 complex
 * (X) answers there, thinking off, and the planner role refuses a cut answer outright; the U2 baseline (2026-11-23) cut
 * 2 of the 4B's 4 X answers there too, and the chat role shows a cut answer as if it were whole. Every other kind
 * finished far inside its limit, so only the structured plan's limit is raised.
 *
 * Measured answer lengths (tokens the model wrote: U2's 4B log, 2026-11-23, and U3's planner log for the 35B, two seeds):
 *   - factual (a greeting, explaining the step, an operation or unsupported ask that reached the model; probe classes T,
 *     O and U): n = 41, p50 115, p90 189, max 269, none cut. Limit 600, unchanged: 2.2 times the longest.
 *   - creative (a suggestion asked for; probe class C and take 7's built-Film turns): n = 28, p50 222, p90 311, max 381,
 *     none cut. Limit 600, unchanged: 1.6 times the longest.
 *   - plan (an ordered plan, a continuity check with repairs, every shot or scene to fix; probe class X): n = 12. Six
 *     finished at 184, 297, 348, 394, 576 and 579; six were cut at 600 (4 of the 35B's 8, 2 of the 4B's 4). Four of the
 *     cut ones stopped in their closing lines, about 650 to 700 in whole, and two in their fourth item of four or five,
 *     about 800 to 1,000. Limit 1,200: twice the longest finished answer, above every cut one's estimated whole.
 *   - starter (the first conversation's structured reply): n = 21, max 314; the schema bounds it. Limit 700, unchanged.
 * The callers outside this module keep their own limits: a story proposal 2,400 (n = 5, max 636, none cut), an edit-sequence
 * proposal 1,400 (the 35B's Editor proposals, C2E 2026-11-25: n = 28, max 779, none cut) and the motion specialist's draft
 * 1,400 (not measured by U2 or U3).
 *
 * What a larger limit costs is writing time on one 4B slot (MEASURED_REFERENCE §8dr: 14.7 to 32.5 tokens a second at one
 * slot with flash attention off, 9.4 under load at four): 1,200 tokens take 37 to 82 s at one slot and 128 s at the old
 * loaded rate, inside the answer deadline's 180 s of writing (`answer-deadline.ts`), which holds any rate above 6.7
 * tokens a second. An answer stops when it is finished, so the limit costs time only when an answer would otherwise
 * have been cut. On the Spark the pack keeps its 4,096-token cap whatever the limit; elsewhere a plan's pack is 600
 * tokens smaller, because the reservation is prompt and answer together (`directorPackBudgetTokens`).
 */
import { directorCreativeRequest } from "./project-facts";

export type DirectorAnswerOperation = "factual" | "creative" | "plan" | "starter";

export const DIRECTOR_ANSWER_BUDGETS: Readonly<Record<DirectorAnswerOperation, number>> = Object.freeze({
  factual: 600,
  creative: 600,
  plan: 1_200,
  starter: 700,
});

/*
 * A STRUCTURED CORRECTION PLAN: several steps, or every shot, scene, moment or place to check and repair. Probe class X's
 * two asks ("Recommend an ordered plan to fix this film's weakest shots…", "Help me check the story's continuity across
 * the places: which moments might break it, and how would you repair them?"). A single suggestion stays creative, a
 * whole-film one included: "How would you make the whole film stronger? Suggest the first change you would make."
 * Nor is a yes-or-no question about a break ("Is there a continuity break?"), or one remark followed by a single ask in
 * another clause ("Every scene feels too dark; can you improve it?") (review, 2026-11-24).
 */
const PLAN = [
  /\b(?:ordered|step[\s-]by[\s-]step|prioriti[sz]ed|numbered)\s+(?:plan|list|steps|fixes|changes|repairs)\b/i,
  /\bplan\s+(?:to|for)\s+(?:fix|repair|correct|improve|rework|revise|change|restructure)\w*\b/i,
  /\b(?:fix|repair|correction|change)\s+(?:plan|list)\b/i,
  /\bcontinuity\b[^.?!]{0,100}\b(?:repair|fix|correct)\w*\b|\b(?:repair|fix|correct)\w*\b[^.?!]{0,100}\bcontinuity\b/i,
  /\b(?:every|each|all(?:\s+of)?\s+(?:the|its|this\s+film['’]s))\s+(?:shots?|scenes?|moments?|places?)\b[^.?!;]{0,80}\b(?:fix|repair|break|weak|change|improve|correct)\w*/i,
  /\bwhich\s+(?:shots|scenes|moments|places)\b[^.?!]{0,60}\b(?:break|weak|fix|repair|wrong)\w*/i,
];
export function directorPlanRequest(text: string): boolean {
  return PLAN.some(pattern => pattern.test(text));
}

/** The operation a general answer is, from the artist's words: a plan, a creative suggestion, or a factual answer. */
export function directorAnswerOperation(text: string, options: { readonly motionReading?: boolean } = {}): Exclude<DirectorAnswerOperation, "starter"> {
  if (directorPlanRequest(text)) return "plan";
  return directorCreativeRequest(text) || options.motionReading ? "creative" : "factual";
}
