import { musicPlanningApplies } from "./shared";
import "server-only";
import { createStoryboardBoard, getProject, updateStoryboardBoardStyleContract } from "@/lib/projects/store";
import {
  storyboardBoardSketchEngine,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchFigures,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  storyboardSketchEngineHardwareRefusal,
  storyboardSketchEngineBornOn,
  storyboardSketchEnginesOn,
  type StoryboardSketchEngine,
} from "@/lib/projects/storyboard-board-types";
import { parseStoryboardStyleContract } from "@/lib/projects/storyboard-style-contract";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { listPlanningArtifactsOfKind } from "../artifact-store";
import { deriveStoryboardStyleContract } from "../contract-derivation";
import { parseDesignStyleV1, parsePlaceV1, type DesignStyleV1, type PlaceV1 } from "../director-types";
import { pitchFinishSentence, type PitchV1 } from "../look-types";
import { namedColour } from "../named-colours";
import { lintArtistWords, lintPlanningProse, type PlanningFinding, type PlanningProseField } from "../planning-findings";
import {
  DIRECTOR_SKETCH_ENGINES,
  DIRECTOR_SKETCH_MEDIA,
  designStyleMessages,
  type DesignStylePromptMaterial,
} from "../prompts/design-style";
import { EXEMPLAR_STYLE, SPECTACLE_STYLE } from "../prompts/exemplar";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningInputShas } from "../sources-server";
import { styleSpectacleFindings } from "../spectacle-checks";
import { registerPlannerStage, type PlannerParse } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  DIRECTOR_STAGE_ORDER,
  LOOK_REF,
  NOTES_REF,
  recordedChosenPitch,
  recordedNotes,
  recordedWords,
} from "./shared";

/**
 * S9, THE STYLE LOCK (design §3.4, §4.2, §6.4). From the chosen pitch: the
 * world sentence, the tonal light law, the grade, one finish sentence per
 * palette group, the sketch idiom mapped onto the sketch settings that exist,
 * and the Piece Law this piece proposes, every value marked as the brain's so
 * the artist sees it and changes it (D7: the recipe is never a default).
 *
 * CHECKED AS THE CONTRACT IT BECOMES. The world, light and grade are derived
 * into the board's style contract (§6.4), and the derivation's S findings are
 * blocks here, so a look that would be refused on accept is retaken now.
 *
 * WHAT THE MUSIC ASKS OF IT (the wow lab, 2026-09-25): a light ARC beside the
 * tonal law (where the light starts, what each set piece adds, the light at
 * the harmonic turn), imageryForbidden held to render hazards and the
 * artist's own bans, and allowed actions done without the hands
 * (`styleSpectacleFindings`).
 *
 * THE FINISH IS CODE'S (design-style@2, 2026-09-26). The brain no longer
 * writes a finish sentence or the format words: every one it wrote for a
 * photograph carried grain or crushed blacks into every still, and one copied
 * the example's gouache into a photoreal piece. Code composes both from the
 * chosen pitch at parse (`pitchFinishSentence`): a photograph's finish is its
 * medium phrase and the group's colours, a made medium's adds its surface
 * line, and an artist's style entry carries its own words whatever its
 * family; the format words are the medium phrase. What they say is the
 * pitch's, so it is checked and said here but never retaken. An accepted
 * style from before keeps the finish it was accepted with; a re-plan takes the
 * new one.
 *
 * PROJECTED ON ACCEPT onto the board: the derived contract and the sketch
 * settings, through the store's existing writers -- the board is created
 * through the store's own creator when the project has none -- and refused,
 * not forced, while a panel is sketching.
 */

type Material = DesignStylePromptMaterial;

/** What an accept's `confirm` names to let the style lock replace a person's contract on their board. */
export const DIRECTOR_STYLE_CONFIRM = "style-contract";

/* Every finish is its medium phrase and its colours, a made medium's with its surface line too (`pitchFinishSentence`). */
const FINISH_WORDS = { min: 3, max: 60 } as const;

