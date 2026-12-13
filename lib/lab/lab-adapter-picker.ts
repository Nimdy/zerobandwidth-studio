/**
 * "WHO'S IN IT", THE PAGE'S PURE HALF (2026-09-28, #181 Phase 3).
 *
 * The video workbench (components/rnd/lab/video-tab.tsx) lists the adapters a
 * new Run may name and, when the typed words lack the chosen adapter's
 * trigger, offers ONE button that puts the trigger where the artist's cursor
 * is. Nothing inserts it on its own: the server refuses a Run without it
 * (lib/lab/lab-run-server.ts, `labAdapterAdmissionRefusal`), and this is the
 * artist's own edit of the visible box, which they can move or delete like
 * any other word.
 *
 * Client-safe: plain data and pure functions.
 */

/** The registry read the picker makes: the adapters a new Run may name, of the LTX 2.5 22B family. */
export const LAB_ADAPTER_PICKER_URL = "/api/adapters?state=candidate,available&engineFamily=ltx25-22b";

import { LTX25_22B_TRANSFORMERS, type AdapterRecord } from "@/lib/adapters/adapter-registry";

/** Before the trigger: no space after whitespace or an opening bracket or quote. */
const OPENS = /[\s(\[{"'“‘]$/u;
/** After the trigger: no space before whitespace, closing punctuation or a closing bracket or quote. */
const CLOSES = /^[\s.,;:!?)\]}"'”’]/u;

/**
 * The prompt with `trigger` put at the cursor (replacing a selection), with a
 * space on each side where it would otherwise touch the text there (so it
 * reads as its own word), and where the cursor lands after it. A cursor past
 * the end lands at the end.
 */
export function labInsertTriggerAt(
  prompt: string,
  trigger: string,
  selection: { readonly start: number; readonly end: number },
): { readonly prompt: string; readonly caret: number } {
  const start = Math.max(0, Math.min(prompt.length, selection.start));
  const end = Math.max(start, Math.min(prompt.length, selection.end));
  const before = prompt.slice(0, start);
  const after = prompt.slice(end);
  const lead = before.length > 0 && !OPENS.test(before) ? " " : "";
  const trail = after.length > 0 && !CLOSES.test(after) ? " " : "";
  return { prompt: `${before}${lead}${trigger}${trail}${after}`, caret: `${before}${lead}${trigger}`.length };
}

/** A transformer an adapter was trained on, by its short name ("dev-transformer-comfy-int8-convrot"), or its SHA-256 prefix. */
export function labAdapterBaseName(sha256: string): string {
  const locator = LTX25_22B_TRANSFORMERS[sha256];
  if (!locator) return sha256.slice(0, 12);
  return `${locator.split("/").at(-1)!.replace(/^ltx-2\.5-22b-/, "").replace(/\.safetensors$/, "")} (${sha256.slice(0, 12)})`;
}

/** Which checkpoint of which training run an adapter is ("step 1000 of run 93b8d96b"), or null when its import recorded neither. */
export function labAdapterCheckpoint(adapter: Pick<AdapterRecord, "provenance">): string | null {
  const { trainingRunId, checkpointStep } = adapter.provenance;
  const run = trainingRunId ? `run ${/^[0-9a-f]{8}-/.test(trainingRunId) ? trainingRunId.slice(0, 8) : trainingRunId}` : null;
  const step = checkpointStep !== null ? `step ${checkpointStep}` : null;
  return step && run ? `${step} of ${run}` : step ?? run;
}

/**
 * A "Who's in it" line. The SHA alone told 34 Bandwidth checkpoints apart on 2026-11-14 (33 of them "hband", from four
 * training runs, ten steps each), so the line names the step and the run before the file.
 */
export function labAdapterOptionLabel(adapter: Pick<AdapterRecord, "subject" | "trigger" | "sha256" | "state" | "provenance">): string {
  const checkpoint = labAdapterCheckpoint(adapter);
  return `${adapter.subject} · “${adapter.trigger}” · ${checkpoint ? `${checkpoint} · ` : ""}${adapter.sha256.slice(0, 12)} · ${adapter.state}`;
}

/** A transformer as a person reads it ("dev BF16", "distilled INT8"), or its SHA-256 prefix when it is not one of ours. */
export function labAdapterBaseShort(sha256: string): string {
  const locator = LTX25_22B_TRANSFORMERS[sha256];
  if (!locator) return sha256.slice(0, 12);
  const kind = /-dev-/.test(locator) ? "dev" : /-distilled-/.test(locator) ? "distilled" : "transformer";
  const precision = /bf16/i.test(locator) ? "BF16" : /int8/i.test(locator) ? "INT8" : "";
  return precision ? `${kind} ${precision}` : kind;
}

/** One training run's test checkpoints of one subject and trigger, the most trained first. */
export interface LabAdapterRunGroup {
  readonly key: string;
  readonly subject: string;
  readonly trigger: string;
  /** "Bandwidth · “hband” · run 93b8d96b · dev BF16 · 2026-11-13" */
  readonly label: string;
  readonly adapters: readonly AdapterRecord[];
}

/** What Who's in it offers, in the order a person reads it. */
export interface LabWhoOffer {
  /** Adapters marked available in Train → Use (the artist's finalized pick): one entry each, by name. */
  readonly finalized: readonly AdapterRecord[];
  /** Every candidate, i.e. every checkpoint a run saved and nobody has judged yet, grouped by training run, newest run first. */
  readonly testing: readonly LabAdapterRunGroup[];
  /** Subjects with test checkpoints and nothing finalized, with how many checkpoints from how many runs. */
  readonly unfinalized: readonly { readonly subject: string; readonly checkpoints: number; readonly runs: number }[];
}

const newestFirst = (a: AdapterRecord, b: AdapterRecord) => Date.parse(b.importedAt) - Date.parse(a.importedAt);
const runShort = (runId: string) => (/^[0-9a-f]{8}-/.test(runId) ? runId.slice(0, 8) : runId);

/**
 * WHO'S IN IT, GROUPED (owner, 2026-11-15: "it's confusing ... we have so many in Who's in it ... not sure what and
 * why I am selecting"). Every checkpoint every run saved is registered as a candidate, which put 34 lookalike
 * Bandwidth lines in one list with nothing saying which one is her. The finalized pick (marked available in Train →
 * Use) is the character's entry by name; the rest are test checkpoints, behind one switch, under their training run.
 */
export function labWhoOffer(adapters: readonly AdapterRecord[]): LabWhoOffer {
  const finalized = adapters.filter((adapter) => adapter.state === "available").sort((a, b) => a.subject.localeCompare(b.subject) || newestFirst(a, b));
  const groups = new Map<string, AdapterRecord[]>();
  for (const adapter of adapters) {
    if (adapter.state !== "candidate") continue;
    const key = [adapter.subject, adapter.trigger, adapter.provenance.trainingRunId ?? ""].join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), adapter]);
  }
  const newestOf = (members: readonly AdapterRecord[]) => [...members].sort(newestFirst)[0];
  const testing: LabAdapterRunGroup[] = [...groups.entries()]
    .sort(([, a], [, b]) => newestFirst(newestOf(a), newestOf(b)))
    .map(([key, members]) => {
      const newest = newestOf(members);
      const runId = newest.provenance.trainingRunId;
      const label = [newest.subject, `“${newest.trigger}”`, runId ? `run ${runShort(runId)}` : "run not recorded", labAdapterBaseShort(newest.baseSha256), newest.importedAt.slice(0, 10)].join(" · ");
      const sorted = [...members].sort((a, b) => (b.provenance.checkpointStep ?? -1) - (a.provenance.checkpointStep ?? -1) || newestFirst(a, b));
      return { key, subject: newest.subject, trigger: newest.trigger, label, adapters: sorted };
    });
  const finalizedSubjects = new Set(finalized.map((adapter) => adapter.subject));
  const unfinalized = [...new Set(testing.map((group) => group.subject))].filter((subject) => !finalizedSubjects.has(subject)).map((subject) => {
    const runs = testing.filter((group) => group.subject === subject);
    return { subject, checkpoints: runs.reduce((total, group) => total + group.adapters.length, 0), runs: runs.length };
  });
  return { finalized, testing, unfinalized };
}

