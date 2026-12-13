import type { PrismFaceObservation } from "@/lib/receipts/prism-face-observation";
/** Live, unsealed callback depictions. Never an output, face verdict or parity certificate. */
import { labPrismGateFor } from "@/lib/comfy/ltx25-lab-prism-packages";
export function hasLabPrismPreview(packageId: string): boolean { return labPrismGateFor(packageId)?.prism === packageId; }
export interface LabPrismPreviewImage {
  step: 2 | 3; callbackIndex: 1 | 2; sha256: string; packSha256: string; indexSha256: string;
  latentShape: readonly number[]; latentFrames: readonly number[]; png: string;
  tiny?: {
    architecture: "taeltx2_3"; manifestSha256: string; weightsSha256: string;
    runtime: { device: "cpu"; dtype: "float32"; python: string; torch: string; machine: string; intraOpThreads: 2; interOpThreads: 1; cudaVisibleDevices: ""; requestedNiceness: 10; observedNiceness: number | null };
    decodedShape: readonly number[]; outputFrames: readonly number[]; outputPngSha256: readonly string[];
    temporal: "full-causal-sequence-trim-first-7"; cached: boolean;
  };
}
export interface LabPrismPreview {
  owner?:"manual-preview"|"workflow-worker";
  observation?:{stop?:{mode:"measure-only"|"stop-if-six-zero";decision:{eventId:string;policySha256:string;counts:readonly (readonly number[])[]}|null;requestStateDerived?:boolean;requestState:"pending"|"set-by-policy"|"already-requested"|"terminal-before-request"|"not-recorded";outcome:string};revision:number;sealed:boolean;callbacks:{callbackIndex:1|2;status:string;reason:string|null}[];reports:PrismFaceObservation[]};
  runId: string; promptId: string | null; status: "available" | "waiting" | "unavailable";
  tinyReason?: string | null;
  reason: string | null; source: "live-unsealed-callback-x0"; images: LabPrismPreviewImage[];
}
/** Progress only wakes a read; the accepted graph and on-disk index establish attribution. */
export function labPrismPreviewNotice(value: unknown, runId: string): boolean {
  if (!value || typeof value !== "object") return false;
  const message = value as { type?: unknown; data?: Record<string, unknown> };
  const data = message.data;
  return message.type === "progress" && !!data && (data.prompt_id ?? data.promptId) === runId
    && String(data.node) === "1023" && typeof data.value === "number" && data.value >= 2;
}
