import { musicPlanningApplies } from "./shared";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import {
  PACING_CLASSES,
  SECTION_SET_PIECE_KINDS,
  SECTION_SET_PIECE_SCALES,
  parseDesignPropsV1,
  parseDesignStyleV1,
  parsePlaceV1,
  parsePresenceV1,
  parseSectionPlanV1,
  planningReader as read,
  readPlannedLaneSpelling,
  type PacingClass,
  type PlaceV1,
  type SectionPlanV1,
  type SectionPropStateV1,
  type SectionSetPieceV1,
} from "../director-types";
import { effectiveSongReading } from "@/lib/projects/song-reading";
import type { StoryboardPlannedLane } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { directorLanesOffered } from "../director-motion";
import { directorRunSeed, partitionBars } from "../partition-bars";
import { lintPlanningProse, type PlanningFinding } from "../planning-findings";
import { setPieceTemplateFindings, topEnergySections } from "../spectacle-checks";
import { projectSectionPlan } from "../shots-projection-server";
import { sectionPlanMessages, type SectionPlanPromptMaterial } from "../prompts/section-plan";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningInputShas } from "../sources-server";
import { registerPlannerStage, requireInputContent, type PlannerParse } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  DIRECTOR_STAGE_ORDER,
  LOOK_REF,
  NOTES_REF,
  PRESENCE_REF,
  PROPS_REF,
  STYLE_REF,
  acceptedChosenPitch,
  placeRef,
  recordedCast,
  recordedChosenPitch,
  recordedNotes,
  recordedSong,
} from "./shared";

/**
 * S18, THE SECTION PLAN (design §3.4, §5.7, §7.1): each measured section of
 * the song, what it is for, where it happens, and how it is cut.
 *
 * THE BRAIN SAYS WHAT, CODE SAYS HOW LONG. The brain assigns each section its
 * places and facets, its energy role, its lane and how many cuts it wants;
 * code takes the bars from the reading and cuts them (`partitionBars`), so
 * T1-T6 hold by construction: every section has slots (T1), each section's
 * slots add up to it exactly (T4) and the sections to the song (T3), no hold
 * is outside 1-16.04 s (T5), and the sections are the reading's own,
 * contiguous and in order (T6). What code had to change -- a slot count that
 * could not fit, lengths that did not add up -- is said in a finding, never
 * silently.
 *
 * EVERY SECTION GETS AN EVENT (the set-piece design, 2026-09-26). The brain
 * gives each section a SET PIECE -- a headline one at the song's peaks, a
 * small one (a precursor) where it is quiet -- in one of the section's places,
 * and code reserves its two slots before any other cut (`partitionBars`: the
 * bridge's hold nearest 8 s, then its landing). A section too short to hold
 * them drops its set piece and says so (SETPIECE-SHORT). The peaks without a
 * headline set piece are asked again once (SETPIECE-PEAK, replacing
 * PEAK-PLAIN); the rest is said: a long section with none, one kind of event
 * everywhere, the same place and scale twice running, a place that holds
 * more than a third of the song (PLACE-SHARE, a gate above 40%, replacing
 * V5), the Worlds' template (rings, a figure from behind) in most of them.
 *
 * The lane is the section's TREATMENT: a cut, or slow motion where this
 * machine offers it (`directorLanesOffered`). A section's BRIDGE is withdrawn:
 * §8bw measured a bridge between two separately drawn pictures as a cut or a
 * dissolve, and a section's bridge is now its set piece; one asked for is
 * planned as cuts and said. What each shot renders on is its own lane, which
 * the shot writer and the build settle through `directorLaneRefusal`.
 */

interface Material extends SectionPlanPromptMaterial {
  readonly runSeed: number;
  readonly names: readonly string[];
  /** Each section's pickup: how far its first downbeat is from its start, in bars (0 when it starts on one). */
  readonly leadBars: readonly number[];
  /**
   * THE SONG FILE'S LENGTH, which the board gate holds the holds to (T3,
   * `project.song.durationSeconds`). The reading measures a few hundredths of a
   * second differently (197.04 s against 197.01 s on the proving song), and a
   * plan cut to the reading was refused at approval with a T3 nothing in the
   * Director could fix (review 2026-09-24). The last section ends here.
   */
  readonly songSeconds: number;
}