/** A finalized adapter by name; its checkpoint is added only when its subject has more than one finalized. */
export function labFinalizedLabel(adapter: AdapterRecord, finalized: readonly AdapterRecord[]): string {
  const name = `${adapter.subject} · “${adapter.trigger}”`;
  if (finalized.filter((entry) => entry.subject === adapter.subject).length < 2) return name;
  return `${name} · ${labAdapterCheckpoint(adapter) ?? adapter.sha256.slice(0, 12)}`;
}

/**
 * A test checkpoint inside its run's group: its character and trigger, the step and the file. The character is named
 * again because a closed select shows only the chosen option, never its group (seen live on 2026-11-15: "step 1000 ·
 * 9ec26806fc09" with no name).
 */
export function labTestCheckpointLabel(adapter: AdapterRecord): string {
  const step = adapter.provenance.checkpointStep;
  return `${adapter.subject} · “${adapter.trigger}” · ${step !== null ? `step ${step} · ` : ""}${adapter.sha256.slice(0, 12)}`;
}

/** What the chosen adapter is, in one sentence: finalized and why, or which test checkpoint of how many. */
export function labChosenAdapterStatus(adapter: AdapterRecord, adapters: readonly AdapterRecord[]): string {
  if (adapter.state === "available") return `Finalized in Train → Use${adapter.stateReason ? `: “${adapter.stateReason}”` : ""}.`;
  const siblings = adapters.filter((entry) => entry.subject === adapter.subject && entry.state === "candidate").length;
  const which = labAdapterCheckpoint(adapter) ?? adapter.sha256.slice(0, 12);
  return `A test checkpoint, not finalized: ${which}, trained on ${labAdapterBaseShort(adapter.baseSha256)}, one of ${siblings} for ${adapter.subject}. Mark the one you judge best available in Train → Use and it becomes ${adapter.subject}'s entry here.`;
}

