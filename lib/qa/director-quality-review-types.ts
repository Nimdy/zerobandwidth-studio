import type { ComfyRef } from "@/lib/projects/types";

export type DirectorQualityScope = "coverage" | "movie";
export type DirectorQualityClassification = "rendering-defect" | "authored-coverage-gap" | "inconclusive";
export interface DirectorQualitySource {
  readonly id: string;
  readonly kind: "story" | "bible" | "direction" | "planning" | "board" | "still" | "motion" | "reference" | "cut";
  readonly sourcePath: string;
  readonly text: string;
  readonly sha256: string;
  readonly shotId: string | null;
  readonly runId: string | null;
  readonly ref?: ComfyRef;
  readonly byteLength?: number;
}
export interface DirectorQualityRequirement {
  readonly id: string;
  readonly sourceId: string;
  /** Exact substring of an authoritative text source; absent for image observations. */
  readonly quote: string | null;
  readonly feature: string;
  readonly category: "story-beat" | "identity" | "wardrobe" | "nonhuman-form" | "action" | "environment" | "framing" | "continuity";
  readonly shotIds: readonly string[];
}
export interface DirectorQualityFrame {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly artifactSha256: string;
  readonly sourceFrame: number;
  readonly sourceSeconds: number;
  readonly movieSeconds: number;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
  readonly purpose: "start" | "sample" | "end";
}
export interface DirectorQualityFinding {
  readonly id: string;
  readonly projectId: string;
  readonly shotIds: readonly string[];
  readonly runIds: readonly string[];
  readonly requirementIds: readonly string[];
  readonly classification: DirectorQualityClassification;
  readonly observed: string;
  readonly confidence: "high" | "medium" | "low";
  readonly evidenceFrameIds: readonly string[];
  readonly limitations: readonly string[];
  readonly correction: {
    readonly kind: "board" | "still" | "motion" | "timeline" | "better-evidence";
    readonly proposalOnly: true;
    readonly text: string;
  };
}
export interface DirectorQualityShot {
  readonly shotId: string;
  readonly number: number;
  readonly label: string;
  readonly runId: string | null;
  readonly clip: ComfyRef | null;
  readonly artifactSha256: string | null;
  readonly byteLength: number | null;
  readonly fps: number;
  readonly totalFrames: number | null;
  readonly inFrame: number;
  readonly outFrame: number | null;
  readonly movieStartSeconds: number;
  readonly retainedSeconds: number | null;
  readonly sourceIds: readonly string[];
  readonly existingMeasurements: unknown;
}
/** Immutable input packet. It contains source bytes/hashes, never permission to change them. */
export interface DirectorQualityReviewPacket {
  readonly schema: "director-quality-packet-v1";
  readonly projectId: string;
  readonly projectUpdatedAt: string;
  readonly scope: DirectorQualityScope;
  readonly sourceSha: string;
  readonly preparedAt: string;
  readonly sources: readonly DirectorQualitySource[];
  readonly shots: readonly DirectorQualityShot[];
  readonly omissions: readonly string[];
}
export interface DirectorQualityPass {
  readonly id: string;
  readonly kind: "requirements" | "coverage" | "shot" | "cut";
  readonly shotIds: readonly string[];
  readonly status: "complete" | "inconclusive" | "failed";
  readonly durationMs: number;
  readonly model: string | null;
  readonly inputSha256: string;
  readonly rawResponse: string | null;
  readonly imageInputs: readonly { readonly id: string; readonly sourceSha256: string; readonly modelSha256: string; readonly width: number; readonly height: number }[];
  readonly estimatedInputTokens: number;
  readonly tokenUsage: { readonly promptTokens: number | null; readonly completionTokens: number | null; readonly totalTokens: number | null } | null;
  readonly error: string | null;
  readonly omissions: readonly string[];
  /** A question that can never fit the critic: asking again cannot answer it. */
  readonly retry?: false;
}
/** Stored only by the existing source-bound Director request cursor. */
export interface DirectorQualityCheckpoint {
  readonly sourceSha: string;
  readonly passId: string;
  readonly inputSha256: string;
  readonly state: "started" | "complete";
  readonly pass?: DirectorQualityPass;
  readonly value?: {
    readonly requirements: readonly Omit<DirectorQualityRequirement,"id">[];
    readonly findings: readonly Omit<DirectorQualityFinding,"id"|"projectId"|"shotIds"|"runIds">[];
  } | null;
}
/**
 * WHY A REVIEW ENDED BEFORE ITS PLAN DID (Four Seasons take 6, 2026-11-22). The picture reader (the VLM on :8091) died
 * during the second pass; the other 25 passes each failed with "fetch failed" against its closed port, and the review
 * was stored "inconclusive" with no finding, which reads as the model's judgement of the movie. A review now ends at the
 * first pass that cannot reach the reader, or before the first pass when the reader cannot be started, and says so
 * here. Its status is "failed". Absent on every review that ran its plan, and on every review stored before this field.
 */
