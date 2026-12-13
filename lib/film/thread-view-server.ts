import "server-only";

import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { getProjectReadOnly } from "@/lib/projects/store";
import { shotNumber } from "@/lib/projects/shot-number";
import { getPlanningArtifact, planningArtifactByContent } from "@/lib/projects/planning/artifact-store";
import { chosenPitch } from "@/lib/projects/planning/look-types";
import { planningSha, type PlanningArtifact } from "@/lib/projects/planning/staleness";
import { PLANNING_SOURCE_REFS, planningDigestSha, planningWordsDigest } from "@/lib/projects/planning/sources";
import { verifyGenerationReceiptEventRecord, type GenerationReceiptEventRecord } from "@/lib/receipts/integrity";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptProjection, JsonValue } from "@/lib/receipts/types";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import type { StillDirectionInput } from "@/lib/projects/artist-still-direction";
import { stillLocationViewPhrase } from "@/lib/projects/still-location-view";
import { filmCutPlan } from "@/lib/film/soundtrack-store-server";
import { isArrivalPackage } from "@/lib/film/arrival-model";
import { loadImageRef, readBridgeReceiptFacts } from "@/lib/film/arrival-store-server";
import { filmCodeStringLiterals, type FilmSpanSource } from "@/lib/film/thread-spans";
import {
  FILM_THREAD_ORDER,
  composeFilmThread,
  type FilmThreadArtifactEvidence,
  type FilmThreadBoundEvidence,
  type FilmThreadEvidence,
  type FilmThreadInputEvidence,
  type FilmThreadPanelEvidence,
  type FilmThreadRunEvidence,
  type FilmThreadStillEvidence,
  type FilmThreadView,
  type FilmThreadWitness,
} from "@/lib/film/thread-model";

/**
 * THE THREAD'S READ (`GET /api/projects/[projectId]/film/thread`).
 * Server-only; nothing here writes.
 *
 * Reads, with the readers that already exist: the project record
 * (`getProjectReadOnly`), each Run's Generation Receipt, checked against its
 * own hashes (`readGenerationReceipt`), a bridge's executed graph by link
 * (`readBridgeReceiptFacts`), the planning records by id and by the content
 * sha a pass recorded (`getPlanningArtifact`, `planningArtifactByContent`).
 * The one query of its own finds a Run of THIS project whose receipt output
 * is a given sha (no reader does), and every row it reads is checked against
 * its own hash before it counts.
 *
 * Files the records name are re-hashed now, streamed, and remembered against
 * their size and mtime; a file not on this host is said, never assumed. The
 * artist's words, prompts and plans in the answer are the project's own and
 * this route is a local read: nothing here reaches an export or a publish.
 */

const SHA256 = /^[0-9a-f]{64}$/;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/* ------------------------------------------------------------- the bytes -- */

const hashes = new Map<string, { key: string; sha256: string }>();
const dims = new Map<string, { key: string; width: number | null; height: number | null }>();

async function statKey(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() ? `${stat.size}:${stat.mtimeMs}` : null;
  } catch {
    return null;
  }
}

/** The file's sha256 now, or null when it is not on this host. */
export async function filmThreadFileSha256(file: string): Promise<string | null> {
  const key = await statKey(file);
  if (!key) return null;
  const hit = hashes.get(file);
  if (hit?.key === key) return hit.sha256;
  const sha256 = await new Promise<string | null>((resolve) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", () => resolve(null));
  });
  if (sha256) {
    hashes.set(file, { key, sha256 });
    if (hashes.size > 4000) hashes.delete(hashes.keys().next().value!);
  }
  return sha256;
}

async function imageSize(file: string): Promise<{ width: number | null; height: number | null }> {
  const key = await statKey(file);
  if (!key) return { width: null, height: null };
  const hit = dims.get(file);
  if (hit?.key === key) return hit;
  let size: { width: number | null; height: number | null } = { width: null, height: null };
  try {
    const meta = await sharp(file).metadata();
    size = { width: meta.width ?? null, height: meta.height ?? null };
  } catch {
    /* not an image sharp reads: shown at its own shape */
  }
  dims.set(file, { key, ...size });
  if (dims.size > 4000) dims.delete(dims.keys().next().value!);
  return size;
}

