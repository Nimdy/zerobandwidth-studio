import { musicPlanningApplies } from "./shared";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { listPlanningArtifactsOfKind } from "../artifact-store";
import type { ShotSpecV1 } from "../director-types";
import { planningReader as read } from "../director-types";
import type { PlanningFinding } from "../planning-findings";
import { reviseMessages } from "../prompts/shots";
import { parsePlanShotsV1, type PlanShotsRevisionV1, type PlanShotsV1 } from "../shots-types";
import { projectSectionShots, reconcileSectionShotsEdit } from "../shots-projection-server";
import { registerPlannerStage, requireInputContent, type PlannerParse } from "../stage-kit";
import {
  checkShots,
  composeSection,
  gatherShotsMaterial,
  readSpec,
  setPieceShotFindings,
  settleLanes,
  shotsInputRefs,
  withSetPieceLanding,
  type ShotsMaterial,
} from "./shots-shared";
import { DIRECTOR_KINDS, DIRECTOR_STAGE_ORDER, shotsRef } from "./shared";

/**
 * S21, THE TEXT REVISION (design §3.4, §9.5): the stage `revise-panel`, keyed
 * by the section's index, writing a new version of `plan.shots:<sectionIndex>`.
 *
 * It reads the section's ACCEPTED shots, composes and checks them, and for
 * each slot the checks refuse (a block or a gate) asks the brain to rewrite
 * that ONE spec against that ONE finding, seeing the place's furniture and
 * lights and never its paragraph. A rewrite is KEPT only when its finding is
 * gone from its slot and nothing new fires anywhere in the section; otherwise
 * the slot keeps its accepted spec and the revision says why. Each slot is its
 * own page, so a rewrite is judged alone.
 *
 * The revision records the version it revised (`plan.shots:<s>`) as an input,
 * so it goes stale when a different version is accepted while it waits, and
 * is not stale against itself once it is the accepted one (`staleness.ts`).
 * Accepting it puts the section on the board exactly as the shots stage does.
 *
 * A SET PIECE IS REVISED THROUGH ITS OPENING (review of ae0fb4d7). Its
 * landing is written by code from the opening's event, so a finding on the
 * landing asks the OPENING to be rewritten (as `retakeSlotsOf` does for the
 * shot writer), and every rewrite of the opening re-derives its landing
 * (`withSetPieceLanding`). A landing rewritten as a spec of its own lost its
 * `landing` and was drawn separately, the measured dissolve (§8bw). The set
 * piece's own checks (`setPieceShotFindings`) judge a rewrite with the rest.
 */

interface Target {
  readonly slot: number;
  readonly finding: PlanningFinding;
}

interface Material extends ShotsMaterial {
  readonly base: PlanShotsV1;
  /** What the checks said about the accepted shots: a kept rewrite adds nothing to this. */
  readonly baseline: readonly PlanningFinding[];
  readonly targets: readonly Target[];
}

/* At most this many rewrites in one pass: about one design §9.5 round (≤30 calls) for a long section. */
const MAX_TARGETS = 12;
const PENDING_ARTIFACT_ID = "plan.shots:revision";

const asks = (finding: PlanningFinding) => (finding.severity === "block" || finding.severity === "gate") && finding.retake !== "never";
const slotOf = (finding: PlanningFinding) => {
  const match = /^shots\[(\d+)\]/.exec(finding.path);
  return match ? Number(match[1]) : null;
};
const identity = (finding: PlanningFinding) => `${finding.code}|${slotOf(finding) ?? "section"}|${finding.match ?? ""}`;

function withSlot(shots: readonly ShotSpecV1[], slot: number, spec: ShotSpecV1): ShotSpecV1[] {
  return shots.map((current, index) => (index === slot ? spec : current));
}

/* This section's set piece opening, or null. */
const openingSlotOf = (material: Pick<ShotsMaterial, "section">) => material.section.setPiece?.slot ?? null;