/** A trained subject's trigger in the words while Who's in it is Nobody, and the adapter one click would choose. */
export interface LabStrayTrigger {
  readonly trigger: string;
  readonly subject: string;
  /** How many offered adapters answer to this trigger. */
  readonly offered: number;
  readonly suggested: AdapterRecord;
}

const STATE_RANK: Readonly<Record<string, number>> = Object.freeze({ available: 0, candidate: 1 });
const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** `trigger` as a word of its own anywhere in `prompt`, compared without case ("Hband" counts; "hbandwidth" is not "hband"). */
function carriesWordIgnoringCase(prompt: string, trigger: string): boolean {
  if (trigger.length === 0) return false;
  const haystack = prompt.toLowerCase();
  const needle = trigger.toLowerCase();
  for (let from = 0; ; ) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    if (!WORD_CHAR.test(prompt[at - 1] ?? "") && !WORD_CHAR.test(prompt[at + needle.length] ?? "")) return true;
    from = at + 1;
  }
}

/**
 * A TRIGGER WITH NOBODY CHOSEN (owner, 2026-11-14: "why is hband and hbandwidth not triggering"). Three Text → Video
 * takes went out with Bandwidth's trigger in the words and Who's in it on Nobody, so no adapter loaded and the model
 * read the word as one it did not know: a brown-haired stranger and a woman in a headband for "hband" (Runs 09204b8b,
 * 250d21c0), a man in a hoodie for "hbandwidth" (438ff0b8). The page says so beside Render and offers one click; it
 * never chooses by itself, because a take without the adapter can be the artist's intent.
 *
 * Each trigger of an offered adapter that the words carry as a word of their own, with the adapter the click takes:
 * the most trained checkpoint, the newest of those (an available one before a candidate, then the highest step, then
 * the latest import), so a newer run's early checkpoint is not chosen over a finished one.
 */
export function labStrayTriggers(prompt: string, adapters: readonly AdapterRecord[]): readonly LabStrayTrigger[] {
  const byTrigger = new Map<string, AdapterRecord[]>();
  for (const adapter of adapters) {
    if (!carriesWordIgnoringCase(prompt, adapter.trigger)) continue;
    byTrigger.set(adapter.trigger, [...(byTrigger.get(adapter.trigger) ?? []), adapter]);
  }
  return [...byTrigger].map(([trigger, answering]) => {
    const [suggested] = [...answering].sort((a, b) =>
      (STATE_RANK[a.state] ?? 2) - (STATE_RANK[b.state] ?? 2)
      || (b.provenance.checkpointStep ?? -1) - (a.provenance.checkpointStep ?? -1)
      || Date.parse(b.importedAt) - Date.parse(a.importedAt));
    return { trigger, subject: suggested.subject, offered: answering.length, suggested };
  });
}

/** A checkpoint explicitly opened in Text → Video. No state change or render is implied. */
export interface LabAdapterHandoff {
  readonly adapterSha256: string | null;
  readonly adapterStrength: number;
  /** Complete editable settings, verified by the receiving form before any are applied. */
  readonly recipe?: {
    readonly packageId: string;
    readonly expectedRevision: string;
    readonly prompt: string;
    readonly negativePrompt: string | null;
    readonly seed: number;
    readonly slotValues: Readonly<Record<string, number | string>>;
  };
}

