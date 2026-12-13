import "server-only";
/**
 * THE DIRECTOR WRITES A PROPOSED STILL INSTRUCTION (r15). The local 35B (the planner role, as the motion specialist uses it;
 * no other model is called and nothing falls back) drafts a revision of the Shot's CURRENT instruction from the filmmaker's
 * guidance; `still-proposal.ts` checks it deterministically, and the same 35B checks its meaning (structured). A draft that
 * fails gets ONE focused rewrite, told exactly why; a second failure is not offered. Every call is its own Room Pass.
 *
 * It reads and writes nothing else: the caller (`still-direction-commands.ts`) previews the offered words through the shared
 * still-direction preview, and only the filmmaker's own Save makes them the Shot's instruction.
 */
import { brainChat } from "@/lib/brain/client";
import { startRoomPass } from "@/lib/brain/room-pass";
import { DIRECTOR_STILL_PROPOSAL_SCHEMA, DIRECTOR_STILL_PROPOSAL_VERIFY_SCHEMA, directorStillProposalChecks, directorStillProposalMessages, directorStillProposalModelFailures,
  directorStillProposalRewriteMessages, directorStillProposalVerificationComplete, directorStillProposalVerifyMessages, parseDirectorStillProposalDraft,
  parseDirectorStillProposalVerification, type DirectorStillProposalDraft, type DirectorStillProposalVerification } from "./still-proposal";
import type { DirectorStillProposalGuidance } from "./still-direction-types";

const MODEL = /Qwen3[.]6-35B-A3B/i;
export interface DirectorStillProposalDependencies {
  readonly brain: typeof brainChat;
  readonly pass: typeof startRoomPass;
}
const DEFAULTS: DirectorStillProposalDependencies = { brain: brainChat, pass: startRoomPass };
let testDependencies: Partial<DirectorStillProposalDependencies> | null = null;
/** Tests only: replace the model call (null restores the real one). */
export function setDirectorStillProposalForTests(overrides: Partial<DirectorStillProposalDependencies> | null): void { testDependencies = overrides; }

export interface DirectorStillProposalInput extends DirectorStillProposalGuidance {
  readonly projectId: string;
  /** The Shot's current instruction, verbatim, read by the caller from the records. */
  readonly current: string;
  readonly signal?: AbortSignal;
}
export interface DirectorStillProposalAssessment {
  readonly verdict: "satisfies" | "unverified" | "fails";
  readonly failures: readonly string[];
  readonly model: DirectorStillProposalVerification | null;
  readonly modelError: string | null;
}
export type DirectorStillProposalOutcome =
  | { readonly status: "offered"; readonly draft: DirectorStillProposalDraft; readonly assessment: DirectorStillProposalAssessment;
      readonly firstAttemptFailures: readonly string[] | null; readonly model: string; readonly roomPassIds: readonly string[] }
  | { readonly status: "refused"; readonly failures: readonly string[]; readonly attempted: string | null; readonly model: string | null; readonly roomPassIds: readonly string[] }
  | { readonly status: "unavailable"; readonly why: string; readonly roomPassIds: readonly string[] };

