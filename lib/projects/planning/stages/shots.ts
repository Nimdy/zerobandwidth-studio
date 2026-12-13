import { musicPlanningApplies } from "./shared";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { shotsMessages } from "../prompts/shots";
import { parsePlanShotsV1, type PlanShotsV1 } from "../shots-types";
import { projectSectionShots, reconcileSectionShotsEdit } from "../shots-projection-server";
import { registerPlannerStage } from "../stage-kit";
import {
  acceptedSectionPlan,
  checkShots,
  gatherShotsMaterial,
  landingRetakeLines,
  parseShotsAnswer,
  retakeSlotsOf,
  shotsBudget,
  shotsInputRefs,
  type ShotsMaterial,
} from "./shots-shared";
import { DIRECTOR_KINDS, DIRECTOR_STAGE_ORDER } from "./shared";

/**
 * S19, ONE SECTION'S SHOTS (design §3.4, §7.2-7.4): the stage `shots`, keyed
 * by the section's index, writing `plan.shots:<sectionIndex>`.
 *
 * The brain writes one Shot Spec per slot of the accepted section plan; code
 * composes each into a panel and checks the section with the board's own
 * rules (`shots-shared.ts`). A slot a finding refuses is written again --
 * ONLY that slot, at most twice (`partialRetake`): the kept slots are merged
 * in code and a finding's retake never sends the answer back; a schema
 * refusal is repaired against the same kept slots (stage-kit convention 8).
 * Accepting the section puts it on the board through `replaceStoryboardSection`.
 *
 * Thinking is on: the shots are the film's composition, and the one place in
 * the plan where the brain's taste is the point.
 */

/* The composed words are written under the id the runner gives the artifact; while the pass runs there is none yet. */
const PENDING_ARTIFACT_ID = "plan.shots:pending";

registerPlannerStage<ShotsMaterial, null, PlanShotsV1>({
  stage: "shots",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.shots,
  passVersion: "shots@2",
  order: DIRECTOR_STAGE_ORDER.shots,
  roomPass: "shots",
  brain: { thinking: true, maxTokens: 12_000, temperature: 0.8 },
  budget: (material) => shotsBudget(material.section.slots.length),
  partialRetake: true,
  keys: (project) => acceptedSectionPlan(project)?.sections.map((section) => String(section.sectionIndex)) ?? [],
  inputs: (project, key) => shotsInputRefs(project, key),
  gather: (context) => gatherShotsMaterial(context),
  messages: (material, _page, retake, previous) => {
    const slots = retakeSlotsOf(previous);
    /* A retaken landing of a kept bridge is told what it must keep (`landingRetakeLines`). */
    const landing = landingRetakeLines(previous, slots);
    return shotsMessages(material, landing.length ? [...(retake ?? []), ...landing] : retake, slots);
  },
  parse: (answer, material, _page, previous) => parseShotsAnswer(answer, material, previous),
  check: (value, material) => checkShots(value, material, PENDING_ARTIFACT_ID),
  leakFields: (value) => value.shots.flatMap((spec, index) => [
    /* A derived landing's words are its opening's event, held there once. */
    ...(spec.landing ? [] : [{ path: `shots[${index}].words`, text: spec.words }]),
    ...(spec.motion.subject ? [{ path: `shots[${index}].motion.subject`, text: spec.motion.subject }] : []),
    ...(spec.landing ? [] : spec.motion.envStems.map((text, stem) => ({ path: `shots[${index}].motion.envStems[${stem}]`, text }))),
    /* A set piece's event: every word of it is drawn or played. */
    ...(spec.event
      ? [
        { path: `shots[${index}].event.change`, text: spec.event.change },
        ...spec.event.keeps.map((text, keep) => ({ path: `shots[${index}].event.keeps[${keep}]`, text })),
        { path: `shots[${index}].event.motion`, text: spec.event.motion },
        ...(spec.event.after ? [{ path: `shots[${index}].event.after`, text: spec.event.after }] : []),
      ]
      : []),
  ]),
  validate: (content: JsonValue) => {
    const parsed = parsePlanShotsV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (value) => `section ${value.sectionIndex} · ${value.shots.length} shot${value.shots.length === 1 ? "" : "s"} · ${value.shots.filter((spec) => spec.presence.kind !== "none").length} with someone in them`,
  project: (context) => projectSectionShots(context),
  /* An artist's edit: its set piece's landing derived again from the edited event, its composed words composed again. */
  artistEdit: (context) => reconcileSectionShotsEdit(context),
});