/** A section's pickup in bars, from the reading's bar lines; under half a frame either side is none. */
export function sectionLeadBars(start: number, barLines: readonly number[], barSeconds: number): number {
  const first = barLines.find((time) => time >= start - HALF_FRAME_SECONDS);
  if (first === undefined || !(barSeconds > 0)) return 0;
  const lead = first - start;
  if (lead < HALF_FRAME_SECONDS || barSeconds - lead < HALF_FRAME_SECONDS) return 0;
  return lead / barSeconds;
}

interface SectionAnswer {
  readonly sectionIndex: number;
  readonly placeIds: readonly string[];
  readonly facetIds: readonly string[];
  readonly energyRole: PacingClass;
  readonly lane: StoryboardPlannedLane;
  /** The brain's word for the lane when it named none of them: the section is planned as cuts and it is said. */
  readonly laneUnread: string | null;
  readonly slotCount: number | null;
  readonly slotBars: readonly number[] | null;
  readonly intent: string;
  readonly propStates: readonly SectionPropStateV1[];
  /** The set piece the brain asked for, before code reserves its slots. */
  readonly setPiece: Omit<SectionSetPieceV1, "slot"> | null;
}

/* Half a frame at 24 fps: what T3 and T4 allow. */
const HALF_FRAME_SECONDS = 1 / 48;

function readAnswer(answer: unknown, material: Material): { rows: SectionAnswer[]; storyObject: string | null } {
  const raw = read.object(answer, "plan");
  const propIds = new Set(material.props.map((prop) => prop.id));
  const storyObject = raw.storyObject === undefined || raw.storyObject === null ? null : read.text(raw.storyObject, "plan.storyObject", { max: 64 }).trim();
  if (storyObject !== null && !propIds.has(storyObject)) {
    read.fail("plan.storyObject", `names "${storyObject}", not one of this piece's props (${[...propIds].join(", ") || "it has none"})`);
  }
  const placeIds = new Set(material.places.map((place) => place.id));
  const rows = read.list(raw.sections, "plan.sections", (entry, at) => {
    const row = read.object(entry, at);
    const sectionIndex = read.number(row.sectionIndex, `${at}.sectionIndex`, { integer: true, min: 0 });
    const places = read.list(row.placeIds, `${at}.placeIds`, (id, idAt) => {
      const text = read.text(id, idAt, { max: 64 }).trim();
      if (!placeIds.has(text)) read.fail(idAt, `names "${text}", not one of this piece's places (${[...placeIds].join(", ")})`);
      return text;
    }, { nonEmpty: true, max: 3 });
    const facets = read.list(row.facetIds ?? [], `${at}.facetIds`, (id, idAt) => {
      const text = read.text(id, idAt, { max: 130 }).trim();
      const place = material.places.find((candidate) => places.includes(candidate.id) && text.startsWith(`${candidate.id}.`));
      if (!place || !place.facets.some((facet) => `${place.id}.${facet.id}` === text)) {
        read.fail(idAt, `names "${text}", not a facet of this section's places`);
      }
      return text;
    }, { max: 8 });
    const slotBars = row.slotBars === undefined || row.slotBars === null
      ? null
      : read.list(row.slotBars, `${at}.slotBars`, (n, nAt) => read.number(n, nAt, { positive: true, max: 64 }), { max: 64 });
    return {
      sectionIndex,
      placeIds: places,
      facetIds: facets,
      energyRole: read.oneOf(row.energyRole, `${at}.energyRole`, PACING_CLASSES),
      /* "slow motion" is slow motion and "cuts" is cuts; any other word is planned as cuts and said (`buildPlan`), never a refusal of the whole plan. */
      lane: readPlannedLaneSpelling(row.lane).lane,
      laneUnread: readPlannedLaneSpelling(row.lane).known ? null : String(row.lane),
      slotCount: row.slotCount === undefined || row.slotCount === null
        ? null
        : read.number(row.slotCount, `${at}.slotCount`, { integer: true, min: 1, max: 64 }),
      slotBars,
      intent: read.text(row.intent, `${at}.intent`, { max: 400 }).trim(),
      setPiece: readSetPiece(row.setPiece, `${at}.setPiece`, places, material),
      propStates: read.list(row.propStates ?? [], `${at}.propStates`, (entry, stateAt) => {
        const state = read.object(entry, stateAt);
        const propId = read.text(state.propId, `${stateAt}.propId`, { max: 64 }).trim();
        const prop = material.props.find((candidate) => candidate.id === propId);
        if (!prop) read.fail(`${stateAt}.propId`, `names "${propId}", not one of this piece's props`);
        if (prop!.allowedPlaceIds.length > 0 && !prop!.allowedPlaceIds.some((placeId) => places.includes(placeId))) {
          read.fail(`${stateAt}.propId`, `names "${propId}", which is not allowed in this section's places (${places.join(", ")})`);
        }
        return { propId, state: read.text(state.state, `${stateAt}.state`, { max: 200 }).trim().replace(/[.\s]+$/, "") };
      }, { max: 8 }),
    };
  }, { nonEmpty: true, max: 256 });
  const expected = material.song.sections.map((section) => section.index);
  const got = rows.map((row) => row.sectionIndex);
  if (got.length !== expected.length || got.some((index, at) => index !== expected[at])) {
    read.fail("plan.sections", `must be one entry for each section ${expected.join(", ")}, in order (got ${got.join(", ") || "none"})`);
  }
  return { rows, storyObject };
}

