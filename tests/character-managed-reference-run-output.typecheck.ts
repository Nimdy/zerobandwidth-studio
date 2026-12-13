import type {
  CharacterHeadshotHumanReviewEvidence,
  CharacterHeadshotRunOutputProjection,
  CharacterManagedReferenceHumanReviewEvidence,
  CharacterManagedReferenceRunOutputProjection,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import type {
  CharacterSideProfileHumanReviewEvidence,
  CharacterSideProfileRunOutputProjection,
} from "@/lib/projects/character-side-profile-run-output";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends
    (<Value>() => Value extends Right ? 1 : 2)
    ? (<Value>() => Value extends Right ? 1 : 2) extends
        (<Value>() => Value extends Left ? 1 : 2)
      ? true
      : false
    : false;

type Assert<Value extends true> = Value;

type GenericSideEvidence = CharacterManagedReferenceHumanReviewEvidence<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
>;
type GenericSideProjection = CharacterManagedReferenceRunOutputProjection<
  typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
>;

type SideEvidenceIsExact = Assert<Equal<
  CharacterSideProfileHumanReviewEvidence,
  GenericSideEvidence
>>;
type SideProjectionIsExact = Assert<Equal<
  CharacterSideProfileRunOutputProjection,
  GenericSideProjection
>>;

type GenericHeadshotEvidence = CharacterManagedReferenceHumanReviewEvidence<
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
>;
type GenericHeadshotProjection = CharacterManagedReferenceRunOutputProjection<
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
>;

type HeadshotEvidenceIsExact = Assert<Equal<
  CharacterHeadshotHumanReviewEvidence,
  GenericHeadshotEvidence
>>;
type HeadshotProjectionIsExact = Assert<Equal<
  CharacterHeadshotRunOutputProjection,
  GenericHeadshotProjection
>>;
type HeadshotTargetIsExact = Assert<Equal<
  CharacterHeadshotRunOutputProjection["targetView"],
  "headshot"
>>;
type HeadshotQuestionsAreRegistryBound = Assert<Equal<
  CharacterHeadshotRunOutputProjection["humanReviewProtocol"]["questions"],
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.questions
>>;
type HeadshotResponsesAreRegistryBound = Assert<Equal<
  CharacterHeadshotRunOutputProjection["humanReviewProtocol"]["responses"],
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.responses
>>;

declare const headshotProjection: CharacterHeadshotRunOutputProjection;
// @ts-expect-error Headshot evidence cannot cross the closed Side target boundary.
const forbiddenSideProjection: CharacterSideProfileRunOutputProjection =
  headshotProjection;

export type CharacterManagedReferenceRunOutputTypeChecks =
  | SideEvidenceIsExact
  | SideProjectionIsExact
  | HeadshotEvidenceIsExact
  | HeadshotProjectionIsExact
  | HeadshotTargetIsExact
  | HeadshotQuestionsAreRegistryBound
  | HeadshotResponsesAreRegistryBound;

void forbiddenSideProjection;
