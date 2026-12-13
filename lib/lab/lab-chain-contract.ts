import type { LabMasterGeometry } from "@/lib/lab/lab-master";
import type { LabUpscaleTarget } from "@/lib/lab/lab-windows";

/**
 * WHAT A LAB TOOL CHAIN WAS ADMITTED WITH, AND WHAT IT RECORDED.
 *
 * A chain is one Upscale or Video → Video job: optionally a model pass in
 * windows (each an ordinary lab-run Run), then a CPU finish (a 10-bit master
 * and its proxy, a still's master, or a remux of the effect's pictures with
 * the source's own audio). The spec is frozen at admission and is the plan
 * the artist saw (its digest is `planSha256`); the result grows as steps
 * finish. Client-safe types and one pure projection.
 */

export interface LabChainModelSpec {
  readonly mode: "v2v" | "upscale";
  readonly engineId: string;
  readonly packageId: string;
  readonly expectedRevision: string;
  /** The exact words every window binds. */
  readonly prompt: string;
  /** Where the words came from, for the card (the artist, or the source Run). */
  readonly promptFrom: string;
  readonly seed: number;
  readonly slotValues: Readonly<Record<string, number>>;
  /** The model's output size for this clip. */
  readonly outputSize: { readonly width: number; readonly height: number };
  /** The windows save 10-bit (the Lab upscaler), so the join keeps 10 bits. */
  readonly tenBit: boolean;
  readonly ceiling: { readonly positions: number; readonly status: "measured" | "unmeasured" };
  readonly largestWindowPositions: number;
}

export interface LabChainSpec {
  readonly version: 1;
  /** One line for the card: "Upscale 4K · master only". */
  readonly label: string;
  readonly target: LabUpscaleTarget | null;
  readonly model: LabChainModelSpec | null;
  readonly finalize: "master" | "still-master" | "remux" | "none";
  readonly geometry: LabMasterGeometry | null;
  /** The watched measurement: only the first window runs, and its output is the result. */
  readonly firstWindowOnly: boolean;
  /** Where the outputs are written: beside the source's own file, or the chain's folder for an upload. */
  readonly output: { readonly subfolder: string; readonly stem: string; readonly container: "mp4" | "mov" | "png" };
  readonly planSha256: string;
}

export interface LabChainFile {
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly sha256: string;
  readonly byteLength: number;
}

export interface LabChainResult {
  /** A silent source's derived copy: its video packets, a silent track. */
  readonly derivedSilent?: LabChainFile & { readonly recipe: string };
  readonly join?: LabChainFile;
  readonly master?: LabChainFile & {
    readonly argv: readonly string[];
    readonly encoder: string;
    readonly width: number;
    readonly height: number;
    readonly frames: number;
    readonly pixelFormat: string | null;
    readonly audioSha256: string | null;
  };
  readonly proxy?: LabChainFile & { readonly argv: readonly string[] };
  readonly still?: LabChainFile & { readonly width: number; readonly height: number };
  readonly output?: LabChainFile & { readonly argv?: readonly string[] };
  /** What the page plays or shows: the proxy, the still, the result. */
  readonly playable?: LabChainFile & { readonly mediaKind: "image" | "video" };
  /** The source re-hashed at the end: both its own file and the Lab copy. */
  readonly sourceCheck?: { readonly originalSha256: string | null; readonly inputSha256: string; readonly unchanged: boolean; readonly checkedAt: string };
  /** A shot's clip became a candidate beside the shot (the clip-effect candidate path). */
  readonly candidateId?: string;
}

export interface LabChainView {
  readonly chainId: string;
  readonly tool: "upscale" | "v2v";
  readonly engine: string;
  readonly status: "running" | "completed" | "failed" | "stopped";
  readonly step: string;
  readonly stopRequested: boolean;
  readonly label: string;
  readonly sourceLabel: string;
  readonly sourceKind: string;
  readonly source: { readonly ref: LabChainFile["ref"]; readonly sha256: string; readonly mediaKind: "image" | "video"; readonly width: number; readonly height: number; readonly frames: number | null };
  readonly spec: LabChainSpec;
  readonly windows: readonly {
    readonly index: number;
    readonly startFrame: number;
    readonly frames: number;
    readonly status: string;
    readonly runId: string | null;
    readonly error: string | null;
  }[];
  readonly windowsDone: number;
  readonly result: LabChainResult;
  readonly error: string | null;
  /** Running, but nothing is driving it (a restart): Resume carries on from the cursor. */
  readonly stalled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Where a Lab tool's source comes from: the closed descriptor the pages send and the server resolves by bytes. */
export type LabSourceDescriptor =
  | { readonly kind: "upload"; readonly sha256: string }
  | { readonly kind: "lab-run"; readonly runId: string }
  | { readonly kind: "shot-clip"; readonly projectId: string; readonly shotId: string }
  | { readonly kind: "export"; readonly projectId: string };

/** A plan's refusal or its digest; what the tool page sends back with the button. */
export interface LabPlanBase {
  readonly refusal: string | null;
  readonly planSha256: string | null;
}