/**
 * The engines the Director may choose on THIS machine: the ones it draws with
 * (a Spark-only engine chosen elsewhere left a board created with no contract,
 * review 2026-09-24), less the reference engine, which draws from a sheet
 * panel the Director never makes and refuses every panel without one.
 */
export function directorSketchEnginesOn(hardwareProfileId: string | null | undefined): StoryboardSketchEngine[] {
  const engines = storyboardSketchEnginesOn(hardwareProfileId).filter((engine) => DIRECTOR_SKETCH_ENGINES[engine] !== undefined);
  // The engine a board is born with here leads the menu (klein base on the DGX Spark, 2026-09-28).
  const born = storyboardSketchEngineBornOn(hardwareProfileId);
  return born && engines.includes(born) ? [born, ...engines.filter((engine) => engine !== born)] : engines;
}

/**
 * The style as the brain must write it: every group of the pitch named, the
 * sketch and pacing chosen, the law proposed. The finish and the format words
 * are code's, composed from the pitch whatever the answer wrote there.
 */
function parseStyleAnswer(answer: unknown, pitch: PitchV1, engines: readonly StoryboardSketchEngine[]): PlannerParse<DesignStyleV1> {
  const parsed = parseDesignStyleV1(answer);
  if (!parsed.ok) return parsed;
  const style: DesignStyleV1 = {
    ...parsed.value,
    formatTags: pitch.medium.phrase,
    paletteGroups: parsed.value.paletteGroups.map((group) => ({ ...group, finishSentence: pitchFinishSentence(pitch, group.id, group.names) })),
  };
  if (style.sketch && DIRECTOR_SKETCH_MEDIA[style.sketch.medium] === undefined) {
    return { ok: false, error: `The style: sketch.medium "${style.sketch.medium}" is not one of the media offered (${Object.keys(DIRECTOR_SKETCH_MEDIA).join(", ")}).` };
  }
  if (style.sketch && !engines.includes(style.sketch.engine)) {
    return { ok: false, error: `The style: sketch.engine "${style.sketch.engine}" is not one this machine draws with (${engines.join(", ")}).` };
  }
  const pitchGroups = [...new Set(pitch.palette.map((entry) => entry.group))];
  const missing = pitchGroups.filter((group) => !style.paletteGroups.some((row) => row.id === group));
  if (missing.length) return { ok: false, error: `The style: paletteGroups leaves out the pitch's group${missing.length === 1 ? "" : "s"} ${missing.join(", ")}.` };
  for (const group of style.paletteGroups) {
    const unknown = group.names.filter((name) => !namedColour(name));
    if (unknown.length) return { ok: false, error: `The style: paletteGroups "${group.id}" names ${unknown.join(", ")}, not in the colour list.` };
  }
  if (!style.sketch) return { ok: false, error: "The style: sketch is missing; choose the medium, engine, fidelity and figures." };
  if (!style.pacing) return { ok: false, error: "The style: pacing is missing." };
  if (!style.pieceRules) return { ok: false, error: "The style: pieceRules is missing; propose this piece's law." };
  if (!style.world) return { ok: false, error: "The style: world is empty." };
  /* Every value the brain set is the brain's, whatever the answer claimed. */
  const keys = Object.keys(answer && typeof answer === "object" ? ((answer as Record<string, unknown>).pieceRules as Record<string, unknown>) ?? {} : {})
    .filter((key) => key !== "source" && key !== "hard");
  const source = Object.fromEntries([...keys, "pacing"].map((key) => [key, "brain" as const]));
  return { ok: true, value: { ...style, pieceRules: { ...style.pieceRules, source } } };
}