/**
 * A section's set piece as the brain wrote it: in one of the section's places
 * (refused otherwise, like a place the piece does not have), in one of that
 * place's facets or its main view, one of the recipe's kinds, headline or
 * small. The slot is code's.
 */
function readSetPiece(
  value: unknown,
  at: string,
  places: readonly string[],
  material: Pick<Material, "places">,
): Omit<SectionSetPieceV1, "slot"> | null {
  if (value === undefined || value === null) return null;
  const row = read.object(value, at);
  const placeId = read.text(row.placeId, `${at}.placeId`, { max: 64 }).trim();
  if (!places.includes(placeId)) read.fail(`${at}.placeId`, `is "${placeId}", not one of this section's places (${places.join(", ")})`);
  const place = material.places.find((candidate) => candidate.id === placeId);
  const facetRaw = row.facetId === undefined || row.facetId === null ? null : read.text(row.facetId, `${at}.facetId`, { max: 130 }).trim();
  const facetId = facetRaw === null ? null : facetRaw.startsWith(`${placeId}.`) ? facetRaw.slice(placeId.length + 1) : facetRaw;
  if (facetId !== null && !place?.facets.some((facet) => facet.id === facetId)) {
    read.fail(`${at}.facetId`, `is "${facetRaw}", not a facet of ${placeId} (${place?.facets.map((facet) => facet.id).join(", ") || "it has none"})`);
  }
  return {
    name: read.text(row.name, `${at}.name`, { max: 80 }).trim(),
    kind: read.oneOf(row.kind, `${at}.kind`, SECTION_SET_PIECE_KINDS),
    placeId,
    facetId,
    scale: read.oneOf(row.scale, `${at}.scale`, SECTION_SET_PIECE_SCALES),
    idea: read.text(row.idea, `${at}.idea`, { max: 400 }).trim(),
  };
}

/**
 * A section's treatment as it can be kept here: one this machine does not
 * offer, or a bridge in a section cut into one slot, is planned as cuts, with
 * the reason.
 */
function settledTreatment(
  lane: StoryboardPlannedLane,
  slots: number,
  offered: readonly StoryboardPlannedLane[],
): { readonly lane: StoryboardPlannedLane; readonly code: string; readonly reason: string | null } {
  if (lane === "i2v") return { lane, code: "", reason: null };
  if (!offered.includes(lane)) {
    return {
      lane: "i2v",
      code: "LANE-HOST",
      reason: lane === "cinemagraph"
        ? "a cinemagraph is not offered to a planned section until H17 is measured."
        : `this machine does not render it (it offers ${offered.join(", ")}).`,
    };
  }
  if (lane === "bridge") {
    return {
      lane: "i2v",
      code: "LANE-SETTLED",
      reason: slots < 2
        ? "the section is cut into one slot, and a bridge lands on the next shot of its section."
        : "a section's bridge is its set piece now: a bridge between two separately drawn pictures cut or dissolved (§8bw), and one onto an edit of its opening transforms.",
    };
  }
  return { lane, code: "", reason: null };
}

