import "server-only";
import { attentionSlotStringLimit, LTX25_LAB_ATTENTION_PACKAGE_ID } from "./lab-attention-slots";

import { randomInt, randomUUID } from "node:crypto";
import { observePromptForSafeStop, type PromptStopObservation } from "@/lib/comfy/client";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { getJob, requestStopJob, type JobRecord } from "@/lib/projects/gpu-job-store";
import {
  WORKFLOW_PACKAGE_EXECUTION_LOST_KIND,
  WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND,
  parseWorkflowPackageJobPayload,
  workflowPackageTerminalKind,
} from "@/lib/projects/workflow-package-job-contract";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import {
  LAB_MAX_SEED,
  LAB_MODES,
  LAB_MODE_IDS,
  labDerivedSlotIds,
  labSlotRules,
  resolveLabSlotValues,
  type LabLatentCeiling,
  type LabModeId,
  type LabSlotValue,
} from "@/lib/lab/lab-modes";
import { labPackageBinding, labPackageHouseValues, type LabPackageBinding } from "@/lib/lab/lab-package-bindings";
import {
  LAB_RUN_RESOURCE_TYPE,
  createLabRunPayload,
  labRunBindingDrift,
  labRunBindingDriftText,
  parseLabRunSourceSnapshot,
  type LabRunRequest,
  type LabRunSourceSnapshot,
} from "@/lib/lab/lab-run-contract";
import {
  LabRunAdmissionError,
  admitLabRuns,
  labAdapterAdmissionRefusal,
  reproduceLabRun,
  type LabRunAdmissionDependencies,
} from "@/lib/lab/lab-run-server";
import { insertLabRunInCurrentTransaction } from "@/lib/lab/lab-store";
import { adapterShaFromLoraName } from "@/lib/adapters/adapter-registry";
import { readAdapter } from "@/lib/adapters/adapter-store";
import { labAdapterCheckpoint } from "@/lib/lab/lab-adapter-picker";
import {
  LAB_LADDER_CONTROL_KNOB,
  LAB_LADDER_DEFAULT_SEEDS_PER_ARM,
  LAB_LADDER_MAX_ARMS,
  LAB_LADDER_MAX_BASES,
  LAB_LADDER_MAX_CELLS,
  LAB_LADDER_MAX_SEEDS_PER_ARM,
  LAB_LADDER_NAME_MAX,
  LAB_LADDER_PACKAGE_KNOB,
  LAB_LADDER_PROMPT_KNOB,
  LAB_WORD_TEST_MAX_PHRASES,
  LAB_WORD_TEST_PHRASE_MAX,
  isLabLadderActive,
  isLabLadderResumable,
  labLadderArmRefusal,
  labLadderCellLabel,
  labLadderCells,
  labLadderGraphDifferences,
  labLadderParentCell,
  labLadderTemplate,
  labPrecisionTwin,
  isLabWordTest,
  labWordArmLabel,
  labWordArmPrompt,
  labWordArmWordsRefusal,
  type LabLadderArm,
  type LabLadderArmRequest,
  type LabLadderArmVerification,
  type LabLadderBase,
  type LabLadderCell,
  type LabLadderKnob,
  type LabLadderSpec,
  type LabLadderState,
} from "@/lib/lab/lab-ladder-plan";
import {
  advanceLabLadder,
  finishLabLadder,
  insertLabLadder,
  insertLabLadderCellInCurrentTransaction,
  listActiveLabLadders,
  markLabLadderStopping,
  readLabLadderCellRun,
  readLabLadderForRunner,
  readLatestLabLadderCellRun,
  resumeLabLadderRow,
  setLabLadderWaiting,
  type LabLadderRow,
} from "@/lib/lab/lab-ladder-store";

/**
 * THE LADDER RUNNER (lab plan step 7).
 *
 * A ladder is created from finished Lab Runs, verified whole before its first
 * Run exists, and then driven by a DURABLE CURSOR: this runner admits ONE
 * cell's Run through the ordinary Lab admission (the same saga, worker,
 * residency guardian and heavy-work lock as every other Run; there is no
 * second claim loop and no GPU call here), waits until that Run is terminal,
 * and only then moves the cursor and admits the next. It never re-admits a
 * Run on its own.
 *
 * WHERE IT STOPS, and every one of these writes the ladder's terminal state
 * before the runner returns (the owner's rule for unattended runners: every
 * exit path writes its completion line, especially the failure paths):
 *
 *   completed   every cell's Run succeeded
 *   halted      the residency guardian refused a cell (kind guardian-refused):
 *               "halted: guardian refused ...", and nothing is re-admitted
 *   failed      a cell's Run failed; ComfyUI restarted under the Run (its
 *               accepted prompt is in neither ComfyUI's queue nor its
 *               /history, which only a new ComfyUI process can do, or the
 *               worker settled it execution-lost); a cell could not be
 *               admitted; or the runner itself threw
 *   stopped     the artist pressed Stop (the cell's Run is stopped with it),
 *               or a cell's Run was stopped from the queue
 *
 * RESUME. Starting the server resumes every running ladder
 * (`ensureLabLadderRunners`, from instrumentation). A cell's Run is recorded
 * in the transaction that creates it, so a resumed runner finds the Run it had
 * admitted and waits on it rather than admitting the cell again. Resuming a
 * stopped, halted or failed ladder is the ARTIST'S explicit act
 * (`resumeLabLadder`), which admits the cell that stopped as a new attempt.
 *
 * Ladders appear in `GET /api/queue` (lib/projects/queue-admin.ts) as GPU
 * rows, so "never --sync while a batch runs" sees them between arms too.
 *
 * NOTHING IS COMPOSED. Every cell binds its base's own prompt bytes, inputs
 * and slot values, with exactly one knob moved (tests/lab-purity.test.mjs
 * reads this file's imports). A Word test's arm moves the words by taking one
 * phrase the artist picked out of the base's own (`labWordArmPrompt`): nothing
 * is added, the plan shows each arm's words exactly, and both the words and the
 * compiled graph are checked to differ from the control in that alone.
 */

export class LabLadderError extends Error {
  readonly code: "invalid-request" | "not-found" | "conflict" | "host-refused";
  readonly status: number;

