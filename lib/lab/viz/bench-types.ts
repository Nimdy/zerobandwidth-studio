import type { BenchModel } from "@/lib/lab/viz/bench-model";
import type { BenchEngineTelemetry, BenchMemoryTelemetry } from "@/lib/lab/viz/bench-telemetry";

/**
 * WHAT `GET /api/lab/runs/[id]/bench` ANSWERS (client-safe types).
 *
 * Every field is a reading with a named writer, or null. A null is shown as
 * "not recorded" and never filled in: the page is allowed to be incomplete
 * and not allowed to be wrong.
 */

export interface LabBenchManifestArtifact {
  readonly role: string;
  readonly byteLength: number;
  /** The weights file's name (its locator's last segment). */
  readonly file: string;
  readonly sha256: string;
  /** The loader nodes that read it. */
  readonly nodeIds: readonly string[];
}

export interface LabBenchOutputProbe {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps: number;
  readonly videoCodec: string;
  readonly pixelFormat: string | null;
  readonly audioCodec: string | null;
}

export interface LabBenchFloors {
  /** The runtime profile this build reads the floors for. */
  readonly profile: string;
  readonly engine: string;
  /** The guardian's engine floor for this Run's load: headroom (MemAvailable on the Spark) it must see first. */
  readonly engineMinFreeBytes: number;
  readonly engineRule: string;
  /** Host RAM that must be available before a model load proceeds (the worker waits below it). */
  readonly hostMinAvailableGb: number;
  readonly hostRule: string;
  readonly note: string;
}

export interface LabBench {
  readonly runId: string;
  readonly mode: string;
  readonly packageId: string;
  readonly revisionId: string | null;
  readonly status: string;
  /** The seed the Lab Run was asked for (lab_runs.seed); the stages' executed seeds are in the model. */
  readonly runSeed: number;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly model: BenchModel;
  readonly manifest: {
    readonly sha256: string | null;
    readonly artifacts: readonly LabBenchManifestArtifact[];
    readonly totalBytes: number | null;
  };
  readonly output: {
    readonly sha256: string;
    readonly byteLength: number;
    readonly mediaKind: string;
    readonly probe: LabBenchOutputProbe | null;
    readonly probeError: string | null;
  } | null;
  readonly telemetry: {
    readonly memory: BenchMemoryTelemetry | null;
    readonly engine: BenchEngineTelemetry | null;
    readonly source: string;
  };
  readonly floors: LabBenchFloors | null;
  /** The ComfyUI memory policy the guardian read at load (runtime evidence on the Run's result). */
  readonly memoryPolicy: { readonly id: string | null; readonly argv: string | null } | null;
  /** The receipt's accepted-to-terminal window: ComfyUI's own time for this prompt, as the worker saw it. */
  readonly receiptWindow: { readonly acceptedAt: string; readonly terminalAt: string; readonly ms: number } | null;
}

/** The pixels meta (`GET /api/lab/runs/[id]/pixels?kind=meta`). */
export interface LabPixelsMeta {
  readonly runId: string;
  readonly outputSha256: string;
  readonly version: number;
  readonly width: number;
  readonly height: number;
  /** Frames the decode delivered; `probeFrames` is the container's packet count. */
  readonly frames: number;
  readonly probeFrames: number;
  readonly fps: number;
  readonly pixelFormat: string | null;
  readonly decode: { readonly width: number; readonly height: number; readonly filter: string; readonly pixelFormat: string };
  readonly lattice: {
    readonly gridWidth: number;
    readonly gridHeight: number;
    readonly latentFrames: number;
    readonly grouping: string;
    readonly bytes: number;
  };
  readonly atlas: {
    readonly tileWidth: number;
    readonly tileHeight: number;
    readonly columns: number;
    readonly rows: number;
    readonly frames: number;
    /** Every `stride`-th frame is a tile. */
    readonly stride: number;
    readonly quality: number;
    readonly width: number;
    readonly height: number;
  };
  /** Per decoded frame: mean R, G, B (0..255), Rec. 709 luma of those means, and the mean absolute change from the previous frame. */
  readonly frameMeans: readonly (readonly [number, number, number])[];
  readonly luma: readonly number[];
  readonly meanAbsDelta: readonly (number | null)[];
  readonly computedMs: number;
}