/** The brain's intent, cut into bars by code: the stored plan, or a refusal naming the section that cannot be cut. */
function buildPlan(answer: unknown, material: Material): PlannerParse<SectionPlanV1> {
  const readRows = read.guarded("The section plan", () => readAnswer(answer, material));
  if (!readRows.ok) return readRows;
  const rows: SectionAnswer[] = readRows.value.rows;
  const findings: PlanningFinding[] = [];
  const barSeconds = material.song.barSeconds;
  const sections = [];
  const last = material.song.sections.length - 1;
  if (Math.abs(material.songSeconds - material.song.durationSeconds) > HALF_FRAME_SECONDS) {
    findings.push({
      code: "SONG-LENGTH", severity: "report", path: `sections[${last}]`,
      message: `The song file lasts ${material.songSeconds.toFixed(3)} s and its reading ${material.song.durationSeconds.toFixed(3)} s. The board is timed to the file, so the last section ends at ${material.songSeconds.toFixed(3)} s.`,
      measuredRef: "T3 (board-lint holds the total to the song file)",
    });
  }
  for (const [index, section] of material.song.sections.entries()) {
    const row = rows[index];
    /* The section's bars are its measured seconds over the bar, unrounded, so the holds give the seconds back (T4); the last ends with the file (T3). */
    const end = index === last ? material.songSeconds : section.end;
    const bars = (end - section.start) / barSeconds;
    const cut = partitionBars({
      bars,
      barSeconds,
      energyRole: row.energyRole,
      pacing: material.style.pacing ?? null,
      slotCount: row.slotCount,
      slotBars: row.slotBars,
      runSeed: material.runSeed,
      key: `section|${index}`,
      leadBars: material.leadBars[index] ?? 0,
      setPiece: row.setPiece ? {} : null,
    });
    /* A section no take can hold is the reading's to fix, not the brain's: fail the pass with the reading's remedy. */
    if (!cut.ok) throw new Error(`Section ${index}: ${cut.error}`);
    for (const note of cut.notes) {
      findings.push({ code: "PACE", severity: "report", path: `sections[${index}].slots`, message: `Section ${index}: ${note}` });
    }
    if (row.laneUnread !== null) {
      findings.push({
        code: "LANE-UNREAD", severity: "report", path: `sections[${index}].lane`, match: row.laneUnread,
        message: `Section ${index} asks for the treatment "${row.laneUnread}", which is none of the treatments; it is planned as cuts.`,
      });
    }
    if (row.setPiece && cut.setPieceDropped) {
      findings.push({
        code: "SETPIECE-SHORT", severity: "report", path: `sections[${index}].setPiece`, match: row.setPiece.name,
        message: `Section ${index}'s set piece "${row.setPiece.name}" was dropped: ${cut.setPieceDropped}`,
        measuredRef: "the set-piece design 2026-09-26 (a bridge of at least 4.1 s and its landing)",
      });
    }
    const setPiece: SectionSetPieceV1 | null = row.setPiece && typeof cut.setPieceSlot === "number" ? { ...row.setPiece, slot: cut.setPieceSlot } : null;
    /* The set piece's facet is one the section may use. */
    const facetIds = setPiece?.facetId && !row.facetIds.includes(`${setPiece.placeId}.${setPiece.facetId}`)
      ? [...row.facetIds, `${setPiece.placeId}.${setPiece.facetId}`]
      : row.facetIds;
    const lane = settledTreatment(row.lane, cut.slots.length, material.lanesOffered);
    if (lane.reason) {
      findings.push({
        code: lane.code, severity: "report", path: `sections[${index}].lane`, match: row.lane,
        message: `Section ${index} asks for the ${row.lane} treatment and is planned as cuts: ${lane.reason}`,
        measuredRef: "design §7.7; H17",
      });
    }
    sections.push({
      sectionIndex: index,
      sceneNumber: index + 1,
      name: section.label ?? section.suggestedLabel ?? `Section ${index + 1}`,
      startSeconds: section.start,
      bars,
      barSeconds,
      slots: cut.slots,
      placeIds: row.placeIds,
      facetIds,
      energyRole: row.energyRole,
      lane: lane.lane,
      layers: section.layers,
      intent: row.intent,
      propStates: row.propStates,
      setPiece,
    });
  }
  const parsed = parseSectionPlanV1({ version: 1, runSeed: material.runSeed, storyObject: readRows.value.storyObject, sections });
  return parsed.ok ? { ok: true, value: parsed.value, findings } : parsed;
}