  constructor(code: LabLadderError["code"], message: string) {
    super(message);
    this.name = "LabLadderError";
    this.code = code;
    this.status = code === "invalid-request" ? 400 : code === "not-found" ? 404 : 409;
  }
}

function refuse(code: LabLadderError["code"], message: string): never {
  throw new LabLadderError(code, message);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ACTIVE_RUN = new Set(["admitting", "queued", "claimed", "running"]);
/** Per-Run names that differ between any two Runs and are not choices: the output prefix and every input-file selector. */
const PER_RUN_SLOTS: ReadonlySet<string> = new Set([
  "outputPrefix",
  ...LAB_MODE_IDS.flatMap((mode) => LAB_MODES[mode].engines.flatMap((engine) => [...engine.inputSlots])),
]);

/* ------------------------------------------------------------ the request */

export interface LabLadderRequest {
  readonly baseRunIds: readonly string[];
  readonly templateId: string | null;
  readonly arms: readonly LabLadderArmRequest[] | null;
  readonly extraSeeds: readonly number[] | null;
  readonly seedsPerArm: number | null;
  readonly name: string | null;
  readonly dryRun: boolean;
}

const REQUEST_KEYS = ["baseRunIds", "templateId", "arms", "extraSeeds", "seedsPerArm", "name", "dryRun"];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function isSeed(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= LAB_MAX_SEED;
}

/** Parse a ladder request. Closed: an unknown key is refused by name. */
export function parseLabLadderRequest(value: unknown): LabLadderRequest {
  const body = record(value);
  if (!body) refuse("invalid-request", "A ladder request must be a JSON object.");
  const unexpected = Object.keys(body).filter((key) => !REQUEST_KEYS.includes(key));
  if (unexpected.length) {
    refuse("invalid-request", `A ladder is bases, arms (or a template), seeds and a name; it has no field for ${unexpected.join(", ")}.`);
  }
  const bases = body.baseRunIds;
  if (!Array.isArray(bases) || bases.length < 1 || bases.length > LAB_LADDER_MAX_BASES
    || bases.some((id) => typeof id !== "string" || !UUID.test(id)) || new Set(bases).size !== bases.length) {
    refuse("invalid-request", `baseRunIds must be 1 to ${LAB_LADDER_MAX_BASES} different Lab Run ids.`);
  }
  const templateId = body.templateId === undefined || body.templateId === null ? null : body.templateId;
  if (templateId !== null && typeof templateId !== "string") refuse("invalid-request", "templateId must name a template.");
  let arms: LabLadderArmRequest[] | null = null;
  if (body.arms !== undefined && body.arms !== null) {
    if (!Array.isArray(body.arms)) refuse("invalid-request", "arms must be a list of { knob, value }.");
    arms = body.arms.map((candidate, index) => {
      const arm = record(candidate);
      if (!arm || Object.keys(arm).some((key) => key !== "knob" && key !== "value")) {
        refuse("invalid-request", `Arm ${index + 1} must be { knob, value }.`);
      }
      if (typeof arm.knob !== "string" || !(arm.knob === LAB_LADDER_PACKAGE_KNOB || arm.knob === LAB_LADDER_PROMPT_KNOB || /^slot:[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(arm.knob))) {
        refuse("invalid-request", `Arm ${index + 1}'s knob must be "package", "prompt" or "slot:<id>".`);
      }
      const armValue = arm.value;
      if (arm.knob === LAB_LADDER_PROMPT_KNOB) {
        if (typeof armValue !== "string" || !armValue.trim() || armValue.length > LAB_WORD_TEST_PHRASE_MAX) {
          refuse("invalid-request", `Arm ${index + 1}'s value is the words it takes out of the take's own: 1 to ${LAB_WORD_TEST_PHRASE_MAX} characters.`);
        }
      } else if (!((typeof armValue === "number" && Number.isFinite(armValue)) || (typeof armValue === "string" && armValue.length > 0 && armValue.length <= attentionSlotStringLimit(LTX25_LAB_ATTENTION_PACKAGE_ID, String(arm.knob).slice(5))))) {
        refuse("invalid-request", `Arm ${index + 1}'s value must be a number or a named value.`);
      }
      return Object.freeze({ knob: arm.knob, value: armValue as LabSlotValue });
    });
  }
  if ((templateId === null) === (arms === null)) {
    refuse("invalid-request", "A ladder takes either a template or its own arms, not both and not neither.");
  }
  let extraSeeds: number[] | null = null;
  if (body.extraSeeds !== undefined && body.extraSeeds !== null) {
    if (!Array.isArray(body.extraSeeds) || body.extraSeeds.length > LAB_LADDER_MAX_SEEDS_PER_ARM - 1
      || !body.extraSeeds.every(isSeed) || new Set(body.extraSeeds).size !== body.extraSeeds.length) {
      refuse("invalid-request", `extraSeeds must be up to ${LAB_LADDER_MAX_SEEDS_PER_ARM - 1} different whole numbers between 0 and ${LAB_MAX_SEED}.`);
    }
    extraSeeds = [...body.extraSeeds as number[]];
  }
  const seedsPerArm = body.seedsPerArm === undefined || body.seedsPerArm === null ? null : body.seedsPerArm;
  if (seedsPerArm !== null && (!Number.isSafeInteger(seedsPerArm) || (seedsPerArm as number) < 1 || (seedsPerArm as number) > LAB_LADDER_MAX_SEEDS_PER_ARM)) {
    refuse("invalid-request", `seedsPerArm must be 1 to ${LAB_LADDER_MAX_SEEDS_PER_ARM}.`);
  }
  if (extraSeeds !== null && seedsPerArm !== null && extraSeeds.length !== (seedsPerArm as number) - 1) {
    refuse("invalid-request", "extraSeeds and seedsPerArm disagree; send one of them.");
  }
  const name = body.name === undefined || body.name === null ? null : body.name;
  if (name !== null && (typeof name !== "string" || name.trim().length === 0 || name.length > LAB_LADDER_NAME_MAX)) {
    refuse("invalid-request", `name must be text of up to ${LAB_LADDER_NAME_MAX} characters.`);
  }
  if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") refuse("invalid-request", "dryRun must be true or false.");
  return Object.freeze({
    baseRunIds: Object.freeze([...bases as string[]]),
    templateId: templateId as string | null,
    arms: arms ? Object.freeze(arms) : null,
    extraSeeds: extraSeeds ? Object.freeze(extraSeeds) : null,
    seedsPerArm: seedsPerArm as number | null,
    name: name as string | null,
    dryRun: body.dryRun === true,
  });
}

/* ------------------------------------------------------------- planning */

export interface LabLadderPlanDependencies {
  getJob: (id: string) => JobRecord | null;
  compile: typeof compileWorkflowPackage;
  hardwareProfileId(): string;
  randomSeed(): number;
  randomUuid(): string;
  /** The latent ceiling a mode admits under, and whether it has been measured (the Lab door's own seam, lib/lab/lab-run-server.ts). */
  latentCeiling(mode: LabModeId): LabLatentCeiling | undefined;
}

const PLAN_DEFAULTS: LabLadderPlanDependencies = {
  getJob,
  compile: compileWorkflowPackage,
  hardwareProfileId: () => currentRuntimePolicy().id,
  randomSeed: () => randomInt(0, LAB_MAX_SEED),
  randomUuid: randomUUID,
  latentCeiling: (mode) => LAB_MODES[mode].latentCeiling,
};

/** A finished Lab Run's immutable source, or a refusal that names why it cannot be a base. */
function baseSource(runId: string, dependencies: Pick<LabLadderPlanDependencies, "getJob">): LabRunSourceSnapshot {
  const job = dependencies.getJob(runId);
  if (!job || job.kind !== "workflow-package" || job.resourceType !== LAB_RUN_RESOURCE_TYPE) {
    refuse("not-found", `No Lab Run ${runId}.`);
  }
  try {
    return parseLabRunSourceSnapshot((job.payload as { resource?: { sourceSnapshot?: unknown } }).resource?.sourceSnapshot);
  } catch (error) {
    refuse("conflict", `Lab Run ${runId} carries no readable recipe: ${message(error)}`);
  }
}

/** The artist's knobs for one package: a slot must be one the mode lets the artist set and the package declares. */
function settableSlotIds(binding: LabPackageBinding): ReadonlySet<string> {
  return new Set(labSlotRules(binding.mode, {
    declaredSlotIds: binding.declaredSlots.map((slot) => slot.id),
    engineId: binding.engine.id,
  }).map((rule) => rule.id));
}

function armSource(
  source: LabRunSourceSnapshot,
  arm: Pick<LabLadderArm, "knob" | "value" | "packageId" | "expectedRevision" | "prompt">,
  runId: string,
  seed: number,
): LabRunSourceSnapshot {
  const slotId = arm.knob.startsWith("slot:") ? arm.knob.slice(5) : null;
  return {
    ...source,
    ...(arm.knob === LAB_LADDER_PROMPT_KNOB && arm.prompt !== undefined ? { prompt: arm.prompt } : {}),
    runId,
    packageId: arm.packageId,
    expectedRevision: arm.expectedRevision,
    slotValues: slotId ? { ...source.slotValues, [slotId]: arm.value as LabSlotValue } : source.slotValues,
    seed,
    parentRunId: null,
    relation: null,
    variedKnob: null,
  };
}

function armLabel(knob: string, value: LabSlotValue, binding: LabPackageBinding): string {
  if (knob === LAB_LADDER_PACKAGE_KNOB) return `Package ${String(value)}`;
  const slotId = knob.slice(5);
  const rule = labSlotRules(binding.mode, { declaredSlotIds: binding.declaredSlots.map((slot) => slot.id) }).find((entry) => entry.id === slotId);
  if (rule?.valueKind === "enum") {
    const option = rule.options.find((candidate) => candidate.value === value);
    return `${rule.label}: ${option?.id ?? String(value)}`;
  }
  /* A training run's other save point: who and which step, never a file path ("Bandwidth · step 800 of run 93b8d96b"). */
  if (rule?.valueKind === "adapter") {
    const sha256 = adapterShaFromLoraName(value);
    let adapter: ReturnType<typeof readAdapter> = null;
    try { adapter = sha256 ? readAdapter(sha256) : null; } catch { adapter = null; }
    if (adapter) return `${adapter.subject} · ${labAdapterCheckpoint(adapter) ?? adapter.sha256.slice(0, 12)}`;
    return `${rule.label}: ${sha256 ? sha256.slice(0, 12) : String(value)}`;
  }
  return `${rule?.label ?? slotId}: ${String(value)}${rule && "unit" in rule && rule.unit ? ` ${rule.unit}` : ""}`;
}

/**
 * Verify a whole ladder BEFORE its first Run exists, and return its frozen
 * spec. Every base is a finished Lab Run on one package; every arm moves one
 * knob to a legal value on every base; and for each base and arm the server
 * COMPILES the control and the arm and requires the submitted graphs to
 * differ in exactly that one binding.
 */
export async function planLabLadder(
  request: LabLadderRequest,
  overrides: Partial<LabLadderPlanDependencies> = {},
): Promise<LabLadderSpec> {
  const dependencies = { ...PLAN_DEFAULTS, ...overrides };
  const sources = request.baseRunIds.map((runId) => {
    const job = dependencies.getJob(runId);
    const source = baseSource(runId, dependencies);
    if (job!.status !== "succeeded") {
      refuse("conflict", `Lab Run ${runId.slice(0, 8)} is ${job!.status}; a ladder starts from a finished Run, because its control is a reproduction of it.`);
    }
    return source;
  });
  const first = sources[0];
  const mixed = sources.find((source) => source.mode !== first.mode || source.packageId !== first.packageId || source.expectedRevision !== first.expectedRevision);
  if (mixed) {
    refuse("conflict", `Every base must have run on one package revision, so an arm means the same change on each; ${mixed.runId.slice(0, 8)} ran ${mixed.packageId}, not ${first.packageId}.`);
  }
  const resolved = labPackageBinding(first.mode, first.packageId);
  if ("refusal" in resolved) refuse("conflict", resolved.refusal);
  const binding = resolved.binding;
  if (binding.revisionId !== first.expectedRevision) {
    refuse("conflict", `The bases ran ${first.expectedRevision}; the catalog now pins ${binding.revisionId}. A ladder never substitutes a revision.`);
  }
  const hostRefusal = workflowPackagesHostRefusal(binding.engine.label, [binding.packageId], dependencies.hardwareProfileId());
  if (hostRefusal) refuse("host-refused", hostRefusal);
  /* An unmeasured ceiling admits one watched window and nothing else (lib/lab/lab-run-server.ts `refuseUnmeasuredCeiling`). */
  const ceiling = dependencies.latentCeiling(first.mode);
  if (ceiling?.status === "unmeasured") {
    refuse("conflict", `${LAB_MODES[first.mode].label}'s window ceiling is unmeasured, so a ladder of ${LAB_MODES[first.mode].label} Runs is refused: until the lead has watched one window render, the Lab admits only the single window of a "first window only" job.`);
  }
  /* Each control is a Reproduce: a base whose recipe would bind differently today cannot be one (lib/lab/lab-run-server.ts). */
  for (const runId of request.baseRunIds) {
    let drift;
    try {
      drift = labRunBindingDrift(parseWorkflowPackageJobPayload(dependencies.getJob(runId)!.payload));
    } catch (error) {
      refuse("conflict", `Lab Run ${runId.slice(0, 8)}'s recipe no longer binds as it did (${message(error)}); a ladder never substitutes a setting.`);
    }
    if (drift.length > 0) {
      refuse("conflict", `Lab Run ${runId.slice(0, 8)} cannot be a base: ${labRunBindingDriftText(drift)}, so its control would not reproduce it. A ladder never substitutes a setting.`);
    }
  }

  /* Who is in the bases' takes (an adapter fork): every cell is a new Run, so each base's adapter must still admit one and its words carry the trigger. */
  for (const source of sources) {
    const adapterRefusal = labAdapterAdmissionRefusal(source, binding);
    if (adapterRefusal) refuse("conflict", `Base ${source.runId.slice(0, 8)}: ${adapterRefusal.message}`);
  }

  const template = request.templateId === null ? null : labLadderTemplate(request.templateId);
  if (request.templateId !== null && !template) refuse("invalid-request", `No ladder template ${request.templateId}.`);
  if (template && (template.mode !== first.mode || template.basePackageId !== first.packageId)) {
    refuse("conflict", `${template.label} steps the levers of ${template.basePackageId}; start it from a Lab Run on that package (this base ran ${first.packageId}).`);
  }
  const requestedArms = template ? template.arms : request.arms!;
  if (requestedArms.length < 1 || requestedArms.length > LAB_LADDER_MAX_ARMS) {
    refuse("invalid-request", `A ladder has 1 to ${LAB_LADDER_MAX_ARMS} arms beside its control.`);
  }
  /*
   * A WORD TEST (issue #241): every arm takes one phrase out of ONE take's words. It is not mixed with a setting, so
   * whatever differs between a cell and the control is that phrase; and it has one base, because its arms are made
   * from that take's own words.
   */
  const wordArms = requestedArms.filter((arm) => arm.knob === LAB_LADDER_PROMPT_KNOB).length;
  if (wordArms > 0) {
    if (wordArms !== requestedArms.length) refuse("invalid-request", "A Word test takes words out and changes no setting: send only \"prompt\" arms, or only setting arms.");
    if (sources.length !== 1) refuse("invalid-request", "A Word test runs on one take: its arms are that take's own words with one phrase taken out.");
    if (wordArms > LAB_WORD_TEST_MAX_PHRASES) refuse("invalid-request", `A Word test takes out 1 to ${LAB_WORD_TEST_MAX_PHRASES} phrases.`);
  }

  const settable = settableSlotIds(binding);
  const seenArms = new Set<string>();
  const arms: LabLadderArm[] = [Object.freeze({
    index: 0,
    knob: LAB_LADDER_CONTROL_KNOB,
    value: null,
    packageId: binding.packageId,
    expectedRevision: binding.revisionId,
    label: "Control (the base, unchanged)",
    rung: template ? "R0" : null,
  })];
  for (const [index, requested] of requestedArms.entries()) {
    const key = `${requested.knob}\0${JSON.stringify(requested.value)}`;
    if (seenArms.has(key)) refuse("invalid-request", `Arm ${index + 1} repeats an earlier arm; two identical arms measure noise.`);
    seenArms.add(key);
    let packageId = binding.packageId;
    let expectedRevision = binding.revisionId;
    if (requested.knob === LAB_LADDER_PROMPT_KNOB) {
      const source = sources[0];
      const phrase = String(requested.value).trim();
      const taken = labWordArmPrompt(source.prompt, phrase);
      if ("refusal" in taken) refuse("invalid-request", `Arm ${index + 1}: ${taken.refusal}`);
      const wordsRefusal = labWordArmWordsRefusal(source.prompt, taken.prompt, phrase);
      if (wordsRefusal) refuse("conflict", `Arm ${index + 1}: ${wordsRefusal}`);
      if (arms.some((arm) => arm.prompt === taken.prompt)) refuse("invalid-request", `Arm ${index + 1} ("${phrase}") leaves the same words as an earlier arm; two identical arms measure noise.`);
      /* The words reach the slot rules (an attention package reads them), and the adapter's trigger must survive. */
      const values = resolveLabSlotValues(first.mode, source.slotValues, {
        declaredSlotIds: binding.declaredSlots.map((slot) => slot.id),
        engineId: binding.engine.id,
        houseValues: labPackageHouseValues(first.mode, binding.packageId),
        prompt: taken.prompt,
      });
      if ("refusal" in values) refuse("invalid-request", `Arm ${index + 1} ("${phrase}"): ${values.refusal}`);
      const adapterRefusal = labAdapterAdmissionRefusal({ prompt: taken.prompt, slotValues: values.values }, binding);
      if (adapterRefusal) refuse("invalid-request", `Arm ${index + 1} ("${phrase}"): ${adapterRefusal.message}`);
      arms.push(Object.freeze({
        index: arms.length,
        knob: LAB_LADDER_PROMPT_KNOB,
        value: phrase,
        packageId,
        expectedRevision,
        label: labWordArmLabel(phrase),
        rung: null,
        prompt: taken.prompt,
      }));
      continue;
    }
    if (requested.knob === LAB_LADDER_PACKAGE_KNOB) {
      const twin = labPrecisionTwin(binding.packageId);
      if (!twin || requested.value !== twin) {
        refuse("invalid-request", `Arm ${index + 1}: ${binding.packageId}'s precision twin is ${twin ?? "none"}; the package arm can only swap to it.`);
      }
      const twinResolved = labPackageBinding(first.mode, twin);
      if ("refusal" in twinResolved) refuse("conflict", `Arm ${index + 1}: ${twinResolved.refusal}`);
      const twinHost = workflowPackagesHostRefusal(twinResolved.binding.engine.label, [twin], dependencies.hardwareProfileId());
      if (twinHost) refuse("host-refused", `Arm ${index + 1}: ${twinHost}`);
      packageId = twin;
      expectedRevision = twinResolved.binding.revisionId;
    } else {
      const slotId = requested.knob.slice(5);
      if (!settable.has(slotId)) {
        refuse("invalid-request", `Arm ${index + 1}: ${binding.packageId} lets the artist set no slot ${slotId}; a ladder steps only the package's own Declared Slots.`);
      }
      for (const source of sources) {
        if (source.slotValues[slotId] === requested.value) {
          refuse("invalid-request", `Arm ${index + 1}: base ${source.runId.slice(0, 8)} already has ${slotId} = ${String(requested.value)}, so this arm would equal the control there.`);
        }
        const values = resolveLabSlotValues(first.mode, { ...source.slotValues, [slotId]: requested.value }, {
          declaredSlotIds: binding.declaredSlots.map((slot) => slot.id),
          engineId: binding.engine.id,
          houseValues: labPackageHouseValues(first.mode, binding.packageId),
          prompt: source.prompt,
        });
        if ("refusal" in values) refuse("invalid-request", `Arm ${index + 1}: ${values.refusal}`);
        /* An arm that swaps the adapter must name one a new Run may use, whose trigger the base's words carry. */
        const adapterRefusal = labAdapterAdmissionRefusal({ prompt: source.prompt, slotValues: values.values }, binding);
        if (adapterRefusal) refuse("invalid-request", `Arm ${index + 1} on base ${source.runId.slice(0, 8)}: ${adapterRefusal.message}`);
      }
    }
    arms.push(Object.freeze({
      index: arms.length,
      knob: requested.knob as LabLadderKnob,
      value: requested.value,
      packageId,
      expectedRevision,
      label: requested.label ?? armLabel(requested.knob, requested.value, binding),
      rung: requested.rung ?? null,
    }));
  }

  const seedsPerArm = request.extraSeeds ? request.extraSeeds.length + 1
    : request.seedsPerArm ?? template?.seedsPerArm ?? LAB_LADDER_DEFAULT_SEEDS_PER_ARM;
  const extraSeeds: number[] = request.extraSeeds ? [...request.extraSeeds] : [];
  for (let tries = 0; extraSeeds.length < seedsPerArm - 1; tries += 1) {
    if (tries >= 64) refuse("conflict", "No fresh seed could be drawn; send extraSeeds.");
    const seed = dependencies.randomSeed();
    if (!extraSeeds.includes(seed) && !sources.some((source) => source.seed === seed)) extraSeeds.push(seed);
  }
  const bases: LabLadderBase[] = sources.map((source, index) => Object.freeze({
    index,
    runId: source.runId,
    seed: source.seed,
    label: source.prompt.trim().replace(/\s+/g, " ").slice(0, 80),
  }));
  const cells = labLadderCells(bases, arms.length, extraSeeds);
  if (cells.length > LAB_LADDER_MAX_CELLS) {
    refuse("invalid-request", `This ladder would admit ${cells.length} Runs; the limit is ${LAB_LADDER_MAX_CELLS}. Use fewer arms, seeds or worlds.`);
  }

  /* COMPILE BOTH: the control and each arm, per base, and diff the submitted graphs. */
  const ignore = PER_RUN_SLOTS;
  const derived = new Set(labDerivedSlotIds(first.mode));
  const verification: LabLadderArmVerification[] = [];
  for (const [baseIndex, source] of sources.entries()) {
    const compileSource = async (candidate: LabRunSourceSnapshot) => {
      const payload = createLabRunPayload(candidate);
      const compiled = await dependencies.compile({
        artifactId: payload.package.artifactId,
        expectedRevisionId: payload.package.expectedRevisionId,
        bindings: payload.bindings,
      });
      const packageBinding = labPackageBinding(candidate.mode, candidate.packageId);
      const slots = "binding" in packageBinding ? packageBinding.binding.declaredSlots : [];
      return { graph: compiled.workflow as Record<string, unknown>, slots };
    };
    let control;
    try {
      control = await compileSource(armSource(source, arms[0], dependencies.randomUuid(), source.seed));
    } catch (error) {
      refuse("conflict", `Base ${baseIndex + 1}'s recipe no longer compiles: ${message(error)}`);
    }
    for (const arm of arms.slice(1)) {
      let compiled;
      try {
        compiled = await compileSource(armSource(source, arm, dependencies.randomUuid(), source.seed));
      } catch (error) {
        refuse("conflict", `${arm.label} does not compile on base ${baseIndex + 1}: ${message(error)}`);
      }
      const differences = labLadderGraphDifferences(control, compiled, ignore);
      const graph = control.graph;
      const refusal = labLadderArmRefusal({
        arm,
        differences,
        derivedSlotIds: derived,
        classOf: (nodeId) => {
          const entry = graph[nodeId] as { class_type?: unknown } | undefined;
          return typeof entry?.class_type === "string" ? entry.class_type : null;
        },
      });
      if (refusal) refuse("conflict", sources.length > 1 ? `World ${baseIndex + 1}: ${refusal}` : refusal);
      verification.push(Object.freeze({
        base: baseIndex,
        arm: arm.index,
        differences: Object.freeze(differences.filter((difference) => !(difference.startsWith("slot:") && derived.has(difference.slice(5))))),
        derived: Object.freeze(differences.filter((difference) => difference.startsWith("slot:") && derived.has(difference.slice(5)))),
      }));
    }
  }

  return Object.freeze({
    version: 1,
    mode: first.mode,
    packageId: binding.packageId,
    expectedRevision: binding.revisionId,
    templateId: template?.id ?? null,
    bases: Object.freeze(bases),
    arms: Object.freeze(arms),
    extraSeeds: Object.freeze(extraSeeds),
    cells,
    verification: Object.freeze(verification),
  });
}

export interface LabLadderCreation {
  readonly ladder: LabLadderRow | null;
  readonly spec: LabLadderSpec;
  readonly name: string;
}

/** Plan a ladder and, unless it is a dry run, create it and start its runner. */
export async function createLabLadder(
  request: LabLadderRequest,
  overrides: Partial<LabLadderPlanDependencies & { startRunner(ladderId: string): void; now(): Date }> = {},
): Promise<LabLadderCreation> {
  const spec = await planLabLadder(request, overrides);
  const template = spec.templateId ? labLadderTemplate(spec.templateId) : null;
  const words = spec.arms.length - 1;
  const name = request.name?.trim()
    ?? (template ? template.label
      : isLabWordTest(spec) ? `Word test: ${words} ${words === 1 ? "phrase" : "phrases"} of "${spec.bases[0].label.slice(0, 48)}"`
      : `${spec.arms[1].label}${spec.arms.length > 2 ? ` and ${spec.arms.length - 2} more` : ""}`);
  if (request.dryRun) return { ladder: null, spec, name };
  const ladderId = (overrides.randomUuid ?? randomUUID)();
  const ladder = insertLabLadder({ ladderId, name, spec, createdAt: (overrides.now ?? (() => new Date()))().toISOString() });
  (overrides.startRunner ?? ((id: string) => { void ensureLabLadderRunner(id); }))(ladderId);
  return { ladder, spec, name };
}

/* ------------------------------------------------------------ admission */

function requestFromSource(source: LabRunSourceSnapshot, overrides: Partial<LabRunRequest>): LabRunRequest {
  return Object.freeze({
    ...(source.version === 2 ? { earlyFaceObservation: source.earlyFaceObservation } : {}),
    mode: source.mode,
    packageId: source.packageId,
    expectedRevision: source.expectedRevision,
    prompt: source.prompt,
    negativePrompt: source.negativePrompt,
    inputs: Object.freeze(source.inputs.map((input) => input.sha256)),
    slotValues: source.slotValues,
    seeds: Object.freeze([source.seed]),
    parentRunId: null,
    variedKnob: null,
    ...overrides,
  });
}

/**
 * Admit ONE cell's Run through the ordinary Lab admission, recording the
 * cell inside the Run's own transaction. The control at the base's seed is a
 * Reproduce of the base (`retry-of`); the control at another seed varies the
 * base by its seed; an arm varies the control Run at its own seed by exactly
 * its one knob, which the admission itself re-checks against that Run.
 */
export async function labLadderAdmitCell(
  ladder: Pick<LabLadderRow, "ladderId" | "spec">,
  cell: LabLadderCell,
  attempt: number,
  admission: Partial<LabRunAdmissionDependencies> = {},
): Promise<string> {
  const { spec } = ladder;
  const base = spec.bases[cell.base];
  const arm = spec.arms[cell.arm];
  const insertLabRun = admission.insertLabRun ?? insertLabRunInCurrentTransaction;
  const overrides: Partial<LabRunAdmissionDependencies> = {
    ...admission,
    insertLabRun: (input) => {
      insertLabRun(input);
      insertLabLadderCellInCurrentTransaction({
        ladderId: ladder.ladderId,
        ordinal: cell.ordinal,
        attempt,
        runId: input.source.runId,
        createdAt: input.createdAt,
      });
    },
  };
  if (cell.arm === 0 && cell.seed === base.seed) {
    return (await reproduceLabRun(base.runId, overrides)).runId;
  }
  const source = baseSource(base.runId, { getJob: admission.getJob ?? getJob });
  if (cell.arm === 0) {
    const [admitted] = await admitLabRuns(requestFromSource(source, {
      seeds: Object.freeze([cell.seed]),
      parentRunId: base.runId,
      variedKnob: "seed",
    }), overrides);
    return admitted.runId;
  }
  const parentCell = labLadderParentCell(spec, cell);
  const parent = parentCell ? readLatestLabLadderCellRun(ladder.ladderId, parentCell.ordinal) : null;
  if (!parent) throw new Error(`The control at seed ${cell.seed} has no Run, so this arm has nothing to vary.`);
  const slotId = arm.knob.startsWith("slot:") ? arm.knob.slice(5) : null;
  const [admitted] = await admitLabRuns(requestFromSource(source, {
    packageId: arm.packageId,
    expectedRevision: arm.expectedRevision,
    /* A word arm binds its frozen words; the admission re-checks that they are the only knob moved from the control Run. */
    ...(arm.knob === LAB_LADDER_PROMPT_KNOB && arm.prompt !== undefined ? { prompt: arm.prompt } : {}),
    slotValues: slotId ? { ...source.slotValues, [slotId]: arm.value } : source.slotValues,
    seeds: Object.freeze([cell.seed]),
    parentRunId: parent.runId,
    variedKnob: arm.knob,
  }), overrides);
  return admitted.runId;
}

/* --------------------------------------------------------------- the runner */

export interface LabLadderRunnerDependencies {
  /** The ladders a starting server resumes. */
  listActive: typeof listActiveLabLadders;
  readLadder: typeof readLabLadderForRunner;
  cellRun: typeof readLabLadderCellRun;
  getJob: (id: string) => JobRecord | null;
  admitCell: (ladder: LabLadderRow, cell: LabLadderCell, attempt: number) => Promise<unknown>;
  advance: typeof advanceLabLadder;
  finish: typeof finishLabLadder;
  setWaiting: typeof setLabLadderWaiting;
  requestStop: (runId: string) => unknown;
  /** ComfyUI's queue and /history for one prompt: the only ComfyUI call the runner makes, a read. */
  observe: (promptId: string) => Promise<PromptStopObservation>;
  sleep(ms: number): Promise<void>;
  now(): Date;
  pollMs: number;
  /** How long an accepted prompt must stay absent (over at least two reads) before it counts as a ComfyUI restart. */
  restartConfirmMs: number;
  deadLetter(site: string, error: unknown): void;
}

export const LAB_LADDER_RUNNER_DEPENDENCIES: LabLadderRunnerDependencies = {
  listActive: listActiveLabLadders,
  readLadder: readLabLadderForRunner,
  cellRun: readLabLadderCellRun,
  getJob,
  admitCell: (ladder, cell, attempt) => labLadderAdmitCell(ladder, cell, attempt),
  advance: advanceLabLadder,
  finish: finishLabLadder,
  setWaiting: setLabLadderWaiting,
  requestStop: requestStopJob,
  observe: observePromptForSafeStop,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => new Date(),
  pollMs: 5_000,
  restartConfirmMs: 15_000,
  deadLetter: (site, error) => { console.error(`[lab-ladder] ${site}:`, error); },
};

/** A Next-side admission refusal that means "wait", not "fail": library maintenance holds new Runs for a while. */
function heldForMaintenance(error: unknown): boolean {
  return error instanceof LabRunAdmissionError && error.code === "admission-held" && error.status === 409 && error.runId === null;
}

/** Another runner admitted this cell, or moved the cursor, first: nothing was admitted by this one. */
function raced(error: unknown): boolean {
  const text = message(error);
  return text.includes("LAB_LADDER_CURSOR_MOVED") || text.includes("LAB_LADDER_CELL_TAKEN");
}

export type LabLadderRunnerOutcome = LabLadderState | "idle";

/**
 * Drive one ladder until it is terminal. Safe to call again at any time: the
 * ladder row and its cell rows decide every step, so a second call after a
 * restart resumes where the first left off.
 */
export async function driveLabLadder(
  ladderId: string,
  overrides: Partial<LabLadderRunnerDependencies> = {},
): Promise<LabLadderRunnerOutcome> {
  const d = { ...LAB_LADDER_RUNNER_DEPENDENCIES, ...overrides };
  const at = () => d.now().toISOString();
  const end = (state: Exclude<LabLadderState, "running" | "stopping">, reason: string): LabLadderRunnerOutcome => {
    d.finish(ladderId, state, reason, at());
    return state;
  };
  let note: string | null | undefined;
  const waiting = (next: string | null) => {
    if (next === note) return;
    note = next;
    d.setWaiting(ladderId, next, at());
  };
  /* An accepted prompt seen absent: which Run, how many reads, since when. Reset by any other observation. */
  let absence: { runId: string; reads: number; since: number } | null = null;
  let silentSince: number | null = null;

  try {
    for (;;) {
      const ladder = d.readLadder(ladderId);
      if (!ladder || !isLabLadderActive(ladder.state)) return "idle";
      const { spec } = ladder;
      if (ladder.cursor >= spec.cells.length) {
        return end("completed", `completed: all ${spec.cells.length} cells rendered.`);
      }
      const cell = spec.cells[ladder.cursor];
      const label = labLadderCellLabel(spec, cell);
      const admitted = d.cellRun(ladderId, cell.ordinal, ladder.cursorAttempt);

      if (!admitted) {
        if (ladder.state === "stopping") return end("stopped", `stopped: by request, before ${label}.`);
        try {
          await d.admitCell(ladder, cell, ladder.cursorAttempt);
          waiting(null);
        } catch (error) {
          if (heldForMaintenance(error)) {
            waiting(`Library maintenance is active; ${label} waits to be admitted.`);
            await d.sleep(d.pollMs);
            continue;
          }
          if (raced(error)) {
            await d.sleep(d.pollMs);
            continue;
          }
          return end("failed", `failed: ${label} could not be admitted: ${message(error)}`);
        }
        continue;
      }

      const job = d.getJob(admitted.runId);
      if (!job) return end("failed", `failed: ${label} lost its Run ${admitted.runId}.`);

      if (ACTIVE_RUN.has(job.status)) {
        if (ladder.state === "stopping" && !job.stopRequested) d.requestStop(job.id);
        const submission = job.result.workflowPackageSubmission as { phase?: unknown; promptId?: unknown } | undefined;
        if (submission?.phase === "accepted") {
          /*
           * A COMFYUI RESTART UNDER THE RUN. ComfyUI keeps its queue and its
           * /history in the memory of the process that accepted the prompt,
           * so an accepted prompt that a READABLE ComfyUI holds in neither
           * was accepted by a process that is gone: ComfyUI started again
           * after this Run was submitted (2026-09-26: OOM-killed at 14:36:21,
           * restarted at 14:36:45 with an empty history, and the ladder row
           * went on saying running). Two reads, `restartConfirmMs` apart,
           * before believing it.
           *
           * THE RUN IS NOT STOPPED HERE (2026-09-26). A stop would make the
           * worker settle it as the ARTIST'S stop ("Workflow Package render
           * stopped.", its receipt "cancelled and is stably absent") and
           * overwrite the forensic record of an OOM-kill, which is the BF16
           * incident class; and this rule (two reads over 15 s) is looser than
           * the worker's own (three claims over 45 s), so a false positive
           * would kill a healthy render. The ladder writes its own terminal
           * line and leaves the Run to the worker, which settles it
           * execution-lost in its own words.
           */
          const promptId = typeof submission.promptId === "string" ? submission.promptId : job.id;
          const seen = await d.observe(promptId);
          const now = d.now().getTime();
          if (seen.state === "absent") {
            silentSince = null;
            if (!absence || absence.runId !== job.id) absence = { runId: job.id, reads: 0, since: now };
            absence.reads += 1;
            if (absence.reads >= 2 && now - absence.since >= d.restartConfirmMs) {
              return end(
                "failed",
                `failed: ComfyUI restarted under the run (${label}, Run ${job.id.slice(0, 8)}): the prompt it had accepted is in neither ComfyUI's queue nor its history.`,
              );
            }
          } else if (seen.state === "indeterminate") {
            silentSince ??= now;
            waiting(`ComfyUI has not answered for ${Math.round((now - silentSince) / 1000)} s while ${label} renders (${seen.error}); the ladder waits for it.`);
          } else {
            absence = null;
            silentSince = null;
            waiting(null);
          }
        } else {
          absence = null;
        }
        await d.sleep(d.pollMs);
        continue;
      }

      if (job.status === "succeeded") {
        absence = null;
        silentSince = null;
        d.advance(ladderId, { cursor: ladder.cursor, attempt: ladder.cursorAttempt }, at());
        continue;
      }
      const why = job.lastError ?? `the Run ended ${job.status}`;
      if (job.status === "stopped") return end("stopped", `stopped: ${label} was stopped (${why}).`);
      const kind = workflowPackageTerminalKind(job.result);
      if (kind === WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND) return end("halted", `halted: guardian refused ${label}: ${why}`);
      if (kind === WORKFLOW_PACKAGE_EXECUTION_LOST_KIND) return end("failed", `failed: ComfyUI restarted under the run (${label}): ${why}`);
      return end("failed", `failed: ${label}: ${why}`);
    }
  } catch (error) {
    d.deadLetter("runner", error);
    try {
      d.finish(ladderId, "failed", `failed: the ladder runner stopped on an error: ${message(error)}`, at());
    } catch (finishError) {
      d.deadLetter("finish", finishError);
    }
    return "failed";
  }
}

const RUNNERS_KEY = "__zerobandwidthLabLadderRunners";

function runners(): Set<string> {
  const g = globalThis as typeof globalThis & { [RUNNERS_KEY]?: Set<string> };
  g[RUNNERS_KEY] ??= new Set<string>();
  return g[RUNNERS_KEY];
}

/** Start the ladder's runner unless one already runs in this process. */
export function ensureLabLadderRunner(ladderId: string, overrides: Partial<LabLadderRunnerDependencies> = {}): Promise<LabLadderRunnerOutcome | "already-running"> {
  const set = runners();
  if (set.has(ladderId)) return Promise.resolve("already-running");
  set.add(ladderId);
  return driveLabLadder(ladderId, overrides).finally(() => set.delete(ladderId));
}

export function labLadderRunnerActive(ladderId: string): boolean {
  return runners().has(ladderId);
}

/**
 * Resume every running or stopping ladder: called when the server starts
 * (instrumentation), so a ladder a restart interrupted picks up its cursor.
 * Never throws; a ladder table that does not exist yet has nothing to resume.
 */
export function ensureLabLadderRunners(overrides: Partial<LabLadderRunnerDependencies> = {}): readonly string[] {
  try {
    const ids = (overrides.listActive ?? LAB_LADDER_RUNNER_DEPENDENCIES.listActive)().map((ladder) => ladder.ladderId);
    for (const id of ids) void ensureLabLadderRunner(id, overrides);
    return ids;
  } catch (error) {
    (overrides.deadLetter ?? LAB_LADDER_RUNNER_DEPENDENCIES.deadLetter)("resume", error);
    return [];
  }
}

/* ------------------------------------------------------- stop and resume */

export interface LabLadderControlDependencies {
  getJob: (id: string) => JobRecord | null;
  resumeRow: typeof resumeLabLadderRow;
  requestStop: (runId: string) => unknown;
  startRunner(ladderId: string): void;
  now(): Date;
}

const CONTROL_DEFAULTS: LabLadderControlDependencies = {
  getJob,
  resumeRow: resumeLabLadderRow,
  requestStop: requestStopJob,
  startRunner: (ladderId) => { void ensureLabLadderRunner(ladderId); },
  now: () => new Date(),
};

/**
 * STOP: the ladder stops, and so does the cell rendering now (it is asked to
 * stop; the worker settles it). The runner writes `stopped` once the Run has
 * settled. A ladder already over is returned as it is.
 */
export function requestLabLadderStop(ladderId: string, overrides: Partial<LabLadderControlDependencies> = {}): LabLadderRow {
  const d = { ...CONTROL_DEFAULTS, ...overrides };
  const ladder = readLabLadderForRunner(ladderId);
  if (!ladder) refuse("not-found", `No ladder ${ladderId}.`);
  if (!isLabLadderActive(ladder.state)) return ladder;
  markLabLadderStopping(ladderId, d.now().toISOString());
  const current = readLabLadderCellRun(ladderId, ladder.cursor, ladder.cursorAttempt);
  const job = current ? d.getJob(current.runId) : null;
  if (job && ACTIVE_RUN.has(job.status) && !job.stopRequested) d.requestStop(job.id);
  d.startRunner(ladderId);
  return readLabLadderForRunner(ladderId)!;
}

/**
 * RESUME a stopped, halted or failed ladder at its cursor: the artist's
 * explicit act, never the runner's. When the cell it stopped at has a Run
 * that did not succeed, the cell runs again as a NEW attempt (a new Run);
 * after a guardian refusal, resume only once what the refusal names has
 * changed (the memory mode, the free memory).
 */
export function resumeLabLadder(ladderId: string, overrides: Partial<LabLadderControlDependencies> = {}): LabLadderRow {
  const d = { ...CONTROL_DEFAULTS, ...overrides };
  const ladder = readLabLadderForRunner(ladderId);
  if (!ladder) refuse("not-found", `No ladder ${ladderId}.`);
  if (!isLabLadderResumable(ladder.state)) {
    refuse("conflict", `Only a stopped, halted or failed ladder resumes; this one is ${ladder.state}.`);
  }
  const current = readLabLadderCellRun(ladderId, ladder.cursor, ladder.cursorAttempt);
  const job = current ? d.getJob(current.runId) : null;
  if (job && ACTIVE_RUN.has(job.status)) {
    refuse("conflict", "The cell it stopped at still has a Run settling; resume once that Run has finished.");
  }
  const nextAttempt = current && (!job || job.status !== "succeeded") ? ladder.cursorAttempt + 1 : ladder.cursorAttempt;
  if (!d.resumeRow(ladderId, ladder.state, nextAttempt, d.now().toISOString())) {
    refuse("conflict", "The ladder changed while it was being resumed; read it again.");
  }
  d.startRunner(ladderId);
  return readLabLadderForRunner(ladderId)!;
}

export function labLadderErrorBody(error: unknown): { status: number; body: { error: string; code: string } } {
  if (error instanceof LabLadderError) return { status: error.status, body: { error: error.message, code: error.code } };
  return { status: 500, body: { error: message(error), code: "internal" } };
}
