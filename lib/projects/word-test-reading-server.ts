import "server-only";

import { randomUUID } from "node:crypto";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { BRAIN_CRITIC_URL } from "@/lib/brain/client";
import { askVision, LabPromptError, sampleClipFrames, visionPicture } from "@/lib/lab/lab-prompt-server";
import { insertLabTextRun } from "@/lib/lab/lab-text-store";
import { readLabLadderView, type LabLadderView } from "@/lib/lab/lab-ladder-view";
import { isLabWordTest } from "@/lib/lab/lab-ladder-plan";
import { listLabWordReadings, recordLabWordReading } from "@/lib/lab/lab-word-readings-store";
import {
  labWordObjectsBeforeLoop,
  labWordObjectsFromAnswer,
  labWordTestComparison,
  type LabWordListBeforeLoop,
  type LabWordReading,
  type LabWordTestCell,
  type LabWordTestComparison,
} from "@/lib/lab/lab-word-test";
import { receiptSeed } from "@/lib/training/training-lineage-server";
import { withDirectHeavyGpu, type HeavyGpuAdmission } from "@/lib/projects/gpu-busy";
import { sceneBuilderVisionAvailable } from "@/lib/projects/scene-builder-vision";
import { directorQualityReaderReady, type DirectorQualityReaderReadiness } from "@/lib/qa/director-quality-review-server";

/**
 * READING A WORD TEST'S PICTURES (issue #241, Tier 2).
 *
 * Each finished cell is read on the CPU, one cell at a time, by the app's own picture reader, the vision model,
 * through the Lab Prompt tab's call (`askVision`, which passes the in-process gate every vision request takes,
 * lib/brain/vlm-gate.ts): it is asked, in the exact words below, to list what it sees in the still, or in a clip's
 * first, middle and last frames; the call is recorded in lab_text_runs like every other Lab reader call, with its
 * instruction's SHA-256, seed and answer. Its list counts the people ("person" once per person).
 *
 * Until 2026-12-06 each cell was also read by face_census.py, which counted faces with InsightFace; that instrument
 * was removed with InsightFace (§8dz). Readings made before then keep their face counts and the comparison still
 * shows them; a new reading records none.
 *
 * NO GPU, NO RUN, NO RENDER. Nothing here admits anything or touches the worker or the queue; the cells were rendered
 * by the ladder's own runner. The one exception is starting a reader that is down (`wordTestReaderReady`), which holds
 * the heavy-work slot for the start alone, as the movie review does. A reading is evidence: it is stored (lab_word_readings) for the Word test's view, and
 * nothing promotes it into the Word check's vocabulary. A failed reading keeps its error and is read again on the
 * next press; a cell already read, with any version of the reader's words, is not read again (a re-rendered cell is a
 * new Run, so it is read anew).
 *
 * It lives outside lib/lab because it calls the vision model and the QA interpreter, which no Lab admission path may
 * reach (tests/lab-prompt.test.mjs, tests/lab-purity.test.mjs).
 */

/*
 * THE READER'S WORDS, BY VERSION (`word-test-objects`). A reading is keyed by the SHA-256 of the exact words it was
 * asked with, so each version's words stay here, byte for byte, for as long as a reading of them can exist.
 *
 * v1 (2026-11-21): take 6's Word test was read with these. 11 of its 44 cells ran out of the 600-token budget, and the
 * answers kept since #251 show why: after 40 to 100 sound things the reader looped ("wooden fence rail joint | ... post
 * | ... board" over and over, "person's tear duct gland duct duct duct", "water reflection of water reflection of ..."),
 * at temperature 0, as it did on the place lists of MEASURED_REFERENCE §8dh.
 *
 * v2 (2026-11-22): v1 plus "Name each thing only once.", placed as §8dh's L5 placed it, right after the sentence that
 * says how each thing is written. On the place lists L5 looped on none of nine pictures, where the same question
 * without it looped on the jetty. The person sentence still follows it and still asks for "person" once per person.
 * UNMEASURED ON THE WORD TEST: whether v2 still writes "person" once per person, and how much it cuts the loops, is
 * known only once its first readings are opened against their pictures.
 */