/** The brain's own words in a style: the finish and the format words are the pitch's, composed by code (`composedProse`). */
function styleProse(style: DesignStyleV1): PlanningProseField[] {
  return [
    { path: "styleName", text: style.styleName ?? "", renderBound: false },
    { path: "world", text: style.world, renderBound: true },
    { path: "lightLaw", text: style.lightLaw, renderBound: true },
    { path: "grade", text: style.grade, renderBound: true },
    ...style.paletteGroups.map((group, index) => ({ path: `paletteGroups[${index}].groupPhrase`, text: group.groupPhrase ?? "", renderBound: true })),
    /* The arc's lights are written into the sections' and shots' pictures later: held as picture words now. */
    ...(style.lightArc
      ? [
        { path: "lightArc.start", text: style.lightArc.start, renderBound: true },
        ...style.lightArc.setPieces.map((row, index) => ({ path: `lightArc.setPieces[${index}].adds`, text: row.adds, renderBound: true })),
        { path: "lightArc.turn", text: style.lightArc.turn, renderBound: true },
      ]
      : []),
  ];
}

/** What code composed from the chosen pitch: render-bound, and not the brain's to change. */
function composedProse(style: DesignStyleV1): PlanningProseField[] {
  return [
    { path: "formatTags", text: style.formatTags, renderBound: true },
    ...style.paletteGroups.map((group, index) => ({ path: `paletteGroups[${index}].finishSentence`, text: group.finishSentence ?? "", renderBound: true })),
  ];
}

/*
 * A FINDING ON THE PITCH'S WORDS IS SAID, NEVER RETAKEN: the style pass cannot
 * change them. Words from the artist's style entry are held as the artist's
 * (`lintArtistWords`: GRAIN reported as theirs); the Director's own were held
 * at its severity when the look was written.
 */
function composedFindings(findings: readonly PlanningFinding[]): PlanningFinding[] {
  return findings.map((finding) => (finding.severity === "block"
    ? finding
    : { ...finding, severity: "report" as const, retake: "never" as const, message: `${finding.message} It comes from the chosen pitch's medium and surface line, composed by code; change the pitch to change it.` }));
}

const CONTRACT_FIELD_PATH: Readonly<Record<string, string>> = {
  "contract.world": "world",
  "contract.light": "lightLaw",
  "contract.filmLook": "grade",
  "contract.tags": "formatTags",
  "contract.styleTags": "treatment",
  "contract.staging": "staging",
};

/** The accepted places of this project, for the contract derivation (none while the style is first written). */
function acceptedPlaces(projectId: string): PlaceV1[] {
  return listPlanningArtifactsOfKind(projectId, DIRECTOR_KINDS.place)
    .filter((artifact) => artifact.status === "accepted")
    .flatMap((artifact) => {
      const place = parsePlaceV1(artifact.content);
      return place.ok ? [place.value] : [];
    });
}

/**
 * THE PITCH'S PLACES AS PROBES, for the style-time derivation. The places are
 * designed after the style, but the chosen pitch already says each one's hour
 * and palette group, which is all S5 and S6 read; checked with no places, a
 * night light law against a dawn place passed here and was first refused at
 * board approval, after every panel was drawn (review 2026-09-24). The accept
 * projection derives again with the places as designed.
 */
export function pitchProbePlaces(pitch: PitchV1): PlaceV1[] {
  return pitch.places.map((place) => ({
    id: place.id,
    name: place.name,
    kind: place.kind,
    paragraph: place.oneLine,
    practicalLights: [],
    furniture: [],
    timeOfDay: place.timeOfDay,
    paletteGroupId: place.paletteGroup,
    surfaces: ["dry"],
    allowedSections: [],
    facets: [],
  }));
}

/*
 * A PHOTOGRAPHIC PITCH IS FINISHED AS A PHOTOGRAPH (2026-09-25). The finish
 * sentences are how every STILL looks; the sketch medium only draws the
 * storyboard. The Director copied its example's gouache finish ("flat opaque
 * pigment with visible brush edges") into a cinematic photoreal cyberpunk
 * piece the owner had just chosen, as "Colour illustration on matte paper
 * stock", and the night before a medium-format-film pitch came out as matte
 * paper illustration. Every still would have been a painting.
 */