function comfyRef(locator: unknown): ComfyRef | null {
  const value = object(locator);
  if (!value || typeof value.filename !== "string") return null;
  const type = value.type === "input" || value.type === "temp" ? value.type : "output";
  return { filename: value.filename, subfolder: typeof value.subfolder === "string" ? value.subfolder : "", type };
}

/* ------------------------------------------------------------- receipts -- */

function latestPayload(receipt: GenerationReceiptProjection, link: keyof GenerationReceiptProjection["links"]): Record<string, unknown> | null {
  const entry = receipt.links?.[link];
  return entry?.state === "present" ? object(entry.latestEvent?.payload) : null;
}

function atPath(root: unknown, keys: readonly unknown[]): unknown {
  let node: unknown = root;
  for (const key of keys) {
    const here = object(node);
    if (!here || typeof key !== "string") return undefined;
    node = here[key];
  }
  return node;
}

interface ReceiptSlot {
  readonly name: string;
  readonly path: readonly unknown[];
  readonly expected: unknown;
}

function slotsOf(receipt: GenerationReceiptProjection): ReceiptSlot[] {
  const slots = latestPayload(receipt, "declared-bindings")?.slots;
  return Array.isArray(slots)
    ? slots.flatMap((slot) => {
      const value = object(slot);
      return value && typeof value.name === "string" && Array.isArray(value.path) ? [{ name: value.name, path: value.path, expected: value.expected }] : [];
    })
    : [];
}

/** The sha a Run recorded for its words when it was admitted: a still's exactInstructionSha256, a clip's prompt authorship. */
function recordedWordsSha(receipt: GenerationReceiptProjection): FilmThreadWitness | null {
  const intent = latestPayload(receipt, "intent");
  const raw = object(intent?.rawIntent);
  if (typeof raw?.exactInstructionSha256 === "string") return { sha256: raw.exactInstructionSha256, from: "the still direction's sha the Run was admitted with" };
  const authorship = object(object(intent?.runEvidence)?.promptAuthorship);
  if (typeof authorship?.currentPromptSha256 === "string") return { sha256: authorship.currentPromptSha256, from: "the prompt the clip was admitted with" };
  return null;
}

interface RunRead {
  readonly evidence: FilmThreadRunEvidence;
  readonly receipt: GenerationReceiptProjection;
  readonly inputFiles: readonly { readonly ordinal: number | null; readonly ref: ComfyRef | null; readonly sha256: string | null }[];
}