function checkPlan(plan: SectionPlanV1, material: Material): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  /* T3, defensively: the slots were cut from the sections, so this holds unless the reading itself has a gap. */
  const held = plan.sections.reduce((sum, section) => sum + section.slots.reduce((total, slot) => total + slot.bars * section.barSeconds, 0), 0);
  if (Math.abs(held - material.songSeconds) > HALF_FRAME_SECONDS) {
    findings.push({
      code: "T3", severity: "block", path: "sections",
      message: `The plan's holds add up to ${held.toFixed(3)} s and the song file lasts ${material.songSeconds.toFixed(3)} s.`,
    });
  }
  const used = new Map<string, number>();
  for (const section of plan.sections) for (const id of section.placeIds ?? []) used.set(id, (used.get(id) ?? 0) + 1);
  for (const place of material.places) {
    if (!used.has(place.id)) {
      findings.push({ code: "PLACE-UNUSED", severity: "report", path: "sections", message: `No section is set in ${place.name}.` });
    }
  }
  findings.push(...placeShareFindings(plan, material));
  findings.push(...lintPlanningProse(
    [
      ...plan.sections.map((section, index) => ({ path: `sections[${index}].intent`, text: section.intent ?? "", renderBound: false })),
      /* A set piece's idea and name are read by the shot writer and the card, never drawn. */
      ...plan.sections.flatMap((section, index) => (section.setPiece
        ? [
          { path: `sections[${index}].setPiece.name`, text: section.setPiece.name, renderBound: false },
          { path: `sections[${index}].setPiece.idea`, text: section.setPiece.idea, renderBound: false },
        ]
        : [])),
      /* A state is composed into every panel of its section: render-bound. */
      ...plan.sections.flatMap((section, index) => (section.propStates ?? []).map((row, stateIndex) => ({
        path: `sections[${index}].propStates[${stateIndex}].state`, text: row.state, renderBound: true,
      }))),
    ],
    { names: material.names },
  ));
  findings.push(...storyArcFindings(plan, material));
  findings.push(...treatmentFindings(plan, material));
  findings.push(...setPieceFindings(plan, material));
  return findings;
}

/* The place shares a film may give one place (the set-piece design; UNMEASURED thresholds). */
export const PLACE_SHARE = Object.freeze({ gate: 0.4, report: 1 / 3 });

/**
 * ONE PLACE IS NOT THE FILM (PLACE-SHARE, replacing the section-level V5):
 * each place's share of the song's seconds, a section's seconds split evenly
 * between its places. Love Has a Shape put 30 of its 43 shots in one room and
 * the owner called it meh; the Worlds were many places. Asked again once above
 * 40%, said above a third.
 */
export function placeShareFindings(plan: SectionPlanV1, material: Pick<Material, "places">): PlanningFinding[] {
  const seconds = (section: SectionPlanV1["sections"][number]) => section.slots.reduce((sum, slot) => sum + slot.bars * section.barSeconds, 0);
  const total = plan.sections.reduce((sum, section) => sum + seconds(section), 0);
  if (!(total > 0) || material.places.length < 2) return [];
  const share = new Map<string, number>();
  for (const section of plan.sections) {
    const ids = section.placeIds ?? [];
    for (const id of ids) share.set(id, (share.get(id) ?? 0) + seconds(section) / ids.length / total);
  }
  const findings: PlanningFinding[] = [];
  for (const [id, value] of share) {
    if (value <= PLACE_SHARE.report) continue;
    const name = material.places.find((place) => place.id === id)?.name ?? id;
    const gate = value > PLACE_SHARE.gate;
    findings.push({
      code: "PLACE-SHARE", severity: gate ? "gate" : "report", ...(gate ? { retake: "once" as const } : {}), path: "sections", match: `${Math.round(value * 100)}%`,
      message: `${name} holds ${Math.round(value * 100)}% of the song. A film that lives in one place is the same shot all night: move sections, and their set pieces, into the piece's other places.`,
      measuredRef: "the set-piece design 2026-09-26: Love Has a Shape, 30 of 43 shots in one room (unmeasured thresholds: 40% gate, a third report)",
    });
  }
  return findings;
}

/** The section a harmonic turn names ("section 3, the last chorus"), best effort; null when it names none. */
function turnSection(where: string): number | null {
  const match = /\bsection\s+(\d+)\b/i.exec(where);
  return match ? Number(match[1]) : null;
}

/**
 * EVERY PEAK HAS ITS EVENT (SETPIECE-PEAK, replacing PEAK-PLAIN): each section
 * at the song's two highest energy ranks carries a HEADLINE set piece, asked
 * again once. Said, never retaken: a harmonic turn with no set piece, a
 * section long enough for one with none, one kind in more than a third of
 * four or more, the same place and scale twice running, and the Worlds'
 * template in most of them.
 */