const HAND_MADE_FINISH = /\b(?:illustrat\w*|pigment\w*|brush(?:work|strokes?|[- ]edges?|[- ]strokes?)|(?:matte|toned|rough|textured|cold[- ]press(?:ed)?|hot[- ]press(?:ed)?)[- ]paper|paper[- ]stock|gouache|watercolou?r\w*|painterly|painting|paint[- ]strokes?|oil paint\w*|acrylic|inked|ink (?:line|wash)\w*|pencil (?:line|work|drawing)s?|drawn|drawing\w*|sketch\w*|anime|cel[- ]shaded|cartoon\w*|comic\w*|crayon\w*)\b/i;
/* Colour and material names a photograph also uses ("charcoal", "ink black", "graphite grey", "pastel pink", "brushed chrome", "painted concrete", "paper white") are not in this list on purpose. */
const PHOTOGRAPHIC_FINISH = /\b(?:photograph\w*|photo(?:real\w*)?|film still|film grain|35 ?mm|16 ?mm)\b/i;

export function finishMediumFindings(style: Pick<DesignStyleV1, "formatTags" | "paletteGroups">, pitch: Pick<PitchV1, "medium">): PlanningFinding[] {
  const photographic = pitch.medium.family === "photographic";
  const handMade = pitch.medium.family === "drawn" || pitch.medium.family === "painted" || pitch.medium.family === "sculpted";
  if (!photographic && !handMade) return [];
  const fields = [
    { path: "formatTags", text: style.formatTags },
    ...style.paletteGroups.map((group, index) => ({ path: `paletteGroups[${index}].finishSentence`, text: group.finishSentence ?? "" })),
  ];
  return fields.flatMap((field) => {
    const match = (photographic ? HAND_MADE_FINISH : PHOTOGRAPHIC_FINISH).exec(field.text)?.[0];
    if (!match) return [];
    return [{
      code: "FINISH-MEDIUM",
      severity: photographic ? "gate" as const : "report" as const,
      path: field.path,
      match,
      message: photographic
        ? `The pitch is a photograph ("${pitch.medium.phrase}") and this says "${match}". The finish is how every still looks: name the photograph and its light. The sketch medium only draws the storyboard; it never goes in the finish.`
        : `The pitch is ${pitch.medium.family} ("${pitch.medium.phrase}") and this says "${match}", a photograph's word.`,
    }];
  });
}

/*
 * THE LIGHT LAW IS A TONAL RANGE, NOT A SOURCE (2026-09-25). It is composed
 * into every panel as the contract's light, so a law that counts sources or
 * says "every frame" puts that source in every panel: the cyberpunk style's
 * "a single dominant tube source in every frame" became "a single dominant
 * tube light" in five sketch prompts and one camera destination. Asked again
 * once, then kept and said. Where the light comes from is each place's own
 * lights, designed with the place.
 */
const LIGHT_SOURCE_LAW = /every (?:frame|shot|panel)|\bsingle\b|\bdominant\b|\bone\b[^.]{0,30}\bsource/i;

export function lightLawFindings(style: Pick<DesignStyleV1, "lightLaw">): PlanningFinding[] {
  const match = LIGHT_SOURCE_LAW.exec(style.lightLaw)?.[0];
  if (!match) return [];
  return [{
    code: "LIGHT-EVERY-FRAME", severity: "gate", retake: "once", path: "lightLaw", match,
    message: `The light law says "${match}". It is composed into every panel, so a source it names is drawn into every panel, whatever the place. Write the tonal range only (how deep the dark goes, how hard the light falls); where the light comes from belongs to each place's own lights.`,
    measuredRef: "the cyberpunk style's light law became 'a single dominant tube light' in five sketch prompts (2026-09-25)",
  }];
}

