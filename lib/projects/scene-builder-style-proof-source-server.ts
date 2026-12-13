import "server-only";

import {
  sceneBuilderStyleProofSourceSha256,
  sceneBuilderStyleProofSourceSnapshot,
  type SceneBuilderStyleProofSourceSnapshot,
} from "@/lib/projects/scene-builder-style-proof-contract";
import { getProjectReadOnly } from "@/lib/projects/store";

function proofDimensions(width: number, height: number): { width: number; height: number } {
  const ratio = width / Math.max(1, height);
  if (ratio > 1.2) return { width: 1024, height: 576 };
  if (ratio < 0.83) return { width: 576, height: 1024 };
  return { width: 1024, height: 1024 };
}

export async function projectSceneBuilderStyleProofSource(
  projectId: string,
  sessionId: string,
  conceptId: string,
): Promise<SceneBuilderStyleProofSourceSnapshot> {
  const project = await getProjectReadOnly(projectId);
  const session = project?.sceneBuilderStudio?.sessions.find((value) => value.id === sessionId);
  const concept = session?.styleConcepts.find((value) => value.id === conceptId);
  const anchor = session?.styleAnchor
    ? session.sources.find(
        (value) => value.artifactId === session.styleAnchor?.sourceArtifactId,
      )
    : null;
  if (!project || !session || !concept) {
    throw new Error("The exact analyzed Scene Builder style concept is unavailable.");
  }
  if (!anchor || anchor.sha256 !== session.styleAnchor?.sourceSha256) {
    throw new Error("Select one uploaded Reference Pack source as the reviewed Style Proof anchor.");
  }
  return sceneBuilderStyleProofSourceSnapshot({
    version: 2,
    projectId,
    sessionId,
    sourceSetSha256: session.sourceSetSha256,
    artDirectionSha256: session.artDirectionSha256,
    conceptSetSha256: session.conceptSetSha256,
    anchor: {
      artifactId: anchor.artifactId,
      sha256: anchor.sha256,
      byteLength: anchor.byteLength,
      mediaType: anchor.mediaType,
      originalName: anchor.originalName,
      width: anchor.width,
      height: anchor.height,
      declaredRole: anchor.declaredRole,
    },
    artDirection: session.artDirection,
    concept,
    ...proofDimensions(project.width, project.height),
  });
}

export async function assertCurrentSceneBuilderStyleProofSource(
  expected: SceneBuilderStyleProofSourceSnapshot,
): Promise<SceneBuilderStyleProofSourceSnapshot> {
  const current = await projectSceneBuilderStyleProofSource(
    expected.projectId,
    expected.sessionId,
    expected.concept.id,
  );
  if (sceneBuilderStyleProofSourceSha256(current) !== sceneBuilderStyleProofSourceSha256(expected)) {
    throw new Error("The Reference Pack or analyzed style concept changed after this Style Proof Run was prepared.");
  }
  return current;
}

export async function sceneBuilderStyleProofSourceIsCurrent(
  expected: SceneBuilderStyleProofSourceSnapshot,
): Promise<boolean> {
  try {
    await assertCurrentSceneBuilderStyleProofSource(expected);
    return true;
  } catch {
    return false;
  }
}