const STILL_V1 = [
  "List every distinct thing you can see in this picture: each person, animal, object, piece of furniture, building, plant, light source, sign or piece of writing, and each part of the landscape.",
  "Write one short noun phrase per line, with no numbering, no sentences, and nothing you cannot see.",
  "Write \"person\" once for each person you can see, including anyone seen from behind, reflected, or only partly in the picture.",
];
const CLIP_V1 = [
  "These are the first, middle and last frames of one short clip.",
  "List every distinct thing you can see in any of them: each person, animal, object, piece of furniture, building, plant, light source, sign or piece of writing, and each part of the landscape.",
  "Write one short noun phrase per line, with no numbering, no sentences, and nothing you cannot see.",
  "Write \"person\" once for each different person you can see, including anyone seen from behind, reflected, or only partly in a frame.",
];
const NAME_ONCE = "Name each thing only once.";
const afterHowWritten = (sentences: readonly string[]) => {
  const at = sentences.findIndex((sentence) => sentence.startsWith("Write one short noun phrase per line"));
  return [...sentences.slice(0, at + 1), NAME_ONCE, ...sentences.slice(at + 1)];
};

export interface WordTestReaderVersion {
  readonly version: number;
  /** The exact words for a still, and for a clip's three frames. */
  readonly still: string;
  readonly clip: string;
}

/** Every version of the reader's words, oldest first. The last is the one new readings are asked with. */
export const WORD_TEST_READER_VERSIONS: readonly WordTestReaderVersion[] = Object.freeze([
  Object.freeze({ version: 1, still: STILL_V1.join(" "), clip: CLIP_V1.join(" ") }),
  Object.freeze({ version: 2, still: afterHowWritten(STILL_V1).join(" "), clip: afterHowWritten(CLIP_V1).join(" ") }),
]);
const CURRENT_READER = WORD_TEST_READER_VERSIONS[WORD_TEST_READER_VERSIONS.length - 1];

export const WORD_TEST_READER_PRESET = Object.freeze({ id: "word-test-objects", version: CURRENT_READER.version });

/** The reader's exact instruction for a still, in the current version. */
export const WORD_TEST_STILL_INSTRUCTION = CURRENT_READER.still;

/** The reader's exact instruction for a clip's three frames, in the current version. */
export const WORD_TEST_CLIP_INSTRUCTION = CURRENT_READER.clip;

/** Which version of the reader's words each instruction SHA-256 is, still and clip alike. */
export const WORD_TEST_READER_VERSION_BY_SHA: Readonly<Record<string, number>> = Object.freeze(Object.fromEntries(
  WORD_TEST_READER_VERSIONS.flatMap((entry) => [[sha256Hex(entry.still), entry.version], [sha256Hex(entry.clip), entry.version]]),
));

/**
 * A CELL READ WITH ANY VERSION OF THE READER'S WORDS IS READ (2026-11-22). Asking in new words gives every cell a new
 * SHA-256, and the unread filter is the Run and that SHA, so v2 would have made every cell of every Word test unread
 * again: an artist's finished ladder would offer "Read the pictures (44)" and spend hours of CPU reading what is
 * already read. So a cell with a successful reading under any version on record counts as read; a cell whose reading
 * failed (take 6's 11 cut-short cells among them) is read again, with the current words. Each side of a pair says which
 * version read it, and a pair read in different words says so, because the words can change the list.
 */
function readInstructionShas(mediaKind: string): ReadonlySet<string> {
  return new Set(WORD_TEST_READER_VERSIONS.map((entry) => sha256Hex(mediaKind === "video" ? entry.clip : entry.still)));
}