function checkStyle(style: DesignStyleV1, pitch: PitchV1): PlanningFinding[] {
  const findings: PlanningFinding[] = [...composedFindings(finishMediumFindings(style, pitch)), ...lightLawFindings(style)];
  /* The contract it becomes, checked by the same derivation the projection runs, against the pitch's own places. */
  const derivation = deriveStoryboardStyleContract({ style, places: pitchProbePlaces(pitch), casting: [] });
  for (const finding of derivation.findings) {
    const path = CONTRACT_FIELD_PATH[finding.segment ?? String(finding.scope.id)] ?? String(finding.scope.id);
    findings.push({
      code: finding.code,
      severity: finding.code.startsWith("S") ? "block" : finding.severity,
      path,
      message: finding.message,
      ...(finding.match ? { match: finding.match } : {}),
      measuredRef: finding.measuredRef,
    });
  }
  for (const [index, group] of style.paletteGroups.entries()) {
    const count = (group.finishSentence ?? "").split(/\s+/).filter(Boolean).length;
    if (count < FINISH_WORDS.min || count > FINISH_WORDS.max) {
      findings.push({
        code: "FINISH-LENGTH", severity: "report", path: `paletteGroups[${index}].finishSentence`,
        message: `The "${group.id}" finish is ${count} words; the target is ${FINISH_WORDS.min}-${FINISH_WORDS.max}.`,
        measuredRef: "design §3.4 S9, composed from the pitch since 2026-09-26",
      });
    }
  }
  /* §4.2: wisp figures with a people grammar are refused; the figures follow the cast. */
  if (style.sketch?.figures === "wisps" && pitch.castForm !== "light-being") {
    findings.push({
      code: "FIGURES", severity: "block", path: "sketch.figures",
      message: `The sketch draws figures as wisps, and the chosen pitch casts ${pitch.castForm}. Figures follow the cast.`,
      measuredRef: "design §4.2 compatibility rules",
    });
  }
  /* The contract's own fields were just checked by the board rules at contract scope; the rest are checked here. */
  const contractPaths = new Set(Object.values(CONTRACT_FIELD_PATH));
  const prose = styleProse(style);
  findings.push(
    ...lintPlanningProse(prose.filter((field) => !contractPaths.has(field.path))),
    ...lintPlanningProse(prose.filter((field) => contractPaths.has(field.path)), { boardWords: false, surfaceWordsAllowed: true }),
    /* The pitch's words, composed: the artist's when the pitch is their style entry, else the Director's from the look. */
    ...(pitch.styleId
      ? lintArtistWords(composedProse(style), { boardWords: false, surfaceWordsAllowed: true })
      : composedFindings(lintPlanningProse(composedProse(style), { boardWords: false, surfaceWordsAllowed: true }))),
  );
  return findings;
}