export interface DirectorQualityStop {
  /** "cancelled": the artist stopped it. */
  readonly reason: "reader-not-started" | "reader-unreachable" | "cancelled";
  /** 1-based: the pass that could not reach the reader, or the first pass that needed it when it could not be started. */
  readonly atPass: number;
  readonly passId: string;
  /** Passes run plus passes planned when it stopped; story-coverage groups follow the requirements read until then. */
  readonly plannedPasses: number;
  readonly notRun: number;
  readonly error: string;
}
/** A piece of the review's plan that has no pass record because it was never attempted. `what` is in the artist's words. */
export interface DirectorQualityNotReviewed {
  readonly area: "story-coverage" | "footage";
  readonly what: string;
  readonly reason: string;
  /** Asking again for the same movie cannot review it. */
  readonly retry?: false;
}
/** A record of the same movie that a later review finished. It stays as it was written. */
export interface DirectorQualityEarlierRecord {
  readonly reportId: string;
  readonly reportSha256: string;
  readonly requestId: string;
  readonly completedAt: string;
}
/**
 * WHERE THE PLAN SHOWS WHAT THE STORY REQUIRES (#256, 2026-12-04). Read from the planned words of the Shots, never from a
 * frame: it says what the film is planned to show, and nothing about what was rendered. The passes' raw answers name the
 * Shots and requirements by their place in these two lists ("S1" and "R1" are the first). Absent on earlier reviews.
 */
export interface DirectorQualityAuthoredCoverage {
  readonly basis: "planned-words";
  /** Every story-coverage pass this review planned was read. */
  readonly complete: boolean;
  /** Shot ids in film order; `board-panel:<id>` is a Board panel no Shot was built from. */
  readonly sequence: readonly string[];
  /** `shotIds` are the Shots whose words show it; null when that was not read for every Shot. */
  readonly requirements: readonly { readonly requirementId: string; readonly shotIds: readonly string[] | null }[];
}
export interface DirectorQualityReview {
  readonly schema: "director-quality-review-v1";
  readonly projectId: string;
  readonly requestId: string;
  readonly scope: DirectorQualityScope;
  readonly sourceSha: string;
  readonly status: "complete" | "inconclusive" | "failed";
  readonly startedAt: string;
  readonly completedAt: string;
  readonly requirements: readonly DirectorQualityRequirement[];
  readonly findings: readonly DirectorQualityFinding[];
  readonly frames: readonly DirectorQualityFrame[];
  readonly shots: readonly DirectorQualityShot[];
  readonly sources: readonly DirectorQualitySource[];
  readonly passes: readonly DirectorQualityPass[];
  readonly limitations: readonly string[];
  readonly omissions: readonly string[];
  readonly authoredCoverage?: DirectorQualityAuthoredCoverage;
  /** Work the review left out; a pass that failed is in `passes`. `directorQualityNotReviewed` reads both. Absent on earlier reviews. */
  readonly notReviewed?: readonly DirectorQualityNotReviewed[];
  /** Execution completion is not an artist verdict or a claim that the movie is qualified. */
  readonly artistAcceptance: "not-performed";
  /** Present only when the picture reader ended the review early. Such a review is not the source's evidence: it is kept on its request, never as the immutable report or on a Run receipt, and asking again finishes it. */
  readonly stopped?: DirectorQualityStop;
  /** The incomplete records of these exact sources that this review finished, oldest first. Absent on a review that started fresh. */
  readonly continues?: readonly DirectorQualityEarlierRecord[];
}