export function setPieceFindings(plan: SectionPlanV1, material: Pick<Material, "song" | "notes" | "places"> & Partial<Pick<Material, "leadBars">>): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  const peaks = new Set(topEnergySections(material.song));
  /* Only a section that can hold a set piece (a bridge of 4.1 s or more and its landing) is asked for one. */
  const holds = (section: SectionPlanV1["sections"][number]) => {
    const cut = partitionBars({
      bars: section.bars, barSeconds: section.barSeconds, energyRole: section.energyRole ?? "full", pacing: null, slotCount: null, slotBars: null,
      runSeed: 0, key: "probe", leadBars: material.leadBars?.[section.sectionIndex] ?? 0, setPiece: {},
    });
    return cut.ok && !cut.setPieceDropped;
  };
  const missingPeaks = plan.sections.filter((section) => peaks.has(section.sectionIndex) && section.setPiece?.scale !== "headline" && holds(section));
  for (const section of missingPeaks) {
    findings.push({
      code: "SETPIECE-PEAK", severity: "gate", retake: "once", path: `sections[${section.sectionIndex}].setPiece`,
      message: section.setPiece
        ? `Section ${section.sectionIndex} is one of the song's peaks and its set piece "${section.setPiece.name}" is small. A peak gets a HEADLINE set piece: the film's biggest event, happening to a thing in one of its places.`
        : `Section ${section.sectionIndex} is one of the song's peaks and has no set piece. Give it a HEADLINE set piece: one event that happens to a thing in one of its places, the film's biggest.`,
      measuredRef: "the Worlds Lab night 1 (24/24 continuous events) and E3 (2026-09-26): the event, not the rendering, was the gap",
    });
  }
  for (const turn of material.notes.harmonicTurns) {
    const index = turnSection(turn.where);
    const section = index === null ? undefined : plan.sections.find((entry) => entry.sectionIndex === index);
    if (section && !section.setPiece) {
      findings.push({
        code: "SETPIECE-TURN", severity: "report", path: `sections[${section.sectionIndex}].setPiece`, match: turn.where,
        message: `The song turns in section ${section.sectionIndex} (${turn.turn}) and the section has no set piece; the turn is a visible change.`,
      });
    }
  }
  for (const section of plan.sections) {
    if (section.setPiece || peaks.has(section.sectionIndex)) continue;
    const seconds = section.slots.reduce((sum, slot) => sum + slot.bars * section.barSeconds, 0);
    if (holds(section)) {
      findings.push({
        code: "SETPIECE-MISSING", severity: "report", path: `sections[${section.sectionIndex}].setPiece`,
        message: `Section ${section.sectionIndex} lasts ${seconds.toFixed(1)} s and has no event. A quiet section still gets a small set piece, a precursor of what comes (a faint glow gathering inside something).`,
      });
    }
  }
  const pieces = plan.sections.flatMap((section) => (section.setPiece ? [{ section: section.sectionIndex, piece: section.setPiece }] : []));
  if (pieces.length >= 4) {
    const kinds = new Map<string, number>();
    for (const { piece } of pieces) kinds.set(piece.kind, (kinds.get(piece.kind) ?? 0) + 1);
    for (const [kind, count] of kinds) {
      if (count * 3 > pieces.length) {
        findings.push({
          code: "SETPIECE-KIND", severity: "report", path: "sections", match: kind,
          message: `${count} of ${pieces.length} set pieces are a ${kind}. Vary the kind of event across the film.`,
        });
      }
    }
  }
  for (let index = 1; index < pieces.length; index += 1) {
    const before = pieces[index - 1].piece;
    const here = pieces[index].piece;
    if (before.placeId === here.placeId && before.scale === here.scale) {
      findings.push({
        code: "SETPIECE-REPEAT", severity: "report", path: `sections[${pieces[index].section}].setPiece`, match: here.placeId,
        message: `Sections ${pieces[index - 1].section} and ${pieces[index].section} both put a ${here.scale} set piece in ${material.places.find((place) => place.id === here.placeId)?.name ?? here.placeId}. Move one, or change its scale.`,
      });
    }
  }
  findings.push(...setPieceTemplateFindings(pieces.map(({ section, piece }) => ({ path: `sections[${section}].setPiece.idea`, text: piece.idea }))));
  return findings;
}