/** One Run's receipt as the thread reads it, or null when there is no such Run. Memoised for one thread. */
function readRun(runCache: Map<string, Promise<RunRead | null>>, runId: string | null | undefined, shotNow: FilmThreadWitness | null = null): Promise<RunRead | null> {
  if (!runId) return Promise.resolve(null);
  const key = `${runId}|${shotNow?.sha256 ?? ""}`;
  const cached = runCache.get(key);
  if (cached) return cached;
  const read = (async (): Promise<RunRead | null> => {
    const receipt = readGenerationReceipt(runId);
    if (!receipt.run) return null;
    const available = receipt.status === "available";
    const output = receipt.artifacts?.outputs?.find((entry) => entry.state === "present" && entry.identity) ?? null;
    const outputPayload = latestPayload(receipt, "output-artifact");
    const outputSha = output?.identity?.sha256 ?? (typeof outputPayload?.sha256 === "string" ? outputPayload.sha256 : null);
    const outputRef = comfyRef(output?.identity?.locator ?? outputPayload?.locator);
    const mediaKind = output?.identity?.mediaKind ?? (typeof outputPayload?.mediaKind === "string" ? outputPayload.mediaKind : null);
    const outputFile = outputRef ? refToPath(outputRef) : null;
    const image = mediaKind === "image";
    const rehash = outputFile ? await filmThreadFileSha256(outputFile) : null;
    const size = image && outputFile && rehash ? await imageSize(outputFile) : { width: null, height: null };
    const graph = object(latestPayload(receipt, "executed-graph")?.graph);
    const slots = slotsOf(receipt);
    const promptSlot = slots.find((slot) => slot.name === "prompt") ?? null;
    const executed = promptSlot ? atPath(graph, promptSlot.path) : undefined;
    const seedSlot = slots.find((slot) => slot.name === "seed") ?? null;
    const seed = seedSlot ? atPath(graph, seedSlot.path) : undefined;
    const bound: FilmThreadBoundEvidence | null = promptSlot
      ? {
        slot: promptSlot.name,
        executed: typeof executed === "string" ? executed : null,
        executedSha256: typeof executed === "string" ? sha256Text(executed) : null,
        declaredSha256: typeof promptSlot.expected === "string" ? sha256Text(promptSlot.expected) : null,
        recorded: recordedWordsSha(receipt),
        shotNow,
      }
      : null;
    const inputs = (receipt.artifacts?.inputs ?? [])
      .filter((entry) => entry.state === "present" && entry.identity)
      .map((entry, index) => ({ ordinal: entry.ordinal ?? index, role: entry.role, sha256: entry.identity!.sha256, ref: comfyRef(entry.identity!.locator) }))
      .sort((left, right) => (left.ordinal ?? 0) - (right.ordinal ?? 0));
    return {
      receipt,
      inputFiles: inputs.map((input) => ({ ordinal: input.ordinal, ref: input.ref, sha256: input.sha256 })),
      evidence: {
        runId,
        available,
        reason: available ? null : receipt.message ?? receipt.unavailableReason ?? "The receipt could not be read.",
        packageId: typeof latestPayload(receipt, "workflow-package")?.packageId === "string" ? (latestPayload(receipt, "workflow-package")!.packageId as string) : null,
        finishedAt: receipt.run.finishedAt,
        seed: typeof seed === "number" ? seed : null,
        output: {
          sha256: outputSha && SHA256.test(outputSha) ? outputSha : null,
          /* A picture is offered only when its file is on this host: a thumbnail that cannot load is not shown as one. */
          url: image && outputRef && rehash ? labMediaUrl(outputRef, 320) : null,
          width: size.width,
          height: size.height,
          rehash,
        },
        inputs: inputs.map((input) => ({ ordinal: input.ordinal, role: input.role, sha256: input.sha256 })),
        bound,
      },
    };
  })();
  runCache.set(key, read);
  return read;
}

/**
 * The Runs of this project whose receipt output is `sha256`, newest first.
 * The one query this module writes (no reader finds a Run by its output):
 * a text filter narrows the rows, and each row counts only when it verifies
 * against its own hash and its payload's sha256 IS the one asked for.
 */
function runsByOutputSha(projectId: string, sha256: string | null): string[] {
  if (!sha256 || !SHA256.test(sha256)) return [];
  const rows = readExistingCockpitDb((db) => db
    .prepare(
      `SELECT sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
              payload_sha256, payload_json, recorded_at
         FROM generation_receipt_events
        WHERE link = 'output-artifact' AND state = 'present'
          AND run_id IN (SELECT id FROM cockpit_jobs WHERE project_id = ?)
          AND instr(payload_json, ?) > 0
        ORDER BY sequence DESC`,
    )
    .all(projectId, sha256) as unknown as GenerationReceiptEventRecord[]) ?? [];
  const found: string[] = [];
  for (const row of rows) {
    try {
      const payload = object(verifyGenerationReceiptEventRecord(row, row.run_id).payload);
      if (payload?.sha256 === sha256 && !found.includes(row.run_id)) found.push(row.run_id);
    } catch {
      /* A row that fails its own hash is not evidence. */
    }
  }
  return found;
}

/* --------------------------------------------------------------- stills -- */

interface Context {
  readonly runs: Map<string, Promise<RunRead | null>>;
  readonly project: Project;
  readonly shots: ReadonlyMap<string, Shot>;
  readonly panels: ReadonlyMap<string, NonNullable<Project["storyboardBoard"]>["panels"][number]>;
}

function panelEvidence(context: Context, panelId: string | null | undefined): FilmThreadPanelEvidence | null {
  const panel = panelId ? context.panels.get(panelId) : undefined;
  if (!panel) return null;
  const plan = object(panel.plan);
  return {
    id: panel.id,
    order: typeof panel.order === "number" ? panel.order : null,
    sketchPromptSha256: typeof panel.sketchPrompt === "string" ? sha256Text(panel.sketchPrompt) : null,
    composedSha256: typeof plan?.composedSha256 === "string" ? plan.composedSha256 : null,
    planArtifactId: typeof plan?.artifactId === "string" ? plan.artifactId : null,
    slot: typeof plan?.slot === "number" ? plan.slot : null,
  };
}

