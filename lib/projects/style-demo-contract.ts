import type { StyleAsset, StyleEntry } from "./style-input";
import type { LtxPackageId } from "@/lib/comfy/ltx-package-selection";
import type { LtxRenderBudgetId } from "./ltx-render-budget";

export interface StyleDemoOpening {
  readonly id: string;
  readonly asset: StyleAsset;
  readonly seed: number | null;
}

export interface StyleDemoConfiguration {
  readonly packageId: LtxPackageId;
  readonly renderBudgetId: LtxRenderBudgetId;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly outputFps: number;
  readonly seconds: number;
  readonly frames: number;
}

export interface StyleDemoReview extends StyleDemoConfiguration {
  readonly openingId: string;
  readonly asset: StyleAsset;
  readonly seed: number;
  readonly styleId: string;
  readonly previousAdmissionId: string | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly motionPrompt: string;
  readonly reviewSha256: string;
}

/** Written before queue admission; the dedicated Shot recovers an interrupted response. */
export interface StyleDemoRunRecord {
  readonly id: string;
  readonly runId: string | null;
  readonly projectId: string;
  readonly shotId: string;
  readonly review: StyleDemoReview;
  readonly createdAt: string;
  readonly error: string | null;
}

export type StyleDemoPhase = "admitting" | "queued" | "rendering" | "completed" | "failed" | "stopped";

export interface StyleDemoRunProjection {
  readonly phase: StyleDemoPhase;
  readonly runId: string | null;
  readonly projectId: string;
  readonly shotId: string;
  readonly error: string | null;
  readonly motionPrompt: string;
  readonly seconds: number;
  readonly adopted: boolean;
  readonly output: StyleAsset | null;
  readonly review: StyleDemoReview;
}

export interface StyleDemoState {
  readonly style: StyleEntry;
  readonly run: StyleDemoRunProjection | null;
  readonly openings: readonly StyleDemoOpening[];
  readonly seconds: number;
}

export function styleDemoRunIsActive(run: StyleDemoRunProjection | null | undefined): boolean {
  return !!run && (run.phase === "queued" || run.phase === "rendering"
    || (run.phase === "admitting" && run.runId !== null));
}
