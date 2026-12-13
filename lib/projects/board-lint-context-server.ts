import "server-only";
import { listPlanningArtifactsOfKind } from "@/lib/projects/planning/artifact-store";
import type {
  StoryboardBoardLintDesign,
  StoryboardBoardLintPerson,
  StoryboardBoardLintPieceRules,
  StoryboardBoardLintPlace,
  StoryboardBoardLintSection,
} from "./board-lint";
import { storyboardBoardFindings } from "./board-approval";
import type { StoryboardBoardFinding } from "./board-lint";

/**
 * WHAT A DIRECTOR BOARD WAS PLANNED FROM, for the board checks (design §6.2,
 * §8.3).
 *
 * Several rules hold a planned panel to its production design rather than to
 * its words alone: the gaze aimed at the place's own furniture (P5), wardrobe
 * only when confirmed (P15), a panel's hour and colours against its place's
 * (P16), a hue at piece scope against every palette group (S6), a section's
 * panels against its plan (T2, T4). The design lives in the accepted planning
 * artifacts; this is the one reader that turns them into the checks' input.
 *
 * THE CONTRACT WITH THE PASSES THAT WRITE THEM (design §3.1 kinds, §6.2 and
 * §7.1 schemas). A pass whose content does not have these shapes contributes
 * nothing here, silently -- so the shapes are pinned by
 * `tests/board-lint-rules.test.mjs`, which stores one of each and watches the
 * rule it feeds fire:
 *
 *   `design.style`     { paletteGroups: [{ id, names[] }], pieceRules: PieceRulesV1 }
 *   `design.presence`  PresenceV1: { people: [{ characterId, wardrobe }] }
 *   `design.place:<id>` PlaceV1
 *   `design.props`     { props: [{ id, phrase }] }
 *   `plan.sections`    { sections: [{ sceneNumber, panelCount | slots[], seconds | bars + barSeconds }] }
 *
 * Only ACCEPTED versions are read: a draft is not yet the design.
 */
export const BOARD_LINT_DESIGN_KINDS = Object.freeze({
  style: "design.style",
  presence: "design.presence",
  place: "design.place",
  props: "design.props",
  sections: "plan.sections",
} as const);

type Json = unknown;

function record(value: Json): Record<string, Json> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, Json> : null;
}

function text(value: Json): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function texts(value: Json): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0) : [];
}

function finite(value: Json): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function accepted(projectId: string, kind: string): Json[] {
  return listPlanningArtifactsOfKind(projectId, kind)
    .filter((artifact) => artifact.status === "accepted")
    .map((artifact) => artifact.content);
}

function parsePlace(value: Json): StoryboardBoardLintPlace | null {
  const raw = record(value);
  const id = text(raw?.id);
  const paragraph = text(raw?.paragraph);
  if (!raw || !id || !paragraph) return null;
  const surfaces = texts(raw.surfaces).filter((surface): surface is "dry" | "wet" | "water" => ["dry", "wet", "water"].includes(surface));
  const facets = (Array.isArray(raw.facets) ? raw.facets : [])
    .map((facet) => record(facet))
    .flatMap((facet) => {
      const facetId = text(facet?.id);
      const facetParagraph = text(facet?.paragraph);
      return facet && facetId && facetParagraph ? [{ id: facetId, subject: text(facet.subject) ?? undefined, paragraph: facetParagraph }] : [];
    });
  return {
    id,
    name: text(raw.name) ?? undefined,
    paragraph,
    furniture: texts(raw.furniture),
    practicalLights: texts(raw.practicalLights),
    timeOfDay: text(raw.timeOfDay),
    paletteGroupId: text(raw.paletteGroupId),
    surfaces,
    facets,
  };
}

function parsePerson(value: Json): StoryboardBoardLintPerson | null {
  const raw = record(value);
  const characterId = text(raw?.characterId);
  if (!raw || !characterId) return null;
  const wardrobe = record(raw.wardrobe);
  const origin = text(wardrobe?.origin);
  const text4 = record(wardrobe?.text);
  if (!wardrobe || !origin || !["artist", "bible-quote", "brain-proposal", "casting-source"].includes(origin)) {
    return { characterId, wardrobe: null };
  }
  const variants: Partial<Record<"upper" | "full" | "hand" | "back", string>> = {};
  for (const key of ["upper", "full", "hand", "back"] as const) {
    const variant = text(text4?.[key]);
    if (variant) variants[key] = variant;
  }
  const confirmedBy = text(wardrobe.confirmedBy);
  return {
    characterId,
    wardrobe: {
      text: variants,
      origin: origin as NonNullable<StoryboardBoardLintPerson["wardrobe"]>["origin"],
      confirmedBy: confirmedBy === "artist" || confirmedBy === "vlm-gate-grade" ? confirmedBy : null,
    },
  };
}

