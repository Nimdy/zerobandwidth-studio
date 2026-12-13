import type { ProjectExportSource } from "@/lib/projects/export-source";
import type { TimelineEdit, TimelineEditMode } from "@/lib/projects/timeline-edit";
import type { ComfyRef, Shot } from "@/lib/projects/types";

export interface DirectorCutReviewBinding { readonly messageId: string; readonly sourceSha256: string }
/** Only the leaves read by the existing timeline CAS; never a second timeline store. */
export interface DirectorCutSource {
  readonly fps: number;
  readonly timelineEditMode: TimelineEditMode | null;
  readonly shots: readonly Pick<Shot,"id"|"index"|"clip"|"clipRunId"|"clipEdit"|"durationSeconds"|"audioStart"|"audioEnd">[];
}
export interface DirectorCutReview extends DirectorCutReviewBinding {
  readonly projectId: string;
  readonly expected: string;
  readonly mode: TimelineEditMode;
  readonly source: DirectorCutSource;
  readonly edits: readonly { readonly shotId: string; readonly number: number; readonly label: string; readonly expected: string; readonly edit: TimelineEdit }[];
  readonly totalSeconds: number;
  readonly enabled: boolean;
  readonly exportSource: ProjectExportSource;
}
export interface DirectorCutExport {
  readonly projectId: string;
  readonly ref: ComfyRef;
  readonly clipCount: number;
  readonly sourceSha256: string;
  readonly exportId: string;
  readonly actor: "human" | "agent";
  readonly totalSeconds: number;
}
export type DirectorCutCommand =
  | { readonly kind: "review-cut" }
  | { readonly kind: "enable-exact-cut"; readonly reviewMessageId: string; readonly sourceSha256: string }
  | { readonly kind: "trim-exact-take"; readonly reviewMessageId: string; readonly sourceSha256: string; readonly shotId: string; readonly inFrame: number; readonly outFrame: number; readonly holdFrames: 0 }
  | { readonly kind: "export-exact-cut"; readonly reviewMessageId: string; readonly sourceSha256: string };
