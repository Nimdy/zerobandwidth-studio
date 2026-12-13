import { musicPlanningApplies } from "./shared";
import "server-only";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { lintStoryboardBoard } from "@/lib/projects/board-lint";
import type { JsonValue } from "@/lib/receipts/types";
import { listPlanningArtifactsOfKind } from "../artifact-store";
import { DIRECTOR_COMPOSER_VERSION } from "../compose-panel";
import { parseDesignStyleV1, parsePlaceV1, type DesignStyleV1, type PlaceV1 } from "../director-types";
import { contentWords } from "../leak-check";
import type { PitchPlaceV1 } from "../look-types";
import { lintPlanningProse, type PlanningFinding } from "../planning-findings";
import { designPlaceMessages, type DesignPlacePromptMaterial } from "../prompts/design-place";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningInputShas } from "../sources-server";
import { registerPlannerStage, requireInputContent, type PlannerParse } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  DIRECTOR_STAGE_ORDER,
  LOOK_REF,
  NOTES_REF,
  STYLE_REF,
  acceptedChosenPitch,
  recordedCast,
  recordedChosenPitch,
  recordedNotes,
} from "./shared";

/**
 * S12, ONE PLACE (design §3.4, §6.2 PlaceV1, §6.3): one pass per place the
 * chosen pitch names, keyed by the place's id (`design-place` with key
 * `<placeId>`, writing `design.place:<placeId>`).
 *
 * Validated by §6.3 through the board checks themselves: the place is set on
 * a probe panel on a Director board with the accepted palette groups, so its
 * time words are held to its hour (S5), its wet words to its surfaces (S7),
 * and its words to the board's word rules at place scope. Code adds what the
 * board has no rule for: nobody in the paragraph, no framing clause (S8), the
 * word targets (a REPORT, never a refusal: F13), and a content noun this place
 * shares with three or more of the piece's other places (V10, the "liquid
 * channels" case).
 *
 * FACETS carry the panels whose subject is not the place's main axis; they are
 * what fixed the approved board's one-point road drag.
 */

interface Material extends DesignPlacePromptMaterial {
  /** The piece's OTHER accepted places, read for the V10 check only (never sent to the prompt). */
  readonly siblings: readonly PlaceV1[];
  readonly names: readonly string[];
}

const PARAGRAPH_WORDS = { min: 30, max: 90 } as const;
const FACET_WORDS = { min: 30, max: 70 } as const;

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

function parseAnswer(answer: unknown, material: Material): PlannerParse<PlaceV1> {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return { ok: false, error: "The place must be a JSON object." };
  /* The id and name are the pitch's; code owns them. */
  const parsed = parsePlaceV1({ ...(answer as Record<string, unknown>), id: material.place.id, name: material.place.name });
  if (!parsed.ok) return parsed;
  const groups = material.style.paletteGroups.map((group) => group.id);
  if (parsed.value.paletteGroupId !== null && !groups.includes(parsed.value.paletteGroupId)) {
    return { ok: false, error: `The place: paletteGroupId "${parsed.value.paletteGroupId}" is not one of the style's groups (${groups.join(", ")}).` };
  }
  /*
   * A SHOT NEEDS SOMETHING TO TRAVEL TOWARD. Every planned camera move ends on
   * a piece of the place's furniture or one of its lights, copied exactly
   * (§8as, §8bo), so a place naming neither let no shot set there parse, and
   * the shots pass failed three times without naming the place (review
   * 2026-09-24). Refused here, where the brain can still add them.
   */
  if (parsed.value.furniture.length + parsed.value.practicalLights.length === 0) {
    return { ok: false, error: "The place names no furniture and no practical lights; list the things in it a view can travel toward (each exactly as the paragraph writes it)." };
  }
  return parsed;
}

/** The board's own checks on the place, on a probe panel set there (the contract derivation's technique). */
function boardPlaceFindings(place: PlaceV1, style: DesignStyleV1, names: readonly string[]): PlanningFinding[] {
  const findings = lintStoryboardBoard({
    board: {
      panels: [{
        id: `probe.${place.id}`,
        order: 0,
        sceneNumber: 1,
        sketchPrompt: place.paragraph,
        castExcluded: true,
        plan: {
          artifactId: "design-place",
          slot: 0,
          placeId: place.id,
          facetId: null,
          presence: { kind: "none" },
          composerVersion: DIRECTOR_COMPOSER_VERSION,
          timing: "bars",
          composedSha256: sha256Hex(place.paragraph),
        },
      }],
      casting: [],
    },
    songDurationSeconds: null,
    fps: 24,
    libraryNames: names,
    design: {
      paletteGroups: style.paletteGroups,
      places: [{
        id: place.id,
        name: place.name,
        paragraph: place.paragraph,
        furniture: place.furniture,
        practicalLights: place.practicalLights,
        timeOfDay: place.timeOfDay,
        paletteGroupId: place.paletteGroupId,
        surfaces: place.surfaces,
        facets: place.facets,
      }],
    },
  });
  return findings
    .filter((finding) => finding.scope.kind === "place")
    .map((finding) => ({
      code: finding.code,
      severity: finding.severity,
      path: finding.scope.id === `place.${place.id}` ? "paragraph" : `facets.${String(finding.scope.id).slice(`place.${place.id}.`.length)}`,
      message: finding.message,
      ...(finding.match ? { match: finding.match } : {}),
      measuredRef: finding.measuredRef,
    }));
}

const stem = (word: string) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);

