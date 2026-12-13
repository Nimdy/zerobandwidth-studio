import { RiemannContractError } from "./contracts.ts";

/**
 * HISTORY AND COMPATIBILITY (P15-T04; docs/riemann/05 §7–8, 06 §6, 07 §5 "Old unknown format").
 *
 * What this installation reads, as closed lists, and the one refusal every reader gives for anything else: a newer
 * container version, an unknown export profile, a report or receipt schema this version was not built with, or a run
 * whose frozen spec names one. The refusal is FORMAT_UNSUPPORTED (422) naming what was FOUND and what is SUPPORTED, in
 * the message and in `details` (`found`, `supported`), so the API and the Lab say the same precise thing. Nothing here
 * guesses a decoder, downloads one or rewrites a stored record to look current: an old record is read from its own
 * recorded values, and an unknown one is named, never coerced.
 *
 * Pure (no node:, no server-only) so the Lab's client code reads the same lists. The container and profile lists
 * restate constants owned by container/format.ts and profiles/adaptive-pcm.ts; tests/riemann-compat.test.mjs holds
 * them equal, so a new version cannot be added in one place only.
 */

/** ZRE container versions a decoder here reads (05: major.minor; v1.0 only). */
export const ZRE_SUPPORTED_VERSIONS: readonly string[] = ["1.0"];
/** Export profiles this installation can decode (docs/riemann/11). */
export const PROFILE_SUPPORTED_IDS: readonly string[] = ["adaptive-pcm/v1"];
/** Sealed receipt schemas this version reads (06 §5). */
export const RECEIPT_SUPPORTED_SCHEMAS: readonly string[] = ["riemann-receipt/v1"];
/** Frozen run-spec schemas the worker executes (06 §2). */
export const RUN_SPEC_SUPPORTED_SCHEMAS: readonly string[] = ["riemann-run-spec/v1"];
/** Every run report schema this version verifies and draws: the dataset-arms benchmark and each governed lane. */
export const REPORT_SUPPORTED_SCHEMAS: readonly string[] = [
  "riemann-bench-report/v1",
  "riemann-arith-report/v1",
  "riemann-spectral-report/v1",
  "riemann-zeta-report/v1",
  "riemann-zeta-domain-report/v1",
  "riemann-hardy-z-report/v1",
  "riemann-prime-counting-report/v1",
  "riemann-conseq-report/v1",
  "riemann-lean-report/v1",
  "riemann-key-space-certificate-report/v1",
  "riemann-key-space-toy-report/v1",
];

export type CompatSubject = "container" | "profile" | "receipt" | "run-spec" | "report";

const SUBJECT_WORDS: Readonly<Record<CompatSubject, string>> = {
  container: "ZRE container version",
  profile: "export profile",
  receipt: "receipt schema",
  "run-spec": "run specification schema",
  report: "report schema",
};

export const SUPPORTED_FOR: Readonly<Record<CompatSubject, readonly string[]>> = {
  container: ZRE_SUPPORTED_VERSIONS,
  profile: PROFILE_SUPPORTED_IDS,
  receipt: RECEIPT_SUPPORTED_SCHEMAS,
  "run-spec": RUN_SPEC_SUPPORTED_SCHEMAS,
  report: REPORT_SUPPORTED_SCHEMAS,
};

/** A found identifier as safe display text: printable ASCII, at most 64 characters (it comes from untrusted bytes). */
export function displayIdentifier(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) return "unidentified";
  const clean = value.replace(/[^\x20-\x7e]/g, "?").slice(0, 64);
  return clean.trim() === "" ? "unidentified" : clean;
}

/** The sentence every surface shows for an unsupported identifier. */
export function unsupportedSentence(subject: CompatSubject, found: unknown): string {
  const supported = SUPPORTED_FOR[subject];
  return `This ${SUBJECT_WORDS[subject]} is ${displayIdentifier(found)}; this installation reads ${supported.join(", ")} only. `
    + "Nothing was decoded, converted or guessed; open it with a release that supports it.";
}

/** FORMAT_UNSUPPORTED naming what was found and what is supported (`details.reason`, `found`, `supported`). */
export function unsupportedFormat(subject: CompatSubject, found: unknown, reason: string): RiemannContractError {
  return new RiemannContractError("FORMAT_UNSUPPORTED", unsupportedSentence(subject, found), {
    reason, subject, found: displayIdentifier(found), supported: SUPPORTED_FOR[subject].join(", "),
  });
}

/** True when `value` is an identifier this installation reads for `subject`. */
export function isSupported(subject: CompatSubject, value: unknown): boolean {
  return typeof value === "string" && SUPPORTED_FOR[subject].includes(value);
}

/** The capabilities' additive `formats` member: every list above, for a client to compare against before it asks. */
export function supportedFormats(): Record<string, string[]> {
  return {
    containerVersions: [...ZRE_SUPPORTED_VERSIONS],
    profiles: [...PROFILE_SUPPORTED_IDS],
    receiptSchemas: [...RECEIPT_SUPPORTED_SCHEMAS],
    runSpecSchemas: [...RUN_SPEC_SUPPORTED_SCHEMAS],
    reportSchemas: [...REPORT_SUPPORTED_SCHEMAS],
  };
}
