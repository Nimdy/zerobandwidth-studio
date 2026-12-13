"use client";

import {
  CharacterManagedReferenceWorkbench,
  type CharacterManagedReferenceWorkbenchAdapter,
} from "@/components/cast/character-side-profile-workbench";
import {
  acceptCharacterHeadshotCandidate,
  adoptCharacterHeadshotRun,
  characterHeadshotCandidateMediaUrl,
  getCharacterHeadshotProjection,
  getCharacterHeadshotRunOutput,
  issueCharacterHeadshotCandidate,
  reviewCharacterHeadshotRun,
  runCharacterHeadshotCandidate,
} from "@/lib/api-client";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type { Character } from "@/lib/projects/types";
import type { CharacterStudioMode } from "@/components/cast/reference-pack";

interface CharacterHeadshotWorkbenchProps {
  character: Character;
  mode?: CharacterStudioMode;
  onClose: () => void;
  onCharacterAdopted: (character: Character) => void;
}

/**
 * Strict Headshot adapter over the shared managed-reference lifecycle. Review
 * and adoption remain separate explicit commands bound to their exact routes.
 */
const HEADSHOT_MANAGED_REFERENCE_WORKBENCH_ADAPTER = {
  definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  getProjection: getCharacterHeadshotProjection,
  issueCandidate: issueCharacterHeadshotCandidate,
  acceptCandidate: acceptCharacterHeadshotCandidate,
  runCandidate: runCharacterHeadshotCandidate,
  getRunOutput: getCharacterHeadshotRunOutput,
  candidateMediaUrl: characterHeadshotCandidateMediaUrl,
  reviewRun: reviewCharacterHeadshotRun,
  adoptRun: adoptCharacterHeadshotRun,
} satisfies CharacterManagedReferenceWorkbenchAdapter<
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
>;

export function CharacterHeadshotWorkbench({
  character,
  mode = "advanced",
  onClose,
  onCharacterAdopted,
}: CharacterHeadshotWorkbenchProps) {
  return (
    <CharacterManagedReferenceWorkbench
      adapter={HEADSHOT_MANAGED_REFERENCE_WORKBENCH_ADAPTER}
      character={character}
      mode={mode}
      onClose={onClose}
      onCharacterAdopted={onCharacterAdopted}
    />
  );
}
