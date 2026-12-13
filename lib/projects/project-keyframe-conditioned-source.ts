import { frozenFullBodyArtifact, isValidCharacterSourceArtifact } from "@/lib/projects/character-source";
import { shotCharacterSnapshotResolutions } from "@/lib/projects/prompt";
import { badRef } from "@/lib/projects/validate";
import type { CharacterSourceArtifact, ComfyRef, Project, Shot } from "@/lib/projects/types";

/** A reviewed view frozen by casting, not a replacement library Source Artifact. */
export interface ProjectKeyframeConditionedBodyArtifact {
  readonly ref: ComfyRef;
  readonly artifactId: `sha256:${string}`;
  readonly artifactSha256: string;
  readonly byteLength: number;
  readonly selectedFrom: { readonly kind: "frozen-adopted-view"; readonly view: "body" };
}

export interface ProjectKeyframeConditionedReference {
  readonly eligible: boolean;
  readonly view: "source" | "body";
  readonly characterId: string | null;
  readonly artifact: CharacterSourceArtifact | ProjectKeyframeConditionedBodyArtifact | null;
  readonly reason: string | null;
}

/** The same frozen input decision is read by the Workshop, policy and snapshot. */
export function resolveProjectKeyframeConditionedReference(
  project: Project,
  shot: Shot,
): ProjectKeyframeConditionedReference {
  const view = shot.conditionedReferenceView === "body" ? "body" : "source";
  const cast = shotCharacterSnapshotResolutions(project, shot);
  const first = cast[0];
  const refuse = (reason: string): ProjectKeyframeConditionedReference => ({
    eligible: false, view, characterId: first?.characterId ?? null, artifact: null, reason,
  });
  if (view === "body" && cast.length !== 1) {
    return refuse("The adopted Full Body input requires exactly one cast character.");
  }
  if (!first?.snapshot || !isValidCharacterSourceArtifact(first.snapshot.sourceArtifact)) {
    return refuse("The cast member has no verified Source Artifact in the frozen Shot descriptor.");
  }
  if (view === "source") {
    return { eligible: true, view, characterId: first.characterId, artifact: first.snapshot.sourceArtifact, reason: null };
  }
  const body = frozenFullBodyArtifact(project.castDescriptors?.[first.characterId]);
  if (!body || !body.ref || typeof body.ref.filename !== "string"
    || typeof body.ref.subfolder !== "string" || !["input", "output", "temp"].includes(body.ref.type)
    || badRef(body.ref) || !/^[a-f0-9]{64}$/.test(body.sha256)
    || !Number.isSafeInteger(body.byteLength) || body.byteLength <= 0) {
    return refuse("The cast member has no verified adopted Full Body in the frozen Shot descriptor. Adopt a Full Body and re-cast this Shot to refresh it.");
  }
  return { eligible: true, view, characterId: first.characterId, reason: null,
    artifact: { ref: { ...body.ref }, artifactId: `sha256:${body.sha256}`,
      artifactSha256: body.sha256, byteLength: body.byteLength,
      selectedFrom: { kind: "frozen-adopted-view", view: "body" } },
  };
}
