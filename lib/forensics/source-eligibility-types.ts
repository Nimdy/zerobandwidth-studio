/** Client-safe wording shared by admission refusals and the workspace. */
export const NO_ANALYSIS_STARTED = "The original is preserved. No analysis was started.";
/** The exact error forensics-server/c2pa_reader.py raises for a signature it does not open. */
export const C2PA_UNSUPPORTED_SIGNATURE = "Unsupported C2PA input signature";
export const C2PA_READER_FORMATS = "JPEG, PNG, WebP and MP4";

export type C2paFailureKind = "unsupported-format" | "reader-failed";
/** Classifies a failed C2PA read from its own retained stderr. Neither kind establishes credential state. */
export function c2paFailureKind(stderr: string): C2paFailureKind {
  return stderr.includes(C2PA_UNSUPPORTED_SIGNATURE) ? "unsupported-format" : "reader-failed";
}
export const C2PA_FAILURE_EXPLANATION: Record<C2paFailureKind, string> = {
  "unsupported-format": `Content Credentials were not read: the installed C2PA reader cannot open this file format (it reads ${C2PA_READER_FORMATS}). This is a reader limitation, not a finding that credentials are absent or invalid.`,
  "reader-failed": "Content Credentials were not read: the C2PA reader exited with an error (its retained stderr is listed under Derived artifacts). No credential state is established: neither absent nor invalid.",
};