/** Sampling for the reader: greedy and seeded, so a reading again of the same pictures asks the same question the same way. */
export const WORD_TEST_READER_PARAMS = Object.freeze({ temperature: 0, maxTokens: 600, seed: 241 });
export const WORD_TEST_CLIP_FRAMES = 3;

export class WordTestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "WordTestError";
    this.status = status;
  }
}

export interface WordTestReadingDependencies {
  readView: (ladderId: string) => LabLadderView | null;
  readings: (ladderId: string) => readonly LabWordReading[];
  record: (reading: LabWordReading) => unknown;
  receiptSeed: (runId: string) => number | null;
  /** The output file of a finished Run. */
  outputPath: (ref: { filename: string; subfolder: string; type: string }) => string;
  vision: typeof askVision;
  picture: (file: string) => Promise<Buffer>;
  sampleFrames: (file: string, count: number) => Promise<{ readonly images: readonly Buffer[]; readonly seconds: readonly number[] }>;
  recordText: typeof insertLabTextRun;
  /** The reader made ready once a reading, before its first cell (`wordTestReaderReady`). */
  readerReady: () => Promise<DirectorQualityReaderReadiness>;
  now(): Date;
  newId(): string;
}

/**
 * THE READER IS STARTED IF IT IS DOWN (Four Seasons take 6's Word test, 2026-11-22): eight of its 46 cells were recorded
 * "The vision model is not running", and were read only after it had been started by hand and the reading pressed
 * again. A reader that answers is used as it is, holding nothing, exactly as before. One that does not is started once
 * a reading, the way the movie review starts it (`directorQualityReaderReady`: on the Spark only, Scene Builder's
 * host-memory gate, then the System service manager's start), inside a direct heavy-work reservation held for the start
 * alone: the reading after it is CPU-only, one cell at a time through the vision gate, as before. A reservation that is
 * refused (a render in flight) is not waited for; each cell records why the reader was not started.
 */
export async function wordTestReaderReady(overrides: Partial<WordTestReaderStart> = {}): Promise<DirectorQualityReaderReadiness> {
  const owner = { ...READER_START, ...overrides };
  try {
    if (await owner.available()) return { ok: true };
    const admitted = await owner.reserve(() => owner.start());
    return admitted.admitted ? admitted.value : { ok: false, error: `it is not running, and it was not started because the heavy-work slot is held (${admitted.reason})` };
  } catch (error) {
    return { ok: false, error: `it could not be started (${message(error)})` };
  }
}

/** What starting the reader reads; tests replace them. */
export interface WordTestReaderStart {
  /** The reader's health probe: it answers. */
  readonly available: () => Promise<boolean>;
  /** The heavy-work slot, held around the start alone, refused rather than waited for. */
  readonly reserve: (action: () => Promise<DirectorQualityReaderReadiness>) => Promise<HeavyGpuAdmission<DirectorQualityReaderReadiness>>;
  /** The movie review's start: on the Spark only, the host-memory gate, then the System service manager. */
  readonly start: () => Promise<DirectorQualityReaderReadiness>;
}
const READER_START: WordTestReaderStart = {
  available: sceneBuilderVisionAvailable,
  reserve: (action) => withDirectHeavyGpu("Word test reader start", () => action(), { ownerId: `word-test-reader:${randomUUID()}` }),
  start: () => directorQualityReaderReady(),
};

