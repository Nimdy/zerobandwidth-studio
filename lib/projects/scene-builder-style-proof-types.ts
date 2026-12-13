export type SceneBuilderStyleProofPhase =
  | "idle"
  | "admitting"
  | "queued"
  | "rendering"
  | "finalizing"
  | "completed"
  | "adopted"
  | "discarded"
  | "failed"
  | "held";

export interface SceneBuilderStyleProofRunProjection {
  id: string;
  status: string;
  promptId: string | null;
  recipeId: string;
  recipeVersion: string;
  packageId: string;
  revisionId: string;
  seed: number;
  sourceSha256: string;
  conceptId: string;
  conceptSha256: string;
  proofSetId: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  receiptPath: string;
}

export interface SceneBuilderStyleProofCandidateProjection {
  runId: string;
  href: string;
  sha256: string;
  byteLength: number;
  outputReceiptEventId: string;
}

export interface SceneBuilderStyleProofDecisionProjection {
  decision: "use-new" | "discard";
  eventId: string;
  actor: string;
  note: string | null;
  recordedAt: string;
}

export interface SceneBuilderStyleProofProjection {
  phase: SceneBuilderStyleProofPhase;
  projectId: string;
  sessionId: string;
  conceptId: string;
  conceptSha256: string;
  run: SceneBuilderStyleProofRunProjection | null;
  candidate: SceneBuilderStyleProofCandidateProjection | null;
  decision: SceneBuilderStyleProofDecisionProjection | null;
  sourceCurrent: boolean;
  error: string | null;
}

export type SceneBuilderStyleProofSetPhase =
  | "idle"
  | "admitting"
  | "queued"
  | "rendering"
  | "finalizing"
  | "completed"
  | "partial"
  | "adopted"
  | "failed"
  | "held";

/** One comparable visual proof per analyzed concept, all bound to one shared seed. */
export interface SceneBuilderStyleProofSetProjection {
  phase: SceneBuilderStyleProofSetPhase;
  projectId: string;
  sessionId: string;
  proofSetId: string | null;
  sharedSeed: number | null;
  options: SceneBuilderStyleProofProjection[];
  completedCount: number;
  totalCount: number;
  error: string | null;
  /**
   * Why this machine cannot draw style proofs, or null (2026-09-28). The lane
   * is Qwen's; on the DGX Spark the studio offers no Generate and says why.
   */
  hostRefusal: string | null;
}