registerPlannerStage<Material, null, DesignStyleV1>({
  stage: "design-style",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.style,
  passVersion: "design-style@2",
  order: DIRECTOR_STAGE_ORDER["design-style"],
  roomPass: "design-style",
  brain: { thinking: true, maxTokens: 8_000, temperature: 0.7 },
  inputs: (project) => planningInputShas(project, [LOOK_REF, NOTES_REF, PLANNING_SOURCE_REFS.words]),
  gather: async (context) => ({
    pitch: recordedChosenPitch(context),
    notes: recordedNotes(context),
    words: recordedWords(context),
    sketchEngines: directorSketchEnginesOn(currentRuntimePolicy().id),
  }),
  messages: (material, _page, retake) => designStyleMessages(material, retake),
  parse: (answer, material) => parseStyleAnswer(answer, material.pitch, material.sketchEngines),
  check: (style, material) => {
    const spectacle = styleSpectacleFindings(style, {
      pitch: material.pitch,
      notes: material.notes,
      exemplarImagery: [...EXEMPLAR_STYLE.pieceRules.imageryForbidden, ...SPECTACLE_STYLE.pieceRules.imageryForbidden],
      artistTexts: [material.words.treatment, material.words.brief],
    });
    return { value: spectacle.style, findings: [...checkStyle(spectacle.style, material.pitch), ...spectacle.findings] };
  },
  /* The finish and the format words are the pitch's (already held at the look), never this pass's own. */
  leakFields: (style) => styleProse(style).map(({ path, text }) => ({ path, text })),
  validate: (content) => {
    const parsed = parseDesignStyleV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (style) => `${style.styleName ?? "style"} · ${style.paletteGroups.length} palette groups${style.sketch ? ` · sketch ${style.sketch.medium}/${style.sketch.engine}` : ""}`,
  project: async ({ projectId, artifact, confirm }) => {
    const parsed = parseDesignStyleV1(artifact.content);
    if (!parsed.ok) throw new Error(parsed.error);
    const style = parsed.value;
    const project = await getProject(projectId);
    if (!project) throw new Error("The project no longer exists.");
    const derivation = deriveStoryboardStyleContract({
      style,
      places: acceptedPlaces(projectId),
      casting: project.storyboardBoard?.casting ?? [],
    });
    if (derivation.refusals.length) {
      throw new Error(`The derived contract is refused: ${derivation.refusals.map((finding) => `${finding.code} ${finding.message}`).join(" ")}`);
    }
    /* Refused BEFORE a board is created: a refusal after it left a board with no contract (review 2026-09-24). */
    const engineRefusal = style.sketch ? storyboardSketchEngineHardwareRefusal(style.sketch.engine, currentRuntimePolicy().id) : null;
    if (engineRefusal) throw new Error(engineRefusal);
    if (style.sketch?.engine === "reference" && !project.storyboardBoard?.sketchAnchor) {
      throw new Error("The reference engine draws from your own sheet panel, and this board has none. Choose another engine, or upload the anchor panel first.");
    }
    const board = project.storyboardBoard ?? null;
    if (board) {
      const current = storyboardBoardStyleContract(board);
      const next = parseStoryboardStyleContract(derivation.contract);
      const same = JSON.stringify(current) === JSON.stringify(next)
        && (!style.sketch || (
          storyboardBoardSketchMedium(board) === style.sketch.medium
          && storyboardBoardSketchEngine(board) === style.sketch.engine
          && storyboardBoardSketchFidelity(board) === style.sketch.fidelity
          && storyboardBoardSketchFigures(board) === style.sketch.figures));
      /* Written already: accepting again (the retry after a refusal) writes nothing and moves no sketch. */
      if (same) return;
      /*
       * A PERSON'S CONTRACT IS NOT REPLACED SILENTLY. A board that holds panels
       * a person wrote, under a contract of its own, is an artist's board; the
       * style lock replaces its contract and sketch settings (and stales every
       * drawing) only when the artist confirms it, like a section's hand panels (R7).
       */
      const handPanels = board.panels.filter((panel) => !panel.plan).length;
      if (current !== null && handPanels > 0 && !confirm.includes(DIRECTOR_STYLE_CONFIRM)) {
        throw new Error(`This board holds ${handPanels} panel${handPanels === 1 ? "" : "s"} a person wrote, under a style contract of its own. Confirm replacing that contract and its sketch settings; every drawing then goes stale.`);
      }
    }
    if (!board) {
      const created = await createStoryboardBoard(projectId, project.name);
      if (!created) throw new Error("The board could not be created: the project no longer exists.");
    }
    const saved = await updateStoryboardBoardStyleContract(
      projectId,
      derivation.contract,
      style.sketch?.fidelity,
      style.sketch?.medium,
      style.sketch?.engine,
      style.sketch?.figures,
    );
    if (saved.outcome === "busy") {
      throw new Error(`${saved.renderingPanelIds.length} panel${saved.renderingPanelIds.length === 1 ? " is" : "s are"} sketching; the contract moves every panel's sketch, so it was not written. When they finish, press "Write onto the board again".`);
    }
    if (saved.outcome === "missing") throw new Error("The board disappeared before the contract could be written.");
  },
});
