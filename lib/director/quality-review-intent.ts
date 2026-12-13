import { directorConversationEntry } from "./production-intent";

/** This closed request reads evidence; it grants no creative or generation authority. */
export interface DirectorQualityReviewCommand {
  readonly kind: "review-project-quality";
  readonly scope: "coverage" | "movie";
}

export function parseDirectorQualityReviewCommand(value: unknown): DirectorQualityReviewCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return row.kind === "review-project-quality" && (row.scope === "coverage" || row.scope === "movie")
    && Object.keys(row).every(key => key === "kind" || key === "scope")
    ? { kind: row.kind, scope: row.scope } : null;
}

export function typedDirectorQualityReviewCommand(message: string): DirectorQualityReviewCommand | null {
  const text = directorConversationEntry(message).text;
  if (/\b(?:do\s+not|don['’]?t|never|not\s+yet|cancel|stop)\b[^.!?\n]{0,50}\b(?:review|assess|critique|check|evaluate|inspect|audit)\b/i.test(text)) return null;
  const reviewing = /^(?:(?:please\s+)|(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)|(?:I(?:['’]d|\s+would)?\s+(?:like|want|need)\s+(?:you\s+)?to\s+))?(?:review|assess|critique|check|evaluate|inspect|audit)\b/i.test(text);
  const movie = /\b(?:movie|film|footage|rendered\s+(?:shots?|sequence)|finished\s+sequence)\b/i.test(text);
  const coverage = /\b(?:story\s*(?:beat|coverage)|coverage|storyboard|board|planned\s+(?:shots?|sequence))\b/i.test(text);
  const beforeGeneration = /\b(?:before|prior\s+to)\s+(?:we\s+)?(?:generat(?:e|ion|ing)|animat(?:e|ion|ing)|render(?:ing)?)\b/i.test(text);
  if (!reviewing || !movie && !coverage && !beforeGeneration) return null;
  // A request to diagnose is not consent to implement its proposed corrections.
  // Questions such as “how would you fix it?” remain part of this read request.
  if (/(?:\b(?:and|then|also)\b|[.;])\s*(?:please\s+)?(?:re[- ]?render|regenerate|generate|animate|save|accept|approve|export|rewrite|replace|delete)\b/i.test(text)) return null;
  return { kind: "review-project-quality", scope: beforeGeneration || coverage && !movie ? "coverage" : "movie" };
}

export function directorQualityReviewRequested(text: string): boolean {
  return typedDirectorQualityReviewCommand(text) !== null;
}