/*
 * SLOW MOTION IN MOST SECTIONS LOSES THE BEAT (2026-09-25): said, never
 * refused. The peak's own event is its set piece now (SETPIECE-PEAK,
 * `setPieceFindings`), which replaced PEAK-PLAIN, and a section's bridge
 * treatment is withdrawn (§8bw), so only slow motion is counted here.
 */
export function treatmentFindings(
  plan: SectionPlanV1,
  _material: Pick<Material, "song" | "lanesOffered">,
): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  if (plan.sections.length >= 3) {
    const counts = new Map<string, number>();
    for (const section of plan.sections) {
      const lane = section.lane ?? "i2v";
      if (lane === "slow-motion") counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    for (const [lane, count] of counts) {
      if (count / plan.sections.length > 0.6) {
        findings.push({
          code: "TREATMENT-SPREAD", severity: "report", path: "sections",
          message: `${count} of ${plan.sections.length} sections are ${lane}. A treatment in most sections loses the beat at the cuts; keep it for the sections that lift.`,
        });
      }
    }
  }
  return findings;
}

/*
 * THE STORY OBJECT CHANGES (2026-09-25). The owner, on Love Has a Shape's
 * stills: "there is not one scene where the clay is formed into something ...
 * nothing telling a story". Its section plan wrote the arc in its intents, and
 * nothing carried it into a picture. A plan whose story object never changes,
 * or that has none while it has props to make one, is asked again.
 */
/*
 * A STATE NAMES ITS SHAPE (2026-09-25). "the finished vessel cooling on the
 * shelf" was drawn as a steel tub and as wide bowls in the finale of Love Has
 * a Shape: a generic word is anything that holds things. A story object's state
 * that uses one without saying what shape it has is asked again.
 */
const GENERIC_FORM = /\b(?:vessel|piece|form|object|work|thing|creation|item)s?\b/i;
const SHAPE_WORD = /\b(?:vases?|bowls?|jars?|cups?|jugs?|pots?|bottles?|cylinders?|cones?|mounds?|lumps?|plates?|urns?|towers?|rings?|knots?|spheres?|columns?|domes?|boxes|box|discs?|disks?|pitchers?|mugs?|slabs?|coils?|sculptures?|figures?|heaps?|piles?|blocks?|drums?|necks?)\b/i;

export function storyArcFindings(plan: SectionPlanV1, material: Pick<Material, "props">): PlanningFinding[] {
  const bare = (text: string) => text.toLowerCase().replace(/[.\s]+$/, "").replace(/^(?:a|an|the)\s+/, "").trim();
  const object = plan.storyObject ?? null;
  if (!object) {
    return material.props.length > 0
      ? [{
        code: "STORY-OBJECT", severity: "gate", path: "storyObject",
        message: "The plan names no story object. Choose the one prop whose form changes across the film and write its state in each section it appears in; a film whose central thing never changes tells no story.",
      }]
      : [];
  }
  const states = plan.sections.flatMap((section) => (section.propStates ?? [])
    .filter((row) => row.propId === object)
    .map((row) => ({ sectionIndex: section.sectionIndex, state: row.state })));
  const findings: PlanningFinding[] = [];
  const wanted = Math.min(3, plan.sections.length);
  if (states.length < wanted) {
    findings.push({
      code: "ARC-SHORT", severity: "gate", path: "sections",
      message: `The story object "${object}" has a state in ${states.length} section${states.length === 1 ? "" : "s"}; write how it looks in at least ${wanted}, so the film can show it change.`,
    });
  }
  if (states.length >= 2 && bare(states[0].state) === bare(states[states.length - 1].state)) {
    findings.push({
      code: "ARC-FLAT", severity: "gate", path: `sections[${states[states.length - 1].sectionIndex}].propStates`,
      message: `The story object "${object}" ends as it began ("${states[0].state}"). Its last state is the finished thing.`,
    });
  }
  for (const row of states) {
    if (GENERIC_FORM.test(row.state) && !SHAPE_WORD.test(row.state)) {
      findings.push({
        code: "STATE-SHAPE", severity: "gate", path: `sections[${row.sectionIndex}].propStates`, match: GENERIC_FORM.exec(row.state)?.[0],
        message: `Section ${row.sectionIndex}'s story object is "${row.state}", which names no shape. Say what it has become (a tall vase with a narrow neck, a wide bowl, a jar): a generic word is drawn as anything that holds things.`,
      });
    }
  }
  for (let index = 1; index < states.length; index += 1) {
    if (bare(states[index].state) === bare(states[index - 1].state)) {
      findings.push({
        code: "ARC-STALL", severity: "report", path: `sections[${states[index].sectionIndex}].propStates`,
        message: `Sections ${states[index - 1].sectionIndex} and ${states[index].sectionIndex} show the story object the same way ("${states[index].state}").`,
      });
    }
  }
  return findings;
}