class Unavailable extends Error {}
export async function proposeDirectorStillInstruction(input: DirectorStillProposalInput, overrides: Partial<DirectorStillProposalDependencies> = {}): Promise<DirectorStillProposalOutcome> {
  const deps: DirectorStillProposalDependencies = { ...DEFAULTS, ...testDependencies, ...overrides };
  const guidance: DirectorStillProposalGuidance = { changes: input.changes, keep: input.keep, ...(input.request ? { request: input.request } : {}) };
  const roomPassIds: string[] = [];
  const seen = { model: null as string | null };
  /* One planner call in its own Room Pass; anything but a complete 35B answer is "unavailable", never a fallback. */
  /* `summary` finishes the pass with its own account of what came back (the meaning check's, parsed or not; review r15 trace). */
  const call = async (messages: ReturnType<typeof directorStillProposalMessages>, schema: object, maxTokens: number, temperature: number, what: string,
    summary: (raw: string) => string = () => `still proposal ${what}: one unsaved proposal; nothing was saved or drawn.`): Promise<string> => {
    const pass = deps.pass({ pass: "director", projectId: input.projectId }, { brain: deps.brain });
    roomPassIds.push(pass.id);
    let raw: string;
    try { raw = await pass.chat([...messages], { role: "planner", jsonSchema: schema as Readonly<Record<string, unknown>>, maxTokens, temperature, thinking: false, signal: input.signal }); }
    catch (error) {
      pass.finish({ status: "failed", summary: `still proposal ${what}: the model call failed`, result: { calls: 1 } });
      throw new Unavailable(`the 35B's ${what} failed (${error instanceof Error ? error.message.slice(0, 160) : "unknown"})`);
    }
    const actual = pass.calls[0]?.brain;
    if (!actual || actual.truncated || actual.finishReason !== "stop" || actual.role !== "planner" || !MODEL.test(actual.model ?? "")) {
      pass.finish({ status: "failed", summary: `still proposal ${what}: incomplete or mismatched model evidence`, result: { calls: 1 } });
      throw new Unavailable(`the 35B's ${what} came back incomplete or from another model`);
    }
    seen.model = actual.model;
    pass.finish({ status: "ok", summary: summary(raw), result: { calls: 1 } });
    return raw;
  };
  const checkSummary = (raw: string) => {
    const parsed = parseDirectorStillProposalVerification(raw);
    if (!parsed) return "still proposal meaning check: the answer could not be read as a check; nothing was saved or drawn.";
    if (!directorStillProposalVerificationComplete(parsed, guidance)) return "still proposal meaning check: it did not answer every requested change and keep; nothing was saved or drawn.";
    const failed = directorStillProposalModelFailures(parsed).length;
    return `still proposal meaning check: ${parsed.changes.length} change${parsed.changes.length === 1 ? "" : "s"} and ${parsed.keeps.length} keep${parsed.keeps.length === 1 ? "" : "s"} judged; ${failed ? `${failed} problem${failed === 1 ? "" : "s"} found` : "no problem found"}. Nothing was saved or drawn.`;
  };
  const assess = async (draft: DirectorStillProposalDraft): Promise<DirectorStillProposalAssessment> => {
    const checks = directorStillProposalChecks({ current: input.current, proposed: draft.instruction, draft, ...guidance });
    let verification: DirectorStillProposalVerification | null = null, modelError: string | null = null;
    try {
      const raw = await call(directorStillProposalVerifyMessages({ current: input.current, proposed: draft.instruction, ...guidance }), DIRECTOR_STILL_PROPOSAL_VERIFY_SCHEMA, 700, 0, "meaning check", checkSummary);
      const parsed = parseDirectorStillProposalVerification(raw);
      verification = parsed && directorStillProposalVerificationComplete(parsed, guidance) ? parsed : null;
      if (!verification) modelError = "the meaning check did not answer every item";
    } catch (error) { if (input.signal?.aborted) throw error; modelError = error instanceof Error ? error.message : "the meaning check could not run"; }
    const failures = [...checks, ...verification ? directorStillProposalModelFailures(verification) : []];
    return { verdict: failures.length ? "fails" : verification ? "satisfies" : "unverified", failures, model: verification, modelError };
  };
  try {
    const firstRaw = await call(directorStillProposalMessages({ current: input.current, ...guidance }), DIRECTOR_STILL_PROPOSAL_SCHEMA, 1200, 0.2, "draft");
    const first = parseDirectorStillProposalDraft(firstRaw);
    const firstAssessment = first ? await assess(first) : { verdict: "fails" as const, failures: ["the draft was not one complete instruction"], model: null, modelError: null };
    if (first && firstAssessment.verdict !== "fails") return { status: "offered", draft: first, assessment: firstAssessment, firstAttemptFailures: null, model: seen.model!, roomPassIds };
    /* ONE focused rewrite, told exactly what was wrong; never more. */
    const secondRaw = await call(directorStillProposalRewriteMessages({ current: input.current, firstDraft: first?.instruction ?? "", failures: firstAssessment.failures, ...guidance }),
      DIRECTOR_STILL_PROPOSAL_SCHEMA, 1200, 0.2, "rewrite");
    const second = parseDirectorStillProposalDraft(secondRaw);
    const secondAssessment = second ? await assess(second) : { verdict: "fails" as const, failures: ["the rewrite was not one complete instruction"], model: null, modelError: null };
    if (second && secondAssessment.verdict !== "fails") return { status: "offered", draft: second, assessment: secondAssessment, firstAttemptFailures: firstAssessment.failures, model: seen.model!, roomPassIds };
    return { status: "refused", failures: secondAssessment.failures, attempted: second?.instruction ?? first?.instruction ?? null, model: seen.model, roomPassIds };
  } catch (error) {
    if (error instanceof Unavailable) return { status: "unavailable", why: error.message, roomPassIds };
    throw error;
  }
}
