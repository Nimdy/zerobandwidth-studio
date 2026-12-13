import {
  lintStoryboardBoard,
  type StoryboardBoardFinding,
  type StoryboardBoardLintInput,
} from "@/lib/projects/board-lint";
import {
  STORYBOARD_STILL_FINISH_DEFAULT,
  STORYBOARD_STYLE_CONTRACT_VERSION,
  type StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { DIRECTOR_COMPOSER_VERSION } from "./compose-panel";
import type { DesignStyleV1, PlaceV1 } from "./director-types";

/**
 * THE CONTRACT, DERIVED (ARTIST_DIRECTOR_DESIGN §6.4). On a Director board the
 * style contract is not copied from a chosen direction's prose; it is built
 * field by field from the accepted look, and it is refused until the shared
 * text rules find nothing in it.
 *
 *   world      the piece world sentence
 *   staging    "" -- composition belongs to each panel. Staging composes into
 *              every sketch (`storyboard-style-contract.ts`), and the approved
 *              board's staging carried "one sharp subject ... bokeh" into 28
 *              figureless sketches (S12)
 *   light      the tonal light law, S12-clean
 *   filmLook   the piece-wide GRADE only: on a colour medium it composes into
 *              every sketch, so a hue here must be in every palette group
 *              (S6). The approved "purple and cyan" fails that against the
 *              white and dawn groups. Capture (stock, lens, grain) is never
 *              read from the look into it
 *   tags       the medium's format tags (they never reach a sketch)
 *   styleTags  the idiom's treatment, or ""
 *   finish     "unset" (the still layer's legacy id)
 *
 * REFUSED UNLESS S1-S13 ARE CLEAN, as far as the first slice implements them
 * (S1, S3, S4, S5, S6, S7, S11, S12). The check is `lintStoryboardBoard`, the
 * same the approval runs, over a probe board with one panel set in each
 * designed place -- so a time of day at piece scope is held against the
 * places' own hours (S5), and a hue against every group (S6). Findings that
 * are not S rules (W2's "low key", say) are returned and do not refuse.
 */

export interface ContractDerivation {
  readonly contract: StoryboardStyleContractV1;
  /** Every finding on the derived contract's own fields. */
  readonly findings: readonly StoryboardBoardFinding[];
  /** The S findings that refuse the write; empty when the contract may be written. */
  readonly refusals: readonly StoryboardBoardFinding[];
}

/** The piece-wide contract a look derives, before any check. */
export function derivedStoryboardStyleContract(style: DesignStyleV1): StoryboardStyleContractV1 {
  return {
    version: STORYBOARD_STYLE_CONTRACT_VERSION,
    world: style.world.trim(),
    staging: "",
    light: style.lightLaw.trim(),
    filmLook: style.grade.trim(),
    tags: style.formatTags.trim(),
    styleTags: style.treatment.trim(),
    finish: STORYBOARD_STILL_FINISH_DEFAULT,
  };
}

/**
 * Derive the contract and check it. `castNames` are the official cast's (S1);
 * `places` are the accepted designed places, each of which gets one probe
 * panel so the checks can see its hour and palette.
 */
export function deriveStoryboardStyleContract(input: {
  readonly style: DesignStyleV1;
  readonly places: readonly PlaceV1[];
  readonly casting: StoryboardBoardLintInput["board"]["casting"];
}): ContractDerivation {
  const contract = derivedStoryboardStyleContract(input.style);
  /* One empty, planned panel per place: nobody in it, its words the place's own paragraph. */
  const probes = input.places.map((place, index) => ({
    id: `probe.${place.id}`,
    order: index,
    sceneNumber: index + 1,
    sketchPrompt: place.paragraph,
    castExcluded: true as const,
    plan: {
      artifactId: "contract-derivation",
      slot: 0,
      placeId: place.id,
      facetId: null,
      presence: { kind: "none" as const },
      composerVersion: DIRECTOR_COMPOSER_VERSION,
      timing: "bars" as const,
      composedSha256: sha256Hex(place.paragraph),
    },
  }));
  const findings = lintStoryboardBoard({
    board: { panels: probes, casting: input.casting, styleContract: contract },
    songDurationSeconds: null,
    fps: 24,
    design: {
      paletteGroups: input.style.paletteGroups,
      places: input.places.map((place) => ({
        id: place.id,
        name: place.name,
        paragraph: place.paragraph,
        furniture: place.furniture,
        practicalLights: place.practicalLights,
        timeOfDay: place.timeOfDay,
        paletteGroupId: place.paletteGroupId,
        surfaces: place.surfaces,
      })),
    },
  }).filter((finding) => finding.scope.kind === "contract");
  /*
   * NOTHING TO CHECK AGAINST IS NOT A PASS. With no palette groups and no
   * places, S6 has no groups to intersect and no panels to read a palette off,
   * so any hue in the grade passed and the contract could be written unchecked
   * (review 2026-09-24). Derive once the design has either.
   */
  if (input.style.paletteGroups.length === 0 && input.places.length === 0) {
    findings.push({
      code: "S6",
      layer: "L1",
      severity: "block",
      scope: { kind: "contract", id: "contract.filmLook" },
      segment: "contract.filmLook",
      message:
        "The design has no palette groups and no places yet, so nothing can say whether the film look's hues belong to "
        + "every part of the piece. Design the places or the palette first.",
      observed: "no palette groups, no places",
      expected: "at least one palette group or place",
      measuredRef: "design §6.4; a derivation with nothing to intersect passed any hue (review 2026-09-24)",
    });
  }
  return {
    contract,
    findings,
    refusals: findings.filter((finding) => finding.code.startsWith("S")),
  };
}