/** A slot rewritten, and the section's set piece settled again: a rewritten opening's landing re-derived from its event. */
function withRewrite(shots: readonly ShotSpecV1[], slot: number, spec: ShotSpecV1, material: ShotsMaterial): ShotSpecV1[] {
  const next = withSlot(shots, slot, spec);
  return slot === openingSlotOf(material) ? withSetPieceLanding(next, material) : next;
}

/** What the checks say of a section: the board's rules on it composed, and its set piece's own. */
function sectionFindings(shots: readonly ShotSpecV1[], material: ShotsMaterial): PlanningFinding[] {
  const composed = composeSection(shots, material, PENDING_ARTIFACT_ID);
  const lanes = settleLanes(shots, material);
  return [...composed.findings, ...setPieceShotFindings(lanes.shots, lanes.findings, composed, material)];
}

/* The slots a revision of `slot` answers for: an opening answers for its landing too. */
function slotsJudged(slot: number, material: ShotsMaterial): number[] {
  return slot === openingSlotOf(material) ? [slot, slot + 1] : [slot];
}

/* The accepted section as a starting point: its specs, without the words composed for it or the revisions it carried. */
function baseOf(material: Material): PlanShotsV1 {
  const { composed: _composed, revisions: _revisions, ...base } = material.base;
  return base;
}

function parseRevision(answer: unknown, material: Material, page: Target): PlannerParse<PlanShotsV1> {
  const findings: PlanningFinding[] = [];
  const result = read.guarded("The revised shot", () => {
    const raw = read.object(answer, "answer");
    const shot = read.object(raw.shot, "shot");
    /* Code owns the slot: a rewrite of slot 3 is slot 3, whatever it says. */
    return readSpec({ ...shot, slot: page.slot }, "shot", material, findings);
  });
  if (!result.ok) return result;
  const revision: PlanShotsRevisionV1 = { slot: page.slot, code: page.finding.code, message: page.finding.message, kept: null };
  return {
    ok: true,
    value: { ...baseOf(material), shots: withRewrite(material.base.shots, page.slot, result.value, material), revisions: [revision] },
    findings,
  };
}

/**
 * Each rewrite judged alone against the accepted section: kept when its
 * finding left its slot and nothing new fired; otherwise the slot goes back to
 * its accepted spec. Then the section as revised is composed and checked.
 */
function checkRevision(value: PlanShotsV1, material: Material): { value: PlanShotsV1; findings: PlanningFinding[] } {
  const baseline = new Set(material.baseline.filter(asks).map(identity));
  let shots = [...material.base.shots];
  const judged: PlanShotsRevisionV1[] = [];
  const notes: PlanningFinding[] = [];
  for (const revision of value.revisions ?? []) {
    const trial = withRewrite(material.base.shots, revision.slot, value.shots[revision.slot], material);
    const found = sectionFindings(trial, material);
    const answering = slotsJudged(revision.slot, material);
    const still = found.some((finding) => finding.code === revision.code && answering.includes(slotOf(finding) ?? -1));
    const fresh = found.filter((finding) => asks(finding) && !baseline.has(identity(finding)));
    const kept = !still && fresh.length === 0;
    const reason = kept
      ? undefined
      : still
        ? `${revision.code} still fires on slot ${revision.slot}.`
        : `The rewrite raised ${[...new Set(fresh.map((finding) => finding.code))].join(", ")}.`;
    if (kept) shots = withRewrite(shots, revision.slot, value.shots[revision.slot], material);
    else {
      notes.push({
        code: "REVISION", severity: "report", path: `shots[${revision.slot}]`,
        message: `Slot ${revision.slot}'s rewrite was not kept: ${reason} It keeps its accepted spec.`,
      });
    }
    judged.push({ ...revision, kept, ...(reason ? { reason } : {}) });
  }
  const checked = checkShots({ ...baseOf(material), shots, revisions: judged }, material, PENDING_ARTIFACT_ID);
  return { value: checked.value, findings: [...notes, ...checked.findings] };
}

