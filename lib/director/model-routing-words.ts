import type { DirectorAnswerProvenance, DirectorModelAttempt, DirectorModelBasis } from "./conversation-types";
import { DIRECTOR_MODEL_ROUTING_RULE } from "./model-routing-mode";

/**
 * WHICH MODEL WROTE THIS REPLY, IN PLAIN WORDS (wave 2 U6): the one line the conversation's "Sources and timing" adds
 * while the Director's model routing is on. It is made from the provenance's structure only (the answering role, the
 * selection's basis, each attempt's outcome and cause), never from its text: no model file, no id, no reason string and
 * no error is shown. Rows written with the routing off, or before it, show nothing new.
 *
 * Pure, for the client component and the tests.
 */
const MODEL: Readonly<Record<DirectorModelAttempt["role"], string>> = Object.freeze({ planner: "the 35B planner model", chat: "the 4B chat model" });

/** Why the 4B was chosen at the start of the turn. */
const NOT_PLANNER: Readonly<Record<Exclude<DirectorModelBasis, "planner-idle">, string>> = Object.freeze({
  "planner-not-configured": "the 35B planner model is not set up on this machine",
  "planning-pass": "a planning pass needed the 35B planner model",
  renders: "the 35B planner model is released while stills and clips render",
  "gpu-work": "the GPU was busy rendering",
  "planner-not-loaded": "the 35B planner model was not loaded",
  "planner-busy": "the 35B planner model was busy",
  "planner-unreadable": "the 35B planner model's state could not be read",
  "planner-stopping": "the 35B planner model was being stopped",
});

/** Why the 35B did not finish a turn it started. */
const GAVE_UP: Readonly<Record<NonNullable<DirectorModelAttempt["cause"]>, string>> = Object.freeze({
  "planning-work": "gave way to a planning pass",
  busy: "was busy",
  released: "was released for a render mid-answer",
  "went-away": "stopped mid-answer",
  unusable: "gave an answer that could not be used",
  "turn-ended": "ran out of time",
});

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function directorModelRouteWords(provenance: DirectorAnswerProvenance | undefined | null): string | null {
  const model = provenance?.model;
  if (!model || model.selection.rule !== DIRECTOR_MODEL_ROUTING_RULE) return null;
  const attempts = model.attempts ?? [];
  /* The answer shown is the last one written (a story's repair is its own call), and the 35B attempt that gave it up. */
  const at = attempts.map(row => row.outcome).lastIndexOf("answered"), answered = at >= 0 ? attempts[at] : undefined;
  const planner = attempts.slice(0, at >= 0 ? at : attempts.length).reverse().find(row => row.role === "planner" && row.outcome !== "answered");
  const basis = model.selection.basis;
  if (answered?.role === "planner") return "Written by the 35B planner model: it was loaded and idle.";
  if (answered && planner) return `The 35B planner model ${GAVE_UP[planner.cause ?? "went-away"]}, so the 4B chat model wrote this reply.`;
  if (answered) return basis && basis !== "planner-idle" ? `Written by the 4B chat model: ${NOT_PLANNER[basis]}.` : "Written by the 4B chat model.";
  const last = attempts.at(-1);
  if (!last) return null;
  if (planner && planner !== last) return `The 35B planner model ${GAVE_UP[planner.cause ?? "went-away"]}, and ${MODEL[last.role]} did not answer either.`;
  return `${capital(MODEL[last.role])} did not answer.`;
}