function shotBrief(shot: Shot | null | undefined, project: Project): FilmThreadStillEvidence["shot"] {
  return shot ? { id: shot.id, index: shot.index, number: shotNumber(shot, project.shots), label: shot.label } : null;
}

function inputLabel(input: StillDirectionInput, context: Context, ordinal: number): string {
  const origin = input.origin;
  if (origin.kind === "drawing") {
    const panel = context.panels.get(origin.panelId);
    return `The drawing${panel ? ` (panel ${panel.order + 1}: ${panel.beat})` : ""}`;
  }
  if (origin.kind === "landing") {
    const opening = context.shots.get(origin.shotId);
    return `The opening still this edit was made from${opening ? ` (shot ${shotNumber(opening, context.project.shots)}: ${opening.label})` : ""}`;
  }
  if (origin.kind === "plate") return "A plate (a still of the shot)";
  if (origin.kind === "location") return origin.view ? `A place reference (${origin.locationId}, ${stillLocationViewPhrase(origin.view, context.project.locationDescriptors?.[origin.locationId])})` : `A place reference (${origin.locationId})`;
  if (origin.kind === "character") return `A cast reference (${origin.characterId}, ${origin.view})`;
  return `Image ${ordinal + 1}`;
}

/**
 * A still and what made it: the Run the record names, or (when that Run's
 * output is not the bytes wanted) the project's Run whose output is, found by
 * hash; then the images its accepted direction bound, each followed to the
 * Run that made it, to `depth`.
 */
async function stillEvidence(context: Context, namedRunId: string | null, want: string | null, shot: Shot | null, depth: number): Promise<FilmThreadStillEvidence> {
  const direction = shot?.stillDirection ?? null;
  const shotNow = shot && direction && namedRunId && shot.keyframeRunId === namedRunId ? { sha256: sha256Text(direction.exactInstruction), from: "the shot's still direction now" } : null;
  let read = await readRun(context.runs, namedRunId, shotNow);
  const named = read;
  let foundBy: FilmThreadStillEvidence["foundBy"] = read ? "record" : null;
  if (want && (!read || read.evidence.output.sha256 !== want)) {
    const [found] = runsByOutputSha(context.project.id, want).filter((runId) => runId !== namedRunId);
    const byHash = found ? await readRun(context.runs, found) : null;
    if (byHash) { read = byHash; foundBy = "hash"; }
  }
  const current = Boolean(read && shot && shot.keyframeRunId === read.evidence.runId && direction);
  let inputs: FilmThreadInputEvidence[] = [];
  if (read && depth > 0) {
    if (current && direction) {
      inputs = await Promise.all(direction.inputs.map(async (input, ordinal): Promise<FilmThreadInputEvidence> => {
        const origin = input.origin;
        const originShot = origin.kind === "landing" ? context.shots.get(origin.shotId) ?? null : null;
        const originRunId = "runId" in origin ? origin.runId : null;
        const producer = await stillEvidence(context, originRunId, input.sha256, originShot, origin.kind === "landing" ? depth - 1 : 0);
        return {
          ordinal, role: input.role, originKind: origin.kind, label: inputLabel(input, context, ordinal), directionSha256: input.sha256, readFrom: "direction", sameAs: null,
          producer: { ...producer, panel: origin.kind === "drawing" ? panelEvidence(context, origin.panelId) : producer.panel },
        };
      }));
    } else {
      /* Not the shot's current still: the shot's direction is the still it names now, so this still's images are its receipt's inputs, by sha. */
      inputs = await Promise.all(read.inputFiles.map(async (file, index): Promise<FilmThreadInputEvidence> => {
        const producer = await stillEvidence(context, null, file.sha256, null, 0);
        return { ordinal: file.ordinal ?? index, role: null, originKind: null, label: `Image ${(file.ordinal ?? index) + 1} of this still`, directionSha256: null, readFrom: "receipt", sameAs: null, producer };
      }));
    }
  }
  /* The shot's direction is the still it names now: said, when this still is another. */
  const directionRun = !current && shot?.keyframeRunId && direction && shot.keyframeRunId !== read?.evidence.runId
    ? { runId: shot.keyframeRunId, finishedAt: named?.evidence.runId === shot.keyframeRunId ? named.evidence.finishedAt : null }
    : null;
  return { namedRunId, run: read?.evidence ?? null, foundBy, shot: shotBrief(shot, context.project), inputs, inputsFrom: current ? "direction" : "receipt", directionRun, panel: null };
}