const DEFAULTS: WordTestReadingDependencies = {
  readView: readLabLadderView,
  readings: listLabWordReadings,
  record: recordLabWordReading,
  receiptSeed,
  outputPath: (ref) => refToPath(ref),
  vision: askVision,
  picture: (file) => visionPicture(file),
  sampleFrames: sampleClipFrames,
  recordText: insertLabTextRun,
  readerReady: wordTestReaderReady,
  now: () => new Date(),
  newId: () => randomUUID(),
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The Word test's cells as the comparison reads them, each with the seed its receipt bound. */
function wordTestCells(view: LabLadderView, seedOf: (runId: string) => number | null): LabWordTestCell[] {
  return view.cells.map((cell) => ({
    ordinal: cell.ordinal,
    arm: cell.arm,
    requestedSeed: cell.seed,
    runId: cell.run && !cell.run.purgedAt ? cell.run.runId : null,
    status: cell.run?.status ?? null,
    receiptSeed: cell.run && cell.run.status === "succeeded" && !cell.run.purgedAt ? seedOf(cell.run.runId) : null,
  }));
}

function wordTestView(ladderId: string, d: Pick<WordTestReadingDependencies, "readView">): LabLadderView {
  const view = d.readView(ladderId);
  if (!view) throw new WordTestError(`No ladder ${ladderId}.`, 404);
  if (!isLabWordTest(view.ladder.spec)) throw new WordTestError("This ladder is not a Word test: its arms change settings, not words.", 409);
  return view;
}

/* ------------------------------------------------------------- one cell */

/**
 * Read one finished cell: its picture (or a clip's first, middle and last frames) to the reader with the exact
 * instruction, and recorded. Never throws for a reader that is down: the reading is recorded failed, with the error, and read again on the next press. `readerDown` is why the
 * reading could not make the reader ready (`wordTestReaderReady`); the reader is then not asked.
 *
 * AN ANSWER THAT RAN OUT OF ITS BUDGET (2026-11-22) keeps what it listed before it began to loop
 * (`labWordObjectsBeforeLoop`): the reading is read, with those things, and marked cut; the reader's own record keeps
 * the whole partial answer, failed, with words saying where the loop was judged to begin. An answer with no usable
 * thing before its loop, or one that broke off for any other reason, is still a failed reading.
 */
export async function readWordTestCell(
  ladderId: string,
  run: { readonly runId: string; readonly output: { readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string }; readonly sha256: string; readonly mediaKind: string } },
  overrides: Partial<WordTestReadingDependencies> = {},
  readerDown: string | null = null,
): Promise<LabWordReading> {
  const d = { ...DEFAULTS, ...overrides };
  const clip = run.output.mediaKind === "video";
  const instruction = clip ? WORD_TEST_CLIP_INSTRUCTION : WORD_TEST_STILL_INSTRUCTION;
  const instructionSha256 = sha256Hex(instruction);
  const started = d.now();
  const file = d.outputPath({ filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" });
  let images: readonly Buffer[] = [];
  let frames: readonly number[] = [0];
  let objects: LabWordReading["objects"] = [];
  let textRunId: string | null = null;
  let cut = false;
  const errors: string[] = [];
  try {
    if (clip) {
      const sampled = await d.sampleFrames(file, WORD_TEST_CLIP_FRAMES);
      images = sampled.images;
      frames = sampled.seconds;
    } else {
      images = [await d.picture(file)];
    }
    /* The reader, recorded like every Lab reader call. */
    textRunId = d.newId();
    let answer: { text: string; model: string | null; finishReason: string | null } | null = null;
    let error: string | null = null;
    let partial: LabPromptError["partial"] = null;
    try {
      if (readerDown) throw new Error(`The vision model was not asked: ${readerDown}.`);
      answer = await d.vision({ instruction, images, ...WORD_TEST_READER_PARAMS });
      objects = labWordObjectsFromAnswer(answer.text);
    } catch (cause) {
      error = message(cause);
      if (cause instanceof LabPromptError) partial = cause.partial;
      /* An answer that ran out of its budget keeps what it listed before it looped (`labWordObjectsBeforeLoop`). */
      const before = partial?.finishReason === "length" ? labWordObjectsBeforeLoop(partial.text) : null;
      if (before && before.objects.length) {
        objects = before.objects;
        cut = true;
        error = wordTestCutWords(before);
      } else {
        errors.push(`the picture reader: ${error}`);
      }
    }
    d.recordText({
      textRunId,
      task: clip ? "describe-clip" : "describe-image",
      presetId: WORD_TEST_READER_PRESET.id,
      presetVersion: WORD_TEST_READER_PRESET.version,
      instruction,
      instructionSha256,
      engineRole: "vlm",
      endpoint: BRAIN_CRITIC_URL,
      model: answer?.model ?? null,
      params: { ...WORD_TEST_READER_PARAMS },
      input: { kind: clip ? "word-test-clip" : "word-test-still", ladderId, runId: run.runId, outputSha256: run.output.sha256, seconds: [...frames] },
      status: answer ? "succeeded" : "failed",
      output: answer?.text ?? partial?.text ?? null,
      reasoning: null,
      finishReason: answer?.finishReason ?? partial?.finishReason ?? null,
      error,
      durationMs: d.now().getTime() - started.getTime(),
      createdAt: started.toISOString(),
    });
  } catch (cause) {
    errors.push(message(cause));
  }
  const reading: LabWordReading = {
    ladderId,
    runId: run.runId,
    instructionSha256,
    outputSha256: run.output.sha256,
    status: errors.length ? "failed" : "read",
    objects,
    // No face count since 2026-12-06 (face_census.py went with InsightFace, §8dz); the reader counts the people.
    faces: images.map(() => null),
    frames,
    textRunId,
    error: errors.length ? errors.join("; ") : null,
    createdAt: d.now().toISOString(),
    cut: cut && !errors.length,
  };
  d.record(reading);
  return reading;
}

/**
 * The reader's record of an answer kept short of its loop: its own error words said "its partial answer was not used",
 * which is no longer true, so they say what was kept and where the loop was judged to begin.
 */
export function wordTestCutWords(before: LabWordListBeforeLoop): string {
  const budget = `The vision model ran out of its ${WORD_TEST_READER_PARAMS.maxTokens}-token budget before finishing`;
  const things = `${before.kept} thing${before.kept === 1 ? "" : "s"}`;
  if (!before.loop) return `${budget}, and no loop was found in its ${before.lines} complete lines. The Word test kept the ${things} listed on them; the unfinished last line was not used.`;
  const how = before.loop.why === "repeats-earlier" ? "began repeating earlier lines"
    : before.loop.why === "repeats-itself" ? "began repeating words inside a line"
    : before.loop.why === "too-long" ? "began writing lines longer than any thing"
    : "began listing a person without end";
  return `${budget}: it ${how} at line ${before.loop.line} of ${before.lines} (${JSON.stringify(before.loop.text.slice(0, 80))}). The Word test kept the ${things} listed before that line; nothing from it on was used.`;
}

/* ------------------------------------------------------ the whole ladder */

interface ReadingProgress {
  readonly total: number;
  readonly done: number;
  readonly current: string | null;
  readonly startedAt: string;
}

const READING_KEY = "__zerobandwidthWordTestReadings";
function inFlight(): Map<string, ReadingProgress> {
  const g = globalThis as typeof globalThis & { [READING_KEY]?: Map<string, ReadingProgress> };
  g[READING_KEY] ??= new Map();
  return g[READING_KEY];
}

/**
 * The finished cells still to read: no successful reading under any version of the words their kind is asked with
 * (`readInstructionShas`), so a failed reading is read again, with the current words.
 */
function unread(view: LabLadderView, readings: readonly LabWordReading[]) {
  const read = new Set(readings.filter((reading) => reading.status === "read").map((reading) => `${reading.runId}\0${reading.instructionSha256}`));
  const shas = { video: readInstructionShas("video"), image: readInstructionShas("image") };
  return view.cells
    .map((cell) => cell.run)
    .filter((run): run is NonNullable<typeof run> => !!run && run.status === "succeeded" && !run.purgedAt && !!run.output)
    .filter((run) => ![...(run.output!.mediaKind === "video" ? shas.video : shas.image)].some((sha) => read.has(`${run.runId}\0${sha}`)));
}

/**
 * READ THE PICTURES: every finished cell not yet read, one at a time, in this process. Returns at once with what it
 * will read; a second press while it reads changes nothing. A Next restart ends it, and the next press reads what is
 * left (each cell is recorded as it is read).
 */
export function startWordTestReading(ladderId: string, overrides: Partial<WordTestReadingDependencies> = {}): { readonly started: boolean; readonly pending: number; readonly promise: Promise<void> | null } {
  const d = { ...DEFAULTS, ...overrides };
  const view = wordTestView(ladderId, d);
  const running = inFlight().get(ladderId);
  if (running) return { started: false, pending: running.total - running.done, promise: null };
  const todo = unread(view, d.readings(ladderId));
  if (!todo.length) return { started: false, pending: 0, promise: null };
  const startedAt = d.now().toISOString();
  inFlight().set(ladderId, { total: todo.length, done: 0, current: todo[0].runId, startedAt });
  const promise = (async () => {
    try {
      const ready = await d.readerReady();
      const readerDown = ready.ok ? null : ready.error;
      for (const [index, run] of todo.entries()) {
        inFlight().set(ladderId, { total: todo.length, done: index, current: run.runId, startedAt });
        await readWordTestCell(ladderId, { runId: run.runId, output: run.output! }, d, readerDown);
      }
    } catch (error) {
      console.error(`[word-test] reading ${ladderId}:`, error);
    } finally {
      inFlight().delete(ladderId);
    }
  })();
  return { started: true, pending: todo.length, promise };
}

export interface WordTestView {
  readonly ladderId: string;
  readonly name: string;
  readonly state: string;
  /** The first words of the take, as the ladder's spec keeps them; each arm's exact words are in the comparison. */
  readonly baseLabel: string;
  /**
   * The words new readings are asked with (`preset`'s version), and every earlier version's, newest first, which older
   * readings may have been asked with; each side of the comparison names its version.
   */
  readonly instructions: { readonly still: string; readonly clip: string; readonly preset: typeof WORD_TEST_READER_PRESET; readonly earlier: readonly WordTestReaderVersion[] };
  readonly comparison: LabWordTestComparison;
  /** The finished cells' outputs, by Run, for the pictures side by side. */
  readonly outputs: Readonly<Record<string, { readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string }; readonly mediaKind: string }>>;
  readonly reading: ReadingProgress | null;
  readonly unread: number;
}

/** What the Word test's results read: the comparison, paired by receipt seed, with the reading's progress. A read. */
export function readWordTestView(ladderId: string, overrides: Partial<WordTestReadingDependencies> = {}): WordTestView {
  const d = { ...DEFAULTS, ...overrides };
  const view = wordTestView(ladderId, d);
  const readings = d.readings(ladderId);
  const cells = wordTestCells(view, d.receiptSeed);
  const outputs: Record<string, { ref: { filename: string; subfolder: string; type: string }; mediaKind: string }> = {};
  for (const cell of view.cells) {
    const run = cell.run;
    if (run?.status === "succeeded" && run.output && !run.purgedAt) {
      outputs[run.runId] = { ref: { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" }, mediaKind: run.output.mediaKind };
    }
  }
  return Object.freeze({
    ladderId,
    name: view.ladder.name,
    state: view.ladder.state,
    baseLabel: view.ladder.spec.bases[0]?.label ?? "",
    instructions: { still: WORD_TEST_STILL_INSTRUCTION, clip: WORD_TEST_CLIP_INSTRUCTION, preset: WORD_TEST_READER_PRESET, earlier: WORD_TEST_READER_VERSIONS.slice(0, -1).reverse() },
    comparison: labWordTestComparison(view.ladder.spec, cells, readings, WORD_TEST_READER_VERSION_BY_SHA),
    outputs,
    reading: inFlight().get(ladderId) ?? null,
    unread: unread(view, readings).length,
  });
}

export function wordTestErrorBody(error: unknown): { status: number; body: { error: string } } {
  if (error instanceof WordTestError) return { status: error.status, body: { error: error.message } };
  return { status: 500, body: { error: message(error) } };
}