import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import { LAB_MAX_SEED, resolveLabSlotValues } from "@/lib/lab/lab-modes";
import { adapterLoraName } from "@/lib/adapters/adapter-registry";

/** The INT8 Text → Video packages a Train preparation may name: with an adapter, the distilled fork or the dev one (a checkpoint trained on dev is judged there). */
export const LAB_HANDOFF_ADAPTER_PACKAGE_IDS: readonly string[] = Object.freeze(["ltx25-lab-t2v-two-stage-adapter", "ltx25-lab-dev-t2v-two-stage-adapter"]);

/** The Video lane a prepared Train recipe lands on: the dev lane for the dev fork, the two-stage lane otherwise. */
export function labHandoffLane(handoff: LabAdapterHandoff): "dev" | "two-stage" {
  return handoff.recipe?.packageId === "ltx25-lab-dev-t2v-two-stage-adapter" ? "dev" : "two-stage";
}

/** Only the INT8 T2V forms have an exact Train preparation mapping. */
export function checkLabAdapterHandoff(handoff: LabAdapterHandoff, offer: LabModeOffer): string | null {
  if ((handoff.adapterSha256 !== null && !/^[a-f0-9]{64}$/.test(handoff.adapterSha256)) || !Number.isFinite(handoff.adapterStrength) || handoff.adapterStrength < 0 || handoff.adapterStrength > 2) return "Train supplied an invalid checkpoint selection.";
  const recipe = handoff.recipe;
  if (!recipe) return null;
  const allowed = handoff.adapterSha256 === null ? ["ltx25-lab-t2v-two-stage"] : LAB_HANDOFF_ADAPTER_PACKAGE_IDS;
  const packageId = allowed.includes(recipe.packageId) ? recipe.packageId : allowed[0];
  const engine = offer.engines.find((entry) => entry.packages.some((entry) => entry?.packageId === packageId));
  const target = engine?.packages.find((entry) => entry?.packageId === packageId);
  if (offer.mode !== "t2v" || recipe.packageId !== packageId || !target || !engine?.offeredHere || recipe.expectedRevision !== target.revisionId) return "The prepared Train recipe is not this machine's current two-stage INT8 Text → Video package and revision. Return to Train to prepare it again.";
  if (typeof recipe.prompt !== "string" || (recipe.negativePrompt !== null && typeof recipe.negativePrompt !== "string") || !Number.isSafeInteger(recipe.seed) || recipe.seed < 0 || recipe.seed > LAB_MAX_SEED) return "Train supplied invalid prepared words or seed.";
  if (recipe.negativePrompt === "" || (!target.hasNegativeSlot && recipe.negativePrompt !== null)) return "The prepared Train negative text has no exact form binding; use null for an empty negative.";
  if (target.slots.some((slot) => slot.rule.group === "geometry" ? !["width", "height", "durationSeconds", "fps"].includes(slot.id) : slot.rule.group === "subject" ? !["adapter", "adapterStrength"].includes(slot.id) : slot.rule.group !== "knob")) return "The prepared Train recipe contains controls this form cannot bind exactly.";
  const values = recipe.slotValues;
  if (!values || typeof values !== "object" || Array.isArray(values)) return "The prepared Train recipe has no complete slot values.";
  const ids = target.slots.map((slot) => slot.id);
  if (Object.keys(values).length !== ids.length || ids.some((id) => !Object.hasOwn(values, id)) || Object.keys(values).some((id) => !ids.includes(id))) return "The prepared Train recipe must supply every editable slot exactly once, with no extra controls.";
  if (["width", "height", "durationSeconds", "fps"].some((id) => typeof values[id] !== "number")) return "The prepared Train recipe lacks exact video geometry.";
  if (handoff.adapterSha256 !== null && (values.adapter !== adapterLoraName(handoff.adapterSha256) || values.adapterStrength !== handoff.adapterStrength)) return "The prepared Train recipe and selected checkpoint disagree.";
  const checked = resolveLabSlotValues("t2v", values, {declaredSlotIds:ids, engineId:engine.id, houseValues:Object.fromEntries(target.slots.map((slot) => [slot.id, slot.house]))});
  if ("refusal" in checked) return checked.refusal;
  if (ids.some((id) => checked.values[id] !== values[id])) return "The prepared Train recipe would change while resolving its controls.";
  return null;
}