/* ----------------------------------------------------------------- plans -- */

function strings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 16) return out;
  if (typeof value === "string") {
    if (value.trim().length > 0) out.push(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) strings(entry, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const entry of Object.values(value)) strings(entry, out, depth + 1);
  }
  return out;
}

const UPSTREAM: readonly { readonly kind: string; readonly order: number; readonly label: (content: JsonValue, artifact: PlanningArtifact) => string; readonly texts: (content: JsonValue) => string[] }[] = [
  { kind: "song.notes", order: FILM_THREAD_ORDER.songNotes, label: () => "The song notes", texts: (content) => strings(content) },
  {
    kind: "look",
    order: FILM_THREAD_ORDER.look,
    label: (content) => {
      const pitch = chosenPitch(content);
      return pitch ? `The look · pitch ${pitch.letter}, "${pitch.title}" (chosen)` : "The look";
    },
    /* Only the chosen pitch: the others were not made (The Unmade shows them). */
    texts: (content) => strings(chosenPitch(content)),
  },
  { kind: "design.style", order: FILM_THREAD_ORDER.style, label: () => "The style design", texts: (content) => strings(content) },
  { kind: "design.presence", order: FILM_THREAD_ORDER.presence, label: () => "The presence design", texts: (content) => strings(content) },
  { kind: "design.place", order: FILM_THREAD_ORDER.place, label: (content) => `The place · ${typeof object(content)?.name === "string" ? (object(content)!.name as string) : "unnamed"}`, texts: (content) => strings(content) },
  { kind: "design.props", order: FILM_THREAD_ORDER.props, label: () => "The props design", texts: (content) => strings(content) },
];

function artifactEvidence(ref: string, label: string, artifact: PlanningArtifact | null, namedBy: FilmThreadWitness | null): FilmThreadArtifactEvidence {
  let now: string | null = null;
  try {
    now = artifact ? planningSha(artifact.content) : null;
  } catch {
    now = null;
  }
  return {
    ref, label,
    artifactId: artifact?.id ?? null,
    version: artifact?.version ?? null,
    status: artifact?.status ?? null,
    contentSha256: artifact?.contentSha ?? null,
    contentShaNow: now,
    namedBy,
    passVersion: artifact?.passVersion ?? null,
    roomPassId: artifact?.roomPassId ?? null,
    createdAt: artifact?.createdAt ?? null,
    decidedBy: artifact?.decidedBy ?? null,
    sourceIds: [`plan:${ref}`],
  };
}

function wordsParagraphs(project: Project): { id: string; label: string; text: string }[] {
  const digest = planningWordsDigest(project);
  const out: { id: string; label: string; text: string }[] = [];
  digest.treatment.split(/\n\s*\n/u).map((text) => text.trim()).filter(Boolean).forEach((text, index) => out.push({ id: `words:treatment:${index + 1}`, label: `your treatment, paragraph ${index + 1}`, text }));
  if (digest.brief) out.push({ id: "words:brief", label: "your brief", text: digest.brief });
  return out;
}

/* This build's composer templates: consulted for a span only where no record holds it. */
const CODE_FILES = [
  "lib/projects/planning/director-still.ts",
  "lib/projects/planning/director-motion.ts",
  "lib/projects/planning/compose-panel.ts",
  "lib/projects/planning/phrase-bank.ts",
  "lib/projects/planning/stages/shots-shared.ts",
  "lib/projects/storyboard-board-types.ts",
];
const codeCache = new Map<string, { key: string; texts: string[] }>();

async function codeSources(): Promise<FilmSpanSource[]> {
  const out: FilmSpanSource[] = [];
  for (const file of CODE_FILES) {
    const full = path.join(process.cwd(), file);
    const key = await statKey(full);
    if (!key) continue;
    let hit = codeCache.get(full);
    if (hit?.key !== key) {
      hit = { key, texts: filmCodeStringLiterals(await fs.readFile(full, "utf8").catch(() => "")) };
      codeCache.set(full, hit);
    }
    out.push({ id: `code:${file}`, label: `this build's composer (${file}), not necessarily the code that ran`, order: FILM_THREAD_ORDER.code, texts: hit.texts, fallback: true });
  }
  return out;
}

