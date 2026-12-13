/** Browser-safe research contracts. These deliberately do not impersonate case receipts. */
export type ResearchSplit = "train" | "validation" | "test";
export type ResearchAssetKind = "original" | "prediction" | "residual" | "depth" | "alpha" | "target" | "sheet";
/** Whether a retained research archive is on this host (an lstat, never a verification), and why not. */
export type ResearchScenePresence = { available: boolean; reason: string | null };
export type ResearchImage = { url: string; sha256: string; byteLength: number; role: string };
export type ResearchNavigation = { yaw: number; pitch: number; roll: number; panX: number; panY: number; zoom: number };
export type ResearchCameraPose = { width: number; height: number; K: number[]; w2c: number[] };
export type ResearchCamera = ResearchCameraPose & {
  id: string; split: ResearchSplit; label: string; metadataSha256: string;
  source: ResearchImage;
  retained?: Partial<Record<Exclude<ResearchAssetKind, "original">, ResearchImage>>;
  measurement?: ResearchCameraMeasurement;
};
export type ResearchCameraMeasurement = {
  ssim: number; psnrDb: number; nMAE: number; pixelCount: number;
  iteration: 30000; evaluationSha256: string; name: string;
  scope: "historical-per-camera";
};
export type ResearchRenderer = { id: string; sourceSha256: string; gsplatVersion: string; shDegree: number };
export type ResearchScene = {
  schema: "forensic-research-scene/v1"; id: "lego-30k"; label: string;
  sourceRole: "SYNTHETIC_SOURCE"; modelRole: "RESEARCH_RECONSTRUCTION";
  qualification: "UNQUALIFIED"; uncertainty: "UNKNOWN";
  checkpoint: { sha256: string; byteLength: number; count: number; shDegree: number; step: number };
  configuration: { sha256: string; value: Record<string, unknown> };
  cameras: ResearchCamera[];
  navigation: {
    enabled: boolean; reason: string | null; center: [number, number, number];
    limits: { yaw: number; pitch: number; roll: number; pan: number; zoomMin: number; zoomMax: number; width: number; height: number; debounceMs: number };
  };
  renderer: ResearchRenderer;
  provenance: { archive: string; bindingSha256: string; cameraConvention: string; imageTreatment: string; producerFiles: Record<string, string>; historicalApplicationReceipt: null; heldOutExcludedFromTraining: true; heldOutPolicy: string };
  evaluation: { sha256: string; iteration: number; train: ResearchMeasurement; validation: ResearchMeasurement; test: ResearchMeasurement };
  limitations: string[];
};
export type ResearchMeasurement = { n: number; ssim: number; psnrDb: number; nMAE: number };
export type ResearchRenderRequest = { sessionId: string; requestId: string; sourceCameraId: string; navigation: ResearchNavigation; width: number; height: number };
export type ResearchRenderState = {
  jobId: string; requestId: string; status: "pending" | "complete" | "failed" | "cancelled";
  image?: ResearchImage; camera?: ResearchCameraPose; renderer?: ResearchRenderer;
  role?: "SYNTHESIZED_VIEW"; error?: string;
};
