/**
 * A COMPARE VERDICT, as data. Client-safe.
 *
 * The artist's judgement of two Lab Runs side by side: A better, B better,
 * the same, or both bad, with a note. It is stored ONCE and read against
 * either Run, together with what kind of comparison it was given under
 * (a reproduction, controlled on one named knob, or not controlled), which
 * the server computes from both receipts when it is saved. A verdict on an
 * uncontrolled pair is allowed and says so: it is a judgement, not a finding.
 */

export const LAB_VERDICTS = Object.freeze([
  Object.freeze({ id: "a-better", label: "A better" }),
  Object.freeze({ id: "b-better", label: "B better" }),
  Object.freeze({ id: "same", label: "Same" }),
  Object.freeze({ id: "both-bad", label: "Both bad" }),
] as const);

export type LabVerdictId = (typeof LAB_VERDICTS)[number]["id"];

export const LAB_VERDICT_NOTE_MAX = 2_000;

export function isLabVerdictId(value: unknown): value is LabVerdictId {
  return typeof value === "string" && LAB_VERDICTS.some((verdict) => verdict.id === value);
}

export interface LabVerdictRecord {
  readonly verdictId: string;
  readonly runA: string;
  readonly runB: string;
  readonly verdict: LabVerdictId;
  readonly note: string;
  /** The comparison the verdict was given under, computed from both receipts on the server. */
  readonly comparison: "same-recipe" | "controlled" | "not-controlled" | "unreadable";
  /** The one knob that differed, for a controlled pair. */
  readonly knob: string | null;
  readonly createdAt: string;
}

/** One line for a stored verdict: what was said, and under what kind of comparison. */
export function labVerdictLabel(record: LabVerdictRecord): string {
  const label = LAB_VERDICTS.find((verdict) => verdict.id === record.verdict)?.label ?? record.verdict;
  const under = record.comparison === "controlled" ? `controlled on ${record.knob}`
    : record.comparison === "same-recipe" ? "same recipe"
      : record.comparison === "not-controlled" ? "not controlled" : "unreadable";
  return `${label} (${under})`;
}
