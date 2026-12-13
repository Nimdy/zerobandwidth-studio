import type { StoryboardBoardFinding } from "@/lib/projects/board-lint";
import type { StoryboardSketchEngine } from "@/lib/projects/storyboard-board-types";
import type { JsonValue } from "@/lib/receipts/types";
import type { ComfyRef } from "@/lib/projects/types";

/** The exact Board shown in Chat; the shared Board remains the production authority. */
export interface DirectorBoardProductionBinding {
  readonly messageId: string;
  readonly contentSha256: string;
  readonly findingsSha256: string;
}
export interface DirectorBoardProductionReview extends DirectorBoardProductionBinding {
  readonly schema: "director-board-production-v1";
  readonly projectId: string;
  readonly boardId: string;
  readonly findings: readonly StoryboardBoardFinding[];
  readonly approved: boolean;
  readonly buildError: string | null;
  readonly panels: readonly {
    readonly panelId: string;
    readonly number: number;
    readonly sceneNumber: number;
    readonly label: string;
    readonly panelSha256: string;
    readonly instruction: string;
    readonly motion: string;
    readonly seconds: number;
    readonly seed: number;
    readonly engine: StoryboardSketchEngine;
    readonly sourceSha256: string | null;
    readonly image: ComfyRef | null;
    readonly runId: string | null;
    readonly current: boolean;
    readonly built: boolean;
    readonly phase: string;
    readonly error: string | null;
    readonly job: { readonly id: string; readonly status: string; readonly createdAt: string; readonly startedAt: string | null; readonly finishedAt: string | null } | null;
  }[];
}
export interface DirectorBoardPictureEditBinding { readonly messageId: string; readonly previewSha256: string }
export interface DirectorBoardPictureEditReview extends DirectorBoardPictureEditBinding {
  readonly schema: "director-board-picture-edit-v1";
  readonly projectId: string;
  readonly board: DirectorBoardProductionBinding;
  readonly panelId: string;
  readonly panelNumber: number;
  readonly panelSha256: string;
  readonly shotId: string;
  readonly key: string;
  readonly expectedBase: { readonly id: string; readonly contentSha: string; readonly inputsSha: string };
  readonly content: JsonValue;
  readonly original: { readonly words: string; readonly sketchPrompt: string; readonly stillInstruction: string; readonly motionInstruction: string };
  readonly proposed: { readonly words: string; readonly sketchPrompt: string; readonly stillInstruction: string; readonly motionInstruction: string };
  readonly frame?: "wide";
  readonly omittedProp?: { readonly id: string; readonly phrase: string };
}
export type DirectorBoardProductionCommand =
  | { readonly kind: "review-board-production" }
  | { readonly kind: "approve-build-board-production"; readonly binding: DirectorBoardProductionBinding }
  | { readonly kind: "authorize-board-panel-sketch"; readonly binding: DirectorBoardProductionBinding; readonly panelId: string; readonly sourceSha256: string; readonly maxNewRuns: 1 }
  | { readonly kind: "edit-board-panel-words"; readonly binding: DirectorBoardProductionBinding; readonly panelId: string; readonly panelSha256: string; readonly words: string; readonly frame?: "wide"; readonly omitPropPhrase?: string }
  | { readonly kind: "accept-board-picture-edit"; readonly binding: DirectorBoardPictureEditBinding };