interface PlanRead {
  readonly plan: FilmThreadEvidence["plan"];
  readonly sources: FilmSpanSource[];
  readonly wordsRecorded: FilmThreadWitness | null;
  readonly wordsRecordedBy: string | null;
}

function readPlan(context: Context, shot: Shot): PlanRead {
  const projectId = context.project.id;
  const panel = panelEvidence(context, shot.storyboardPanelId);
  const sources: FilmSpanSource[] = [];
  const empty: FilmThreadEvidence["plan"] = { panel, row: null, slot: panel?.slot ?? null, composed: null, rowTexts: [], section: null, sectionName: null, sectionTexts: [], upstream: [] };
  if (!panel?.planArtifactId) return { plan: empty, sources, wordsRecorded: null, wordsRecordedBy: null };
  const found = getPlanningArtifact(panel.planArtifactId);
  const row = found && found.projectId === projectId && found.kind === "plan.shots" ? found : null;
  const rowRef = row ? `plan.shots:${row.key}` : "plan.shots";
  if (!row) return { plan: { ...empty, row: artifactEvidence(rowRef, "not found", null, null) }, sources, wordsRecorded: null, wordsRecordedBy: null };
  const content = object(row.content);
  const slot = panel.slot;
  const bySlot = (list: unknown) => (Array.isArray(list) ? list.map(object).find((entry) => entry?.slot === slot) ?? null : null);
  const composed = bySlot(content?.composed);
  const shotRow = bySlot(content?.shots);
  const sectionIndex = typeof content?.sectionIndex === "number" ? content.sectionIndex : null;
  const rowTexts = shotRow
    ? [...new Set([shotRow.words, object(shotRow.event)?.change, object(shotRow.landing)?.change, shotRow.action].filter((text): text is string => typeof text === "string" && text.trim().length > 0))]
    : [];
  sources.push({ id: `plan:${rowRef}`, label: `the shot plan row (section ${sectionIndex !== null ? sectionIndex + 1 : "?"}, slot ${slot !== null ? slot + 1 : "?"})`, order: FILM_THREAD_ORDER.shots, texts: strings(shotRow) });

  /* The section plan the row read, by the content sha it recorded. */
  const sectionsRef = "plan.sections:";
  const sectionSha = row.inputs[sectionsRef] ?? null;
  const sectionsArtifact = sectionSha ? planningArtifactByContent(projectId, sectionsRef, sectionSha) : null;
  const sections = object(sectionsArtifact?.content)?.sections;
  const section = Array.isArray(sections) ? sections.map(object).find((entry) => entry?.sectionIndex === sectionIndex) ?? null : null;
  const setPiece = object(section?.setPiece);
  const sectionName = section ? `${typeof section.name === "string" ? section.name : `section ${(sectionIndex ?? 0) + 1}`}${setPiece && typeof setPiece.name === "string" ? `, set piece "${setPiece.name}"` : ""}` : null;
  const sectionTexts = [section?.intent, setPiece?.idea].filter((text): text is string => typeof text === "string" && text.trim().length > 0);
  if (section) sources.push({ id: `plan:${sectionsRef}`, label: `the section plan (${sectionName})`, order: FILM_THREAD_ORDER.sections, texts: strings(section) });

  /* The designs, the look and the song notes, each by the content sha the nearest pass below recorded. */
  const recorders: { readonly artifact: PlanningArtifact; readonly label: string }[] = [{ artifact: row, label: `the shot plan row's` }];
  if (sectionsArtifact) recorders.push({ artifact: sectionsArtifact, label: "the section plan's" });
  const placeId = typeof shotRow?.placeId === "string" ? shotRow.placeId : null;
  const upstream: FilmThreadArtifactEvidence[] = [];
  const seen = new Set<string>();
  const wordsBy: { ref: string; witness: FilmThreadWitness }[] = [];
  const visit = (ref: string, entry: (typeof UPSTREAM)[number]) => {
    if (seen.has(ref)) return;
    const recorder = recorders.find((candidate) => typeof candidate.artifact.inputs[ref] === "string");
    if (!recorder) return;
    seen.add(ref);
    const sha = recorder.artifact.inputs[ref];
    const artifact = planningArtifactByContent(projectId, ref, sha);
    const evidence = artifactEvidence(ref, artifact ? entry.label(artifact.content, artifact) : `${entry.kind} (not found)`, artifact, { sha256: sha, from: `${recorder.label} inputs` });
    upstream.push(evidence);
    if (artifact) {
      sources.push({ id: `plan:${ref}`, label: evidence.label, order: entry.order, texts: entry.texts(artifact.content) });
      recorders.push({ artifact, label: `${evidence.label}'s` });
      const words = artifact.inputs[PLANNING_SOURCE_REFS.words];
      if (typeof words === "string") wordsBy.push({ ref, witness: { sha256: words, from: `${evidence.label}'s source.words` } });
    }
  };
  /* Nearest first, so each is named by the pass closest to the shot that read it. */
  for (const entry of [...UPSTREAM].reverse()) {
    if (entry.kind === "design.place") {
      if (placeId) visit(`design.place:${placeId}`, entry);
    } else {
      visit(`${entry.kind}:`, entry);
    }
  }
  /* Nearest the shot first; the artist's words hang under the earliest pass that recorded reading them. */
  const rank = (ref: string) => UPSTREAM.findIndex((entry) => ref === `${entry.kind}:` || ref.startsWith(`${entry.kind}:`));
  upstream.sort((left, right) => rank(right.ref) - rank(left.ref));
  const wordsRecorder = [...wordsBy].sort((left, right) => rank(left.ref) - rank(right.ref))[0] ?? null;
  return {
    plan: {
      panel,
      row: artifactEvidence(rowRef, `section ${sectionIndex !== null ? sectionIndex + 1 : "?"}, slot ${slot !== null ? slot + 1 : "?"}`, row, panel.composedSha256 ? { sha256: panel.composedSha256, from: "the panel's plan" } : null),
      slot,
      composed: composed
        ? {
          still: typeof composed.stillPrompt === "string" ? sha256Text(composed.stillPrompt) : null,
          sketch: typeof composed.sketchPrompt === "string" ? sha256Text(composed.sketchPrompt) : null,
          motion: typeof composed.motionPrompt === "string" ? sha256Text(composed.motionPrompt) : null,
        }
        : null,
      rowTexts,
      section: sectionsArtifact || sectionSha ? artifactEvidence(sectionsRef, sectionName ?? "the section plan", sectionsArtifact, { sha256: sectionSha, from: "the shot plan row's inputs" }) : null,
      sectionName,
      sectionTexts,
      upstream,
    },
    sources,
    wordsRecorded: wordsRecorder?.witness ?? null,
    wordsRecordedBy: wordsRecorder?.ref ?? null,
  };
}

