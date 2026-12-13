import "server-only";

import {
  isValidCharacterSourceArtifact,
  resolveCharacterSource,
} from "./character-source";
import { identifyLocalArtifact } from "./local-artifact-identity";
import type { Character, CharacterSourceArtifact } from "./types";

export class CharacterSourceAuthorityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CharacterSourceAuthorityError";
  }
}

/** Resolve and re-hash the selected Source Artifact before source-dependent work. */
export async function verifiedCharacterSource(
  character: Character | null | undefined,
): Promise<CharacterSourceArtifact> {
  const resolution = resolveCharacterSource(character);
  if (resolution.status !== "selected") {
    throw new CharacterSourceAuthorityError(resolution.reason);
  }
  return verifiedCharacterSourceArtifact(resolution.artifact);
}

/** Re-verify an already-frozen project/library source without consulting live inventory. */
export async function verifiedCharacterSourceArtifact(
  artifact: CharacterSourceArtifact | null | undefined,
): Promise<CharacterSourceArtifact> {
  if (!isValidCharacterSourceArtifact(artifact)) {
    throw new CharacterSourceAuthorityError(
      "This character snapshot has no valid Source Artifact. Explicitly link or refresh it before rendering.",
    );
  }
  const observed = await identifyLocalArtifact(artifact.ref).catch(() => null);
  if (
    !observed ||
    observed.sha256 !== artifact.artifactSha256 ||
    observed.byteLength !== artifact.byteLength
  ) {
    throw new CharacterSourceAuthorityError(
      "The selected Source Artifact is missing or its bytes changed. Re-select a verified source before rendering.",
    );
  }
  return artifact;
}