function parsePieceRules(value: Json): StoryboardBoardLintPieceRules | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  return {
    allowLettering: raw.allowLettering === true,
    imageryForbidden: texts(raw.imageryForbidden),
    inFrameGazeShare: finite(raw.inFrameGazeShare) ?? undefined,
    compositionClusterMaxShare: finite(raw.compositionClusterMaxShare) ?? undefined,
    placeMaxShare: finite(raw.placeMaxShare) ?? undefined,
    placeMaxConsecutive: finite(raw.placeMaxConsecutive) ?? undefined,
    hard: texts(raw.hard),
  };
}

function parseSections(value: Json): StoryboardBoardLintSection[] {
  const raw = record(value);
  const sections = Array.isArray(raw?.sections) ? raw.sections : [];
  return sections.flatMap((entry) => {
    const section = record(entry);
    if (!section) return [];
    const sceneNumber = finite(section.sceneNumber) ?? (finite(section.sectionIndex) !== null ? finite(section.sectionIndex)! + 1 : null);
    const panelCount = finite(section.panelCount) ?? (Array.isArray(section.slots) ? section.slots.length : null);
    const bars = finite(section.bars);
    const barSeconds = finite(section.barSeconds);
    const seconds = finite(section.seconds) ?? (bars !== null && barSeconds !== null ? bars * barSeconds : null);
    return sceneNumber !== null && panelCount !== null && seconds !== null ? [{ sceneNumber, panelCount, seconds }] : [];
  });
}

/** The accepted design and section plan of a project, as the checks read them; empty on a hand board. */
export function storyboardBoardLintContext(projectId: string): {
  readonly design: StoryboardBoardLintDesign;
  readonly sections: readonly StoryboardBoardLintSection[];
} {
  const style = record(accepted(projectId, BOARD_LINT_DESIGN_KINDS.style)[0] ?? null);
  const presence = record(accepted(projectId, BOARD_LINT_DESIGN_KINDS.presence)[0] ?? null);
  const propsContent = accepted(projectId, BOARD_LINT_DESIGN_KINDS.props)[0] ?? null;
  const propsList = Array.isArray(propsContent) ? propsContent : Array.isArray(record(propsContent)?.props) ? record(propsContent)!.props as Json[] : [];
  const paletteGroups = (Array.isArray(style?.paletteGroups) ? style.paletteGroups : []).flatMap((entry) => {
    const group = record(entry);
    const id = text(group?.id);
    return group && id ? [{ id, names: texts(group.names) }] : [];
  });
  const design: StoryboardBoardLintDesign = {
    paletteGroups,
    places: accepted(projectId, BOARD_LINT_DESIGN_KINDS.place).map(parsePlace).filter((place): place is StoryboardBoardLintPlace => place !== null),
    props: propsList.flatMap((entry) => {
      const prop = record(entry);
      const id = text(prop?.id);
      const phrase = text(prop?.phrase);
      return id && phrase ? [{ id, phrase }] : [];
    }),
    people: (Array.isArray(presence?.people) ? presence.people : []).map(parsePerson).filter((person): person is StoryboardBoardLintPerson => person !== null),
    pieceRules: parsePieceRules(style?.pieceRules),
  };
  return { design, sections: parseSections(accepted(projectId, BOARD_LINT_DESIGN_KINDS.sections)[0] ?? null) };
}

/**
 * Every deterministic finding on the project's board NOW, with its accepted
 * design: what the approval, the build, the Director's context and the
 * findings route all read (the one-shot gate did too, until its retirement on
 * 2026-11-23), so none of them can judge a board
 * by a different set of rules. Library names are optional because only W22,
 * a non-refusing rule, reads them.
 */
export function storyboardBoardFindingsNow(
  project: Parameters<typeof storyboardBoardFindings>[0],
  options: { readonly libraryNames?: readonly string[] } = {},
): StoryboardBoardFinding[] {
  const { design, sections } = storyboardBoardLintContext(project.id);
  return storyboardBoardFindings(project, { design, sections, libraryNames: options.libraryNames });
}