function checkPlace(place: PlaceV1, material: Material): PlanningFinding[] {
  const findings = boardPlaceFindings(place, material.style, material.names);
  findings.push(...lintPlanningProse(
    [
      { path: "paragraph", text: place.paragraph, renderBound: true },
      ...place.facets.map((facet, index) => ({ path: `facets[${index}].paragraph`, text: facet.paragraph, renderBound: true })),
    ],
    /* The board checks above own the word rules and S7 at place scope. */
    { boardWords: false, surfaceWordsAllowed: true, noPeople: true, noFraming: true, names: material.names },
  ));
  const count = words(place.paragraph);
  if (count < PARAGRAPH_WORDS.min || count > PARAGRAPH_WORDS.max) {
    findings.push({
      code: "PLACE-LENGTH", severity: "report", path: "paragraph",
      message: `The paragraph is ${count} words; the target is ${PARAGRAPH_WORDS.min}-${PARAGRAPH_WORDS.max} (the approved board's run 32-82).`,
      measuredRef: "design §6.2 PlaceV1, F13 (a report, never a refusal)",
    });
  }
  place.facets.forEach((facet, index) => {
    const n = words(facet.paragraph);
    if (n < FACET_WORDS.min || n > FACET_WORDS.max) {
      findings.push({
        code: "PLACE-LENGTH", severity: "report", path: `facets[${index}].paragraph`,
        message: `Facet "${facet.id}" is ${n} words; the target is ${FACET_WORDS.min}-${FACET_WORDS.max}.`,
        measuredRef: "design §6.2 PlaceV1 facets",
      });
    }
  });
  if (place.facets.length < 1 || place.facets.length > 3) {
    findings.push({
      code: "FACETS", severity: "report", path: "facets",
      message: `The place has ${place.facets.length} facet${place.facets.length === 1 ? "" : "s"}; one to three give the panels whose subject is not the place's main view somewhere else to stand.`,
      measuredRef: "design §6.2 PlaceV1 facets; the approved board's one-point road drag, fixed by facets",
    });
  }
  if (place.furniture.length < 3) {
    findings.push({
      code: "FURNITURE", severity: "report", path: "furniture",
      message: `The place names ${place.furniture.length} piece${place.furniture.length === 1 ? "" : "s"} of furniture; three or more give a gaze and a camera destination somewhere to land.`,
      measuredRef: "design §6.2 (furniture >= 3 recommended)",
    });
  }
  if (place.timeOfDay.trim().toLowerCase() !== material.place.timeOfDay.trim().toLowerCase()) {
    findings.push({
      code: "HOUR", severity: "report", path: "timeOfDay",
      message: `The pitch set this place at "${material.place.timeOfDay}" and the design sets it at "${place.timeOfDay}".`,
    });
  }
  /* V10: a content noun this place shares with three or more other places of the piece. */
  if (material.siblings.length >= 3) {
    const own = new Set(contentWords(place.paragraph).map(stem).filter((word) => word.length >= 4));
    const shared = [...own].filter((word) =>
      material.siblings.filter((sibling) => contentWords(sibling.paragraph).map(stem).includes(word)).length >= 3).sort();
    if (shared.length) {
      findings.push({
        code: "V10", severity: "report", path: "paragraph", match: shared.join(", "),
        message: `This place shares ${shared.map((word) => `"${word}"`).join(", ")} with three or more of the piece's other places; the places start to read as one.`,
        measuredRef: "design §6.3 V10 ('liquid channels' through the single bible, vb_35b.md)",
      });
    }
  }
  return findings;
}

function siblingsOf(projectId: string, placeId: string): PlaceV1[] {
  return listPlanningArtifactsOfKind(projectId, DIRECTOR_KINDS.place)
    .filter((artifact) => artifact.status === "accepted" && artifact.key !== placeId)
    .flatMap((artifact) => {
      const parsed = parsePlaceV1(artifact.content);
      return parsed.ok ? [parsed.value] : [];
    });
}

registerPlannerStage<Material, null, PlaceV1>({
  stage: "design-place",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.place,
  passVersion: "design-place@2",
  order: DIRECTOR_STAGE_ORDER["design-place"],
  roomPass: "design-place",
  brain: { thinking: true, maxTokens: 6_000, temperature: 0.8 },
  keys: (project) => acceptedChosenPitch(project)?.places.map((place) => place.id) ?? [],
  inputs: (project) => planningInputShas(project, [LOOK_REF, STYLE_REF, NOTES_REF, PLANNING_SOURCE_REFS.cast]),
  gather: async (context) => {
    const pitch = recordedChosenPitch(context);
    const place: PitchPlaceV1 | undefined = pitch.places.find((entry) => entry.id === context.key);
    if (!place) throw new Error(`The chosen pitch names no place "${context.key}".`);
    const style = parseDesignStyleV1(requireInputContent(context, STYLE_REF));
    if (!style.ok) throw new Error(style.error);
    return {
      pitch,
      place,
      style: style.value,
      notes: recordedNotes(context),
      siblings: siblingsOf(context.projectId, context.key),
      names: (await recordedCast(context)).characters.map((character) => character.name),
    };
  },
  messages: (material, _page, retake) => designPlaceMessages(material, retake),
  parse: (answer, material) => parseAnswer(answer, material),
  check: (place, material) => ({ value: place, findings: checkPlace(place, material) }),
  leakFields: (place) => [
    { path: "paragraph", text: place.paragraph },
    ...place.facets.map((facet, index) => ({ path: `facets[${index}].paragraph`, text: facet.paragraph })),
  ],
  validate: (content: JsonValue) => {
    const parsed = parsePlaceV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (place) => `${place.name} · ${words(place.paragraph)} words · ${place.facets.length} facet${place.facets.length === 1 ? "" : "s"}`,
});
