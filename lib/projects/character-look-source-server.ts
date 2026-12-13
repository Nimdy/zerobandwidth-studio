import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { characterBaselineReadiness, sameComfyRef } from "@/lib/projects/character-source";
import {
  characterLookSourceSha256,
  characterLookSourceSnapshot,
  type CharacterLookArtifactSnapshot,
  type CharacterLookSourceSnapshot,
} from "@/lib/projects/character-look-workflow-package-contract";
import { getCharacter } from "@/lib/projects/character-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { Character, CharacterLook, ComfyRef } from "@/lib/projects/types";

export type CharacterLookSourceErrorCode =
  | "not-found"
  | "baselines-required"
  | "artifact-unavailable"
  | "source-conflict";

export class CharacterLookSourceError extends Error {
  readonly code: CharacterLookSourceErrorCode;
  readonly status: 404 | 409;

  constructor(input: {
    code: CharacterLookSourceErrorCode;
    message: string;
    status?: 404 | 409;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "CharacterLookSourceError";
    this.code = input.code;
    this.status = input.status ?? (input.code === "not-found" ? 404 : 409);
  }
}

export interface CharacterLookSourceProjectionDependencies {
  getCharacter: typeof getCharacter;
  identifyArtifact: typeof identifyLocalArtifact;
}

const DEFAULT_DEPENDENCIES: CharacterLookSourceProjectionDependencies = {
  getCharacter,
  identifyArtifact: identifyLocalArtifact,
};

function lookPlanMaterial(look: CharacterLook): Readonly<{
  name: string;
  description: string;
  config: Readonly<Record<string, string>>;
}> {
  const config = Object.fromEntries(
    Object.entries(look.config ?? {}).filter((entry): entry is [string, string] =>
      typeof entry[1] === "string"),
  );
  return Object.freeze({
    name: look.name,
    description: look.description,
    config: Object.freeze(config),
  });
}

function sameOptionalRef(
  left: ComfyRef | null | undefined,
  right: ComfyRef | null | undefined,
): boolean {
  return (!left && !right) || sameComfyRef(left, right);
}

/** Cheap read-only drift signal for polling; final adoption re-hashes bytes. */
export function characterLookSourceStructureMatches(
  character: Character | null,
  source: CharacterLookSourceSnapshot,
): boolean {
  if (!character || character.id !== source.characterId) return false;
  const look = character.looks?.find((candidate) => candidate.id === source.lookId);
  const baseline = characterBaselineReadiness(character);
  return !!look
    && baseline.ready
    && !!baseline.headshot
    && !!baseline.body
    && stableJsonSha256(lookPlanMaterial(look)) === stableJsonSha256(source.plan)
    && sameComfyRef(baseline.headshot, source.headshot.ref)
    && sameComfyRef(baseline.body, source.fullBody.ref)
    && sameOptionalRef(look.image, source.currentImage?.ref ?? null);
}

function exactLook(
  character: Character | null,
  lookId: string,
): { character: Character; look: CharacterLook; headshot: ComfyRef; body: ComfyRef } {
  if (!character) {
    throw new CharacterLookSourceError({
      code: "not-found",
      message: "Character not found.",
    });
  }
  const look = character.looks?.find((candidate) => candidate.id === lookId);
  if (!look) {
    throw new CharacterLookSourceError({
      code: "not-found",
      message: "Look Plan not found.",
    });
  }
  const baseline = characterBaselineReadiness(character);
  if (!baseline.ready || !baseline.headshot || !baseline.body) {
    throw new CharacterLookSourceError({
      code: "baselines-required",
      message:
        "Confirm the mandatory Front Headshot and Front Full-Body baselines before generating a Look.",
    });
  }
  return {
    character,
    look,
    headshot: baseline.headshot,
    body: baseline.body,
  };
}

async function identified(
  ref: ComfyRef,
  dependencies: CharacterLookSourceProjectionDependencies,
): Promise<CharacterLookArtifactSnapshot> {
  const identity = await dependencies.identifyArtifact(ref);
  return Object.freeze({
    ref: Object.freeze({ ...ref }),
    sha256: identity.sha256,
    byteLength: identity.byteLength,
  });
}

/**
 * Hash the exact current Look Plan, confirmed Headshot, Full Body, and optional
 * current Look image. A second library read rejects selection/plan drift that
 * happened while local bytes were being inspected.
 */
export async function projectCharacterLookSourceSnapshot(
  characterId: string,
  lookId: string,
  dependencyOverrides: Partial<CharacterLookSourceProjectionDependencies> = {},
): Promise<CharacterLookSourceSnapshot> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  const first = exactLook(await dependencies.getCharacter(characterId), lookId);
  let headshot: CharacterLookArtifactSnapshot;
  let fullBody: CharacterLookArtifactSnapshot;
  let currentImage: CharacterLookArtifactSnapshot | null;
  try {
    [headshot, fullBody, currentImage] = await Promise.all([
      identified(first.headshot, dependencies),
      identified(first.body, dependencies),
      first.look.image ? identified(first.look.image, dependencies) : Promise.resolve(null),
    ]);
  } catch (error) {
    throw new CharacterLookSourceError({
      code: "artifact-unavailable",
      message:
        "The current Headshot, Full Body, or Look image could not be verified as stable local bytes.",
      cause: error,
    });
  }

  const second = exactLook(await dependencies.getCharacter(characterId), lookId);
  if (
    stableJsonSha256(lookPlanMaterial(first.look))
      !== stableJsonSha256(lookPlanMaterial(second.look))
    || !sameComfyRef(first.headshot, second.headshot)
    || !sameComfyRef(first.body, second.body)
    || !sameOptionalRef(first.look.image, second.look.image)
  ) {
    throw new CharacterLookSourceError({
      code: "source-conflict",
      message: "The Look Plan or mandatory baselines changed while they were being verified.",
    });
  }

  return characterLookSourceSnapshot({
    version: 1,
    characterId,
    lookId,
    plan: lookPlanMaterial(second.look),
    headshot,
    fullBody,
    currentImage,
  });
}

/** Re-hash current authority and require an exact immutable Run snapshot. */
export async function assertCurrentCharacterLookSource(
  expected: CharacterLookSourceSnapshot,
  dependencyOverrides: Partial<CharacterLookSourceProjectionDependencies> = {},
): Promise<CharacterLookSourceSnapshot> {
  const current = await projectCharacterLookSourceSnapshot(
    expected.characterId,
    expected.lookId,
    dependencyOverrides,
  );
  if (characterLookSourceSha256(current) !== characterLookSourceSha256(expected)) {
    throw new CharacterLookSourceError({
      code: "source-conflict",
      message:
        "The Look Plan, mandatory baseline bytes, or current Look image changed after this Run was prepared.",
    });
  }
  return current;
}
