import type { DirectorQualityReview, DirectorQualityScope } from "@/lib/qa/director-quality-review-types";

export type DirectorQualityFeedbackMeaning = "incorrect-observation" | "correct-action" | "expected" | "missing-observation" | "calibration-specimen";

/** Feedback assesses evidence and advice separately; it never accepts media. */
export interface DirectorQualityFeedbackInput {
  readonly requestId: string;
  readonly projectId: string;
  readonly sourceSha: string;
  readonly reportRequestId: string;
  readonly findingId: string | null;
  readonly meaning: DirectorQualityFeedbackMeaning;
  readonly note: string;
  readonly frameIds?: readonly string[];
  readonly sourceIds?: readonly string[];
  readonly actor: "human" | "agent";
  readonly supersedesId?: string;
}

export interface DirectorQualityFeedbackEvent {
  readonly schema: "director-quality-feedback-v1";
  readonly id: string;
  readonly requestId: string;
  readonly requestSha256: string;
  readonly projectId: string;
  readonly sourceSha: string;
  readonly scope: DirectorQualityScope;
  readonly reportRequestId: string;
  readonly reportId: string;
  readonly reportSha256: string;
  readonly findingId: string | null;
  readonly meaning: DirectorQualityFeedbackMeaning;
  readonly note: string;
  readonly actor: "human" | "agent";
  readonly supersedesId: string | null;
  readonly createdAt: string;
  readonly requirementIds: readonly string[];
  readonly frameIds: readonly string[];
  readonly sourceIds: readonly string[];
  readonly frames: readonly { readonly id: string; readonly shotId: string; readonly runId: string; readonly artifactSha256: string; readonly sha256: string; readonly sourceFrame: number }[];
  readonly sources: readonly { readonly id: string; readonly kind: string; readonly sourcePath: string; readonly sha256: string }[];
}

export interface DirectorQualityFeedbackAssessment {
  readonly findingId: string | null;
  readonly disposition: "unassessed" | "disputed" | "actionable" | "expected" | "missing" | "specimen" | "conflict" | "historical";
  readonly detection: "unassessed" | "disputed" | "confirmed" | "user-reported-unverified" | "agent-reported-unverified" | "conflict";
  readonly recommendation: "original-proposal" | "withheld" | "proposal-only" | "no-action" | "preserve-specimen" | "needs-evidence" | "conflict";
  readonly reason: string;
  readonly feedbackIds: readonly string[];
}

/**
 * What a POLLED Director reading sends in place of a saved review message's reading (2026-11-19): who it is, never the
 * report. Take 2 saved 34 review messages, each holding the same 1.44 MB report, and the five-second poll sent all
 * 49 MB of them every time. The client shows the exact reading's projection of the same message when this identity
 * matches it, and otherwise reads exactly. Nothing renders an omission as a review: it is a separate field.
 */
export interface DirectorQualityReviewOmission {
  readonly requestId: string;
  readonly projectId: string;
  readonly sourceSha: string;
  readonly scope: DirectorQualityScope;
  readonly status: DirectorQualityReviewReading["status"];
  /** The immutable report's identity (`director_ledger` keeps one per project, scope and source); null when there is none. */
  readonly report: { readonly requestId: string; readonly sourceSha: string; readonly scope: DirectorQualityScope;
    readonly status: DirectorQualityReview["status"]; readonly completedAt: string } | null;
}

/** A projection of the existing Director ledger, never a second creative owner. */
export interface DirectorQualityReviewReading {
  readonly schema: "director-quality-reading-v1";
  readonly requestId: string;
  readonly projectId: string;
  readonly sourceSha: string;
  readonly scope: DirectorQualityScope;
  readonly status: "queued" | "running" | "complete" | "inconclusive" | "failed";
  readonly phase: string;
  readonly requestedAt: string;
  readonly completedAt: string | null;
  readonly report: DirectorQualityReview | null;
  readonly error: string | null;
  readonly stale: boolean;
  readonly feedback?: {
    readonly events: readonly DirectorQualityFeedbackEvent[];
    readonly assessments: readonly DirectorQualityFeedbackAssessment[];
    readonly applicable: boolean;
    /** Existing whole-report thumbs assess usefulness, never detection accuracy. */
    readonly usefulness?: { readonly ledgerId: string; readonly reward: 1 | -1 | null; readonly note: string | null };
  };
}
