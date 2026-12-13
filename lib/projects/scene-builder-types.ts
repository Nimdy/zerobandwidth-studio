/** Client-safe records for an uploaded, planning-only storyboard image. */
export interface SceneBuilderSourceArtifactV1 {
  role: "planning-board";
  artifactId: string;
  sha256: string;
  byteLength: number;
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  originalName: string;
  width: number;
  height: number;
}

export interface SceneBuilderSceneV1 {
  sceneNumber: number;
  start: number;
  end: number;
  title: string;
  description: string;
  camera: string;
  mood: string;
  color: string;
  confidence: number;
}

export interface SceneBuilderPlanV1 {
  version: 1;
  id: string;
  scope:
    | { kind: "project" }
    | { kind: "scene"; sceneNumber: number };
  source: SceneBuilderSourceArtifactV1;
  analyzer: {
    kind: "local-cpu-vlm";
    model: string;
  };
  concept: string;
  visualStyle: string;
  motifs: string[];
  scenes: SceneBuilderSceneV1[];
  storyboardText: string;
  shotCount: number;
  warnings: string[];
  createdAt: string;
  appliedAt?: string;
}

export interface SceneBuilderStateV1 {
  version: 1;
  plans: SceneBuilderPlanV1[];
  activeProjectPlanId?: string;
  activeScenePlanIds?: Record<string, string>;
}