registerPlannerStage<Material, null, SectionPlanV1>({
  stage: "section-plan",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.sections,
  passVersion: "section-plan@3",
  order: DIRECTOR_STAGE_ORDER["section-plan"],
  roomPass: "section-plan",
  /* Measured on the Spark's 35B 2026-09-26 (set-piece test 5e658fe5): with set pieces and prop states
     the plan's prompt runs ~7,200 tokens and a finished answer generated 11,174; 8,000 and then 12,000
     cut the first two. 16,000 fits a first answer; a cut answer grows it to at most 32,000. */
  brain: { thinking: true, maxTokens: 16_000, temperature: 0.6 },
  inputs: (project) => {
    const places = acceptedChosenPitch(project)?.places.map((place) => placeRef(place.id)) ?? [];
    return planningInputShas(project, [PLANNING_SOURCE_REFS.song, PLANNING_SOURCE_REFS.cast, NOTES_REF, LOOK_REF, STYLE_REF, PRESENCE_REF, PROPS_REF, ...places]);
  },
  gather: async (context) => {
    const pitch = recordedChosenPitch(context);
    const style = parseDesignStyleV1(requireInputContent(context, STYLE_REF));
    if (!style.ok) throw new Error(style.error);
    const presence = parsePresenceV1(requireInputContent(context, PRESENCE_REF));
    if (!presence.ok) throw new Error(presence.error);
    const props = parseDesignPropsV1(requireInputContent(context, PROPS_REF));
    if (!props.ok) throw new Error(props.error);
    const places: PlaceV1[] = pitch.places.map((entry) => {
      const place = parsePlaceV1(requireInputContent(context, placeRef(entry.id)));
      if (!place.ok) throw new Error(place.error);
      return place.value;
    });
    const song = recordedSong(context);
    /* The bar lines and the file's length come from the record the recorded song digest was just proved against. */
    const effective = effectiveSongReading(context.project.song ?? null);
    const fileSeconds = context.project.song?.durationSeconds;
    const lastStart = song.sections[song.sections.length - 1]?.start ?? 0;
    return {
      song,
      leadBars: song.sections.map((section) => sectionLeadBars(section.start, effective?.bars ?? [], song.barSeconds)),
      songSeconds: typeof fileSeconds === "number" && Number.isFinite(fileSeconds) && fileSeconds > lastStart ? fileSeconds : song.durationSeconds,
      notes: recordedNotes(context),
      pitch,
      style: style.value,
      presence: presence.value,
      places,
      props: props.value.props,
      runSeed: directorRunSeed(context.projectId),
      names: (await recordedCast(context)).characters.map((character) => character.name),
      lanesOffered: directorLanesOffered(currentRuntimePolicy().id),
    };
  },
  messages: (material, _page, retake) => sectionPlanMessages(material, retake),
  parse: (answer, material) => buildPlan(answer, material),
  check: (plan, material) => ({ value: plan, findings: checkPlan(plan, material) }),
  leakFields: (plan) => [
    ...plan.sections.map((section, index) => ({ path: `sections[${index}].intent`, text: section.intent ?? "" })),
    ...plan.sections.flatMap((section, index) => (section.setPiece ? [{ path: `sections[${index}].setPiece.idea`, text: section.setPiece.idea }] : [])),
    ...plan.sections.flatMap((section, index) => (section.propStates ?? []).map((row, stateIndex) => ({ path: `sections[${index}].propStates[${stateIndex}].state`, text: row.state }))),
  ],
  validate: (content: JsonValue) => {
    const parsed = parseSectionPlanV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (plan) => `${plan.sections.length} sections · ${plan.sections.reduce((sum, section) => sum + section.slots.length, 0)} slots · ${plan.sections.filter((section) => section.setPiece).length} set pieces`,
  /* Scenes the plan no longer has leave the board (see `projectSectionPlan`). */
  project: (context) => projectSectionPlan(context),
});