/* ------------------------------------------------------------ the thread -- */

export async function filmThreadEvidence(projectId: string, shotId: string, t: number | null): Promise<FilmThreadEvidence | { error: string; status: number }> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return { error: "Project not found.", status: 404 };
  const shot = project.shots.find((entry) => entry.id === shotId);
  if (!shot) return { error: "That shot is not in this project.", status: 404 };
  const context: Context = {
    runs: new Map(),
    project,
    shots: new Map(project.shots.map((entry) => [entry.id, entry])),
    panels: new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel])),
  };
  const cuts = filmCutPlan(project);
  const cutIndex = cuts.findIndex((plan) => plan.shot.id === shotId);
  const cut = cutIndex >= 0 ? cuts[cutIndex] : null;

  /* The clip, its Run, and which of its inputs the executed graph loaded as the start frame. */
  let clip: FilmThreadEvidence["clip"] = null;
  let bridge: FilmThreadEvidence["bridge"] = null;
  if (shot.clip) {
    const motionNow = typeof shot.motionPrompt === "string" ? { sha256: sha256Text(shot.motionPrompt), from: "the shot's motion words now" } : null;
    const run = await readRun(context.runs, shot.clipRunId ?? null, motionNow);
    const facts = run && isArrivalPackage(run.evidence.packageId) ? readBridgeReceiptFacts(run.evidence.runId) : null;
    let start: FilmThreadWitness | null = null;
    if (facts?.bridge) {
      start = { sha256: facts.openingSha256, from: "the clip's receipt input the executed graph loaded as its start frame (by link)" };
    } else if (run) {
      const referenceSlot = slotsOf(run.receipt).find((slot) => slot.name === "referenceImage");
      const graph = object(latestPayload(run.receipt, "executed-graph")?.graph);
      const loaded = referenceSlot ? atPath(graph, referenceSlot.path) : undefined;
      const want = typeof loaded === "string" ? loadImageRef(loaded) : null;
      const match = want ? run.inputFiles.find((file) => file.ref?.filename === want.filename && (file.ref?.subfolder ?? "") === want.subfolder) : null;
      if (match) start = { sha256: match.sha256, from: "the clip's receipt input its referenceImage slot loaded" };
      else if (run.inputFiles.length === 1) start = { sha256: run.inputFiles[0].sha256, from: "the clip's one receipt input" };
      else start = { sha256: null, from: "the clip's receipt (no input it names is the start frame)" };
    }
    clip = {
      url: labMediaUrl(shot.clip),
      namedRunId: shot.clipRunId ?? null,
      rehash: await filmThreadFileSha256(refToPath(shot.clip)),
      run: run?.evidence ?? null,
      startSha256: start,
      bridge: Boolean(facts?.bridge),
    };
    if (facts?.bridge) {
      const landingFile = facts.frames.landing ? refToPath(loadImageRef(facts.frames.landing)) : null;
      const landingNow = landingFile ? await filmThreadFileSha256(landingFile) : null;
      const measured = facts.measurement && facts.measurement.outputSha256 === facts.outputSha256 ? facts.measurement.inputs.landing.sha256 : null;
      const endFrame: FilmThreadWitness = landingNow
        ? { sha256: landingNow, from: "the end frame the executed graph loaded, re-hashed now" }
        : measured
          ? { sha256: measured, from: "the end frame the executed graph loaded, hashed when its arrival map was measured" }
          : { sha256: null, from: "the end frame the executed graph loaded is not on this host and no arrival map has hashed it" };
      const landingShotId = facts.endSource?.shotId ?? shot.clipLanding?.shotId ?? cuts[cutIndex + 1]?.shot.id ?? null;
      const landingShot = landingShotId ? context.shots.get(landingShotId) ?? null : null;
      bridge = { endFrame, landing: landingShot ? await stillEvidence(context, landingShot.keyframeRunId ?? null, endFrame.sha256, landingShot, 1) : null };
    }
  }

  /* The still whose bytes the clip consumed, and what made it. */
  const still = shot.clip || shot.keyframeRunId ? await stillEvidence(context, shot.keyframeRunId ?? null, clip?.startSha256?.sha256 ?? null, shot, 4) : null;
  if (bridge?.landing && still?.run) {
    /* The landing edit's source is the clip's own opening: say so rather than follow it twice. */
    bridge = { ...bridge, landing: { ...bridge.landing, inputs: bridge.landing.inputs.map((input) => (input.producer?.run?.runId === still.run!.runId ? { ...input, sameAs: "still", producer: { ...input.producer, inputs: [] } } : input)) } };
  }

  const planRead = readPlan(context, shot);
  const words = wordsParagraphs(project);
  const sources: FilmSpanSource[] = [
    ...words.map((paragraph) => ({ id: paragraph.id, label: paragraph.label, order: FILM_THREAD_ORDER.words, texts: [paragraph.text] })),
    ...planRead.sources,
    ...(await codeSources()),
  ];
  return {
    projectId: project.id,
    shot: { id: shot.id, index: shot.index, number: shotNumber(shot, project.shots), label: shot.label, fps: shot.fps > 0 ? shot.fps : project.fps > 0 ? project.fps : 24 },
    cut: cut ? { start: cut.start, end: cut.end, placedBy: cut.placedBy } : null,
    t: t !== null && cut ? Math.min(cut.end, Math.max(cut.start, t)) : null,
    clip,
    bridge,
    still,
    plan: planRead.plan,
    sources,
    words: {
      shaNow: planningDigestSha(planningWordsDigest(project)),
      recorded: planRead.wordsRecorded,
      recordedBy: planRead.wordsRecordedBy,
      paragraphs: words,
    },
  };
}

export async function filmThreadView(projectId: string, shotId: string, t: number | null): Promise<FilmThreadView | { error: string; status: number }> {
  const evidence = await filmThreadEvidence(projectId, shotId, t);
  if ("error" in evidence) return evidence;
  return composeFilmThread(evidence);
}