function acceptedShotKeys(projectId: string): string[] {
  return listPlanningArtifactsOfKind(projectId, DIRECTOR_KINDS.shots)
    .filter((artifact) => artifact.status === "accepted")
    .map((artifact) => artifact.key)
    .sort((a, b) => Number(a) - Number(b));
}

registerPlannerStage<Material, Target, PlanShotsV1>({
  stage: "revise-panel",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.shots,
  passVersion: "revise-panel@2",
  order: DIRECTOR_STAGE_ORDER["revise-panel"],
  roomPass: "revise-panel",
  /* One spec against one finding: a mechanical rewrite (design §3.5 lever 1). */
  brain: { thinking: false, maxTokens: 3_000, temperature: 0.6 },
  keys: (project) => acceptedShotKeys(project.id),
  inputs: (project, key) => shotsInputRefs(project, key, [shotsRef(key)]),
  gather: async (context) => {
    const shared = await gatherShotsMaterial(context);
    const base = parsePlanShotsV1(requireInputContent(context, shotsRef(context.key)));
    if (!base.ok) throw new Error(base.error);
    const baseline = sectionFindings(base.value.shots, shared);
    const targets: Target[] = [];
    const opening = shared.section.setPiece?.slot ?? null;
    for (const [slot] of base.value.shots.entries()) {
      /* A derived landing is its opening's to rewrite: its finding goes there, said as the landing's. */
      if (opening !== null && slot === opening + 1 && base.value.shots[slot]?.landing) continue;
      const own = baseline.find((candidate) => asks(candidate) && slotOf(candidate) === slot);
      const landing = slot === opening && base.value.shots[slot + 1]?.landing
        ? baseline.find((candidate) => asks(candidate) && slotOf(candidate) === slot + 1)
        : undefined;
      const finding = own ?? (landing ? {
        ...landing,
        message: `${landing.message} Slot ${slot + 1} is this set piece's LANDING, which code writes from this slot's event (its change and its keeps): rewrite this slot's event so the landing no longer says it.`,
      } : undefined);
      if (finding) targets.push({ slot, finding });
    }
    if (targets.length === 0) {
      throw new Error(`Nothing to revise: no slot of section ${context.key} has a finding that refuses or holds it.`);
    }
    return { ...shared, base: base.value, baseline, targets: targets.slice(0, MAX_TARGETS) };
  },
  pages: (material) => material.targets,
  merge: (parts, material) => {
    let shots = [...material.base.shots];
    const revisions: PlanShotsRevisionV1[] = [];
    for (const part of parts) {
      for (const revision of part.revisions ?? []) {
        shots = withRewrite(shots, revision.slot, part.shots[revision.slot], material);
        revisions.push(revision);
      }
    }
    return { ...baseOf(material), shots, revisions };
  },
  messages: (material, page, retake) => reviseMessages({ ...material, spec: material.base.shots[page.slot], finding: page.finding }, retake),
  parse: (answer, material, page) => parseRevision(answer, material, page),
  check: (value, material) => checkRevision(value, material),
  leakFields: (value) => (value.revisions ?? []).map((revision) => ({ path: `shots[${revision.slot}].words`, text: value.shots[revision.slot]?.words ?? "" })),
  validate: (content: JsonValue) => {
    const parsed = parsePlanShotsV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (value) => {
    const revisions = value.revisions ?? [];
    return `section ${value.sectionIndex} · ${revisions.filter((revision) => revision.kept).length} of ${revisions.length} rewrite${revisions.length === 1 ? "" : "s"} kept`;
  },
  project: (context) => projectSectionShots(context),
  /* An artist's edit: its set piece's landing derived again from the edited event, its composed words composed again. */
  artistEdit: (context) => reconcileSectionShotsEdit(context),
});
