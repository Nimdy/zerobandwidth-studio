import "server-only";

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { BRAIN_CRITIC_URL, BrainError, brainChatResult, brainHealth, type BrainRole } from "@/lib/brain/client";
import { readerAborted, readerFailureCode, readerRefused, readerTimedOut, readerUnreachable } from "@/lib/brain/reader-failure";
import { vlmFetch } from "@/lib/brain/vlm-gate";
import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import { probeLabVideo } from "@/lib/lab/lab-media-server";
import { insertLabTextRun, type LabTextRunRecord } from "@/lib/lab/lab-text-store";
import {
  LAB_DESCRIBE_CLIP_FRAMES_DEFAULT,
  LAB_DESCRIBE_CLIP_FRAMES_MAX,
  LAB_TEXT_INPUT_MAX_CHARS,
  LAB_TEXT_INSTRUCTION_MAX_CHARS,
  LAB_TEXT_MAX_TOKENS,
  LAB_TEXT_TASKS,
  labPromptPreset,
  type LabTextEngine,
  type LabTextTask,
} from "@/lib/lab/prompt-presets";

const execFileP = promisify(execFile);

/**
 * THE PROMPT TAB'S ONE CALL: rewrite the artist's words, or describe a picture
 * or a clip's frames, on the CPU brains, and record exactly what was asked
 * and what came back.
 *
 * NO GPU WORK AND NO BINDING. The 4B brain (:8090) and the 35B planner (:8092)
 * are reached through lib/brain/client (its token budget, its roles); the
 * vision model (:8091) is asked directly, because the brain client's messages
 * cannot carry a picture. Nothing here creates a Run, takes the GPU lock or
 * touches the worker, and nothing any Lab admission imports reads what this
 * writes: the answer goes back to the page, which puts it in a box.
 *
 * THE PLANNER IS NEVER STARTED HERE and nothing falls back silently: when it
 * is not loaded (the guardian releases it for every still and clip) the call
 * is refused in the brain client's own words, and the page offers the 4B.
 */

export class LabPromptError extends Error {
  readonly status: number;
  /**
   * What a vision answer said before it stopped short (its budget ran out, or the stream broke off), and why. Never the
   * answer. The Word test's reader keeps it on its failed record as evidence (2026-11-22: five clip readings ran out of
   * their 600-token budget and nothing showed what they had written); the Prompt tab's record does not, because its
   * readers take a record's output as an answer.
   */
  readonly partial: { readonly text: string; readonly finishReason: string | null } | null;
  constructor(message: string, status = 400, partial: LabPromptError["partial"] = null, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "LabPromptError";
    this.status = status;
    this.partial = partial;
  }
}

export type LabTextInput =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "image"; readonly sha256: string }
  | { readonly kind: "clip"; readonly sha256: string; readonly frames: number };

export interface LabTextRequest {
  readonly task: LabTextTask;
  readonly presetId: string;
  readonly presetVersion: number;
  /** The instruction as the artist left it: the preset's words or an edit of them, sent verbatim. */
  readonly instruction: string;
  readonly engine: LabTextEngine;
  readonly input: LabTextInput;
  readonly temperature: number;
  readonly maxTokens: number;
  readonly seed: number;
}

const REQUEST_KEYS = ["task", "presetId", "presetVersion", "instruction", "engine", "input", "temperature", "maxTokens", "seed"];
const SHA256 = /^[a-f0-9]{64}$/;

function invalid(message: string): never {
  throw new LabPromptError(message, 400);
}

export function parseLabTextRequest(value: unknown): LabTextRequest {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) invalid("The Prompt request must be a JSON object.");
  const unexpected = Object.keys(body).filter((key) => !REQUEST_KEYS.includes(key));
  if (unexpected.length) invalid(`The Prompt tab has no field for ${unexpected.join(", ")}.`);
  const task = LAB_TEXT_TASKS.find((entry) => entry.id === body.task);
  if (!task) invalid("task is rewrite, describe-image or describe-clip.");
  const preset = labPromptPreset(body.presetId, body.presetVersion);
  if (!preset || preset.task !== task.id) invalid("That instruction preset (and version) does not exist for this task.");
  if (typeof body.instruction !== "string" || body.instruction.trim().length === 0) invalid("The instruction is empty; the model would be asked nothing.");
  if (body.instruction.length > LAB_TEXT_INSTRUCTION_MAX_CHARS) invalid(`The instruction is limited to ${LAB_TEXT_INSTRUCTION_MAX_CHARS} characters.`);
  if (!task.engines.includes(body.engine as LabTextEngine)) invalid(`${task.label} runs on ${task.engines.join(" or ")}.`);
  const input = body.input !== null && typeof body.input === "object" && !Array.isArray(body.input) ? body.input as Record<string, unknown> : null;
  if (!input) invalid("input is required.");
  let parsedInput: LabTextInput;
  if (task.id === "rewrite") {
    if (input.kind !== "text" || typeof input.text !== "string" || Object.keys(input).length !== 2) invalid("A rewrite takes { kind: \"text\", text }.");
    if (input.text.trim().length === 0) invalid("There are no words to rewrite.");
    if (input.text.length > LAB_TEXT_INPUT_MAX_CHARS) invalid(`The words are limited to ${LAB_TEXT_INPUT_MAX_CHARS} characters.`);
    parsedInput = { kind: "text", text: input.text };
  } else if (task.id === "describe-image") {
    if (input.kind !== "image" || typeof input.sha256 !== "string" || !SHA256.test(input.sha256) || Object.keys(input).length !== 2) invalid("A description takes { kind: \"image\", sha256 } from the Lab input store.");
    parsedInput = { kind: "image", sha256: input.sha256 };
  } else {
    const frames = input.frames === undefined ? LAB_DESCRIBE_CLIP_FRAMES_DEFAULT : input.frames;
    if (input.kind !== "clip" || typeof input.sha256 !== "string" || !SHA256.test(input.sha256)
      || !Number.isSafeInteger(frames) || (frames as number) < 2 || (frames as number) > LAB_DESCRIBE_CLIP_FRAMES_MAX
      || Object.keys(input).some((key) => !["kind", "sha256", "frames"].includes(key))) {
      invalid(`A clip description takes { kind: "clip", sha256, frames } with 2 to ${LAB_DESCRIBE_CLIP_FRAMES_MAX} frames.`);
    }
    parsedInput = { kind: "clip", sha256: input.sha256, frames: frames as number };
  }
  if (typeof body.temperature !== "number" || !Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2) invalid("temperature is 0 to 2.");
  if (!Number.isSafeInteger(body.maxTokens) || (body.maxTokens as number) < 16 || (body.maxTokens as number) > LAB_TEXT_MAX_TOKENS) invalid(`maxTokens is 16 to ${LAB_TEXT_MAX_TOKENS}.`);
  if (!Number.isSafeInteger(body.seed) || (body.seed as number) < 0 || (body.seed as number) > 2_147_483_647) invalid("seed is a whole number.");
  return {
    task: task.id,
    presetId: preset.id,
    presetVersion: preset.version,
    instruction: body.instruction,
    engine: body.engine as LabTextEngine,
    input: parsedInput,
    temperature: body.temperature,
    maxTokens: body.maxTokens as number,
    seed: body.seed as number,
  };
}

export interface LabVisionAnswer {
  readonly text: string;
  readonly model: string | null;
  readonly finishReason: string | null;
}

export interface LabPromptDependencies {
  brain: typeof brainChatResult;
  vision: (input: { readonly instruction: string; readonly images: readonly Buffer[]; readonly temperature: number; readonly maxTokens: number; readonly seed: number }) => Promise<LabVisionAnswer>;
  resolveInput: typeof resolveLabInput;
  sampleFrames: (file: string, count: number) => Promise<{ readonly images: readonly Buffer[]; readonly seconds: readonly number[] }>;
  record: typeof insertLabTextRun;
  now(): Date;
  newId(): string;
}

/** A picture as the vision model receives it: PNG, at most 1024 px on its longer side. (The Word test's reading sends its cells the same way.) */
export async function visionPicture(bytes: Buffer | string): Promise<Buffer> {
  return sharp(bytes).rotate().resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

/** Evenly spaced frames from first to last, by time, as PNGs. */
export async function sampleClipFrames(file: string, count: number): Promise<{ images: Buffer[]; seconds: number[] }> {
  const probe = await probeLabVideo(file);
  const duration = probe.fps > 0 ? probe.frames / probe.fps : 0;
  if (!(duration > 0)) throw new LabPromptError("The clip's length could not be read.", 409);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lab-describe-"));
  try {
    const seconds = Array.from({ length: count }, (_, index) => Number(((duration - 1 / Math.max(1, probe.fps)) * index / Math.max(1, count - 1)).toFixed(3)));
    const images: Buffer[] = [];
    for (const [index, at] of seconds.entries()) {
      const out = path.join(directory, `frame-${index}.png`);
      await execFileP(await resolveFfmpeg(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-ss", String(at), "-i", file, "-frames:v", "1", "-y", out], { timeout: 120_000 });
      images.push(await visionPicture(await fs.readFile(out)));
    }
    return { images, seconds };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

/** How long one vision call may take, from the moment it is asked, including its wait in the vision gate. */
export const LAB_VISION_WAIT_MS = 15 * 60 * 1000;

function spoken(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60), rest = seconds % 60;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

/**
 * WHY THE VISION MODEL DID NOT ANSWER, FROM THE CAUSE (2026-11-22). Every fetch failure used to be "not running": a Word
 * test reading whose 15-minute limit ran out while it waited in the vision gate behind seven other ladders was told to
 * start a model that was up. The cause chain is read the way the movie review reads it (lib/brain/reader-failure.ts):
 *  - a wait that ran out (the call's own limit, or undici's) or a stopped request: 504, with how long it waited and how
 *    much of that was in line behind other vision requests in this app. The model is not known to be down;
 *  - nothing listening, or the connection reset: 503, "not running", the one case that says it is not running;
 *  - any other unreachable shape (the server closing the connection during the request): 503, said as that;
 *  - anything else: 502, with the cause's own words.
 */
export function labVisionFailure(cause: unknown, timing: { readonly askedAt: number; readonly admittedAt: number | null; readonly endedAt: number; readonly limitMs: number }): LabPromptError {
  const code = readerFailureCode(cause);
  const waited = timing.endedAt - timing.askedAt;
  const inLine = "in line behind other vision requests in this app";
  if (readerTimedOut(cause) || readerAborted(cause)) {
    const ended = readerAborted(cause) ? "was stopped" : code === "TimeoutError" ? `ran out of its ${spoken(timing.limitMs)} limit` : `ran out of Node's own wait for the answer (${code ?? "a timeout"})`;
    if (timing.admittedAt === null) {
      return new LabPromptError(`The vision model was not asked: the request ${ended} while it waited ${spoken(waited)} ${inLine}. It is not known to be down; ask again once those have finished.`, 504, null, cause);
    }
    const queued = timing.admittedAt - timing.askedAt;
    return new LabPromptError(`The vision model did not answer: the request ${ended} after ${spoken(waited)}${queued >= 1000 ? `, ${spoken(queued)} of it ${inLine}` : ""}. It is not known to be down.`, 504, null, cause);
  }
  if (readerRefused(cause)) {
    return new LabPromptError(`The vision model is not running at ${BRAIN_CRITIC_URL}${code ? ` (${code})` : ""}. Start it with brain/vlm-server.sh.`, 503, null, cause);
  }
  if (readerUnreachable(cause)) {
    return new LabPromptError(`The vision model at ${BRAIN_CRITIC_URL} stopped answering during the request (${code ?? "its answer broke off"}) after ${spoken(waited)}: it may have stopped. If the System page shows it down, start it with brain/vlm-server.sh.`, 503, null, cause);
  }
  const words = cause instanceof Error ? cause.message : String(cause);
  return new LabPromptError(`The vision model could not be asked: ${words}${code && !words.includes(code) ? ` (${code})` : ""}.`, 502, null, cause);
}

/** One vision call to :8091, streamed (a long CPU prefill must not outlive Node's 300 s header wait). */
export async function askVision(
  input: { readonly instruction: string; readonly images: readonly Buffer[]; readonly temperature: number; readonly maxTokens: number; readonly seed: number },
  options: { readonly waitMs?: number } = {},
): Promise<LabVisionAnswer> {
  const limitMs = options.waitMs ?? LAB_VISION_WAIT_MS;
  const askedAt = Date.now();
  const signal = AbortSignal.timeout(limitMs);
  /* When the gate let this request through with its limit still running: a request whose limit ran out in line is never sent. */
  const gate: { admittedAt: number | null } = { admittedAt: null };
  let response: Response;
  try {
    response = await vlmFetch(`${BRAIN_CRITIC_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      cache: "no-store",
      body: JSON.stringify({
        messages: [{
          role: "user",
          content: [
            ...input.images.map((image) => ({ type: "image_url", image_url: { url: `data:image/png;base64,${image.toString("base64")}` } })),
            { type: "text", text: input.instruction },
          ],
        }],
        temperature: input.temperature,
        max_tokens: input.maxTokens,
        seed: input.seed,
        stream: true,
      }),
    }, { admitted: () => { if (!signal.aborted) gate.admittedAt = Date.now(); } });
  } catch (cause) {
    throw labVisionFailure(cause, { askedAt, admittedAt: gate.admittedAt, endedAt: Date.now(), limitMs });
  }
  if (!response.ok) throw new LabPromptError(`The vision model answered ${response.status}: ${(await response.text()).slice(0, 400)}`, 502);
  const raw = await response.text();
  let text = "";
  let finishReason: string | null = null;
  let model: string | null = null;
  let done = false;
  for (const line of raw.split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data) continue;
    if (data === "[DONE]") { done = true; continue; }
    const chunk = JSON.parse(data) as { model?: string; choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[]; error?: { message?: string } };
    if (chunk.error) throw new LabPromptError(`The vision model failed: ${chunk.error.message ?? "unknown error"}`, 502);
    model = chunk.model ?? model;
    text += chunk.choices?.[0]?.delta?.content ?? "";
    finishReason = chunk.choices?.[0]?.finish_reason ?? finishReason;
  }
  if (!done || finishReason === "length") {
    throw new LabPromptError(finishReason === "length"
      ? `The vision model ran out of its ${input.maxTokens}-token budget before finishing; its partial answer was not used.`
      : "The vision model's answer broke off; its partial answer was not used.", 502, text ? { text, finishReason } : null);
  }
  if (!text.trim()) throw new LabPromptError("The vision model returned nothing.", 502);
  return { text, model, finishReason };
}

const DEFAULTS: LabPromptDependencies = {
  brain: brainChatResult,
  vision: askVision,
  resolveInput: resolveLabInput,
  sampleFrames: sampleClipFrames,
  record: insertLabTextRun,
  now: () => new Date(),
  newId: () => randomUUID(),
};

function endpointOf(engine: LabTextEngine): string {
  return engine === "vlm" ? BRAIN_CRITIC_URL : engine === "planner" ? (process.env.BRAIN_PLANNER_URL ?? "http://127.0.0.1:8092") : (process.env.BRAIN_URL ?? "http://127.0.0.1:8090");
}

/**
 * Run one request and RECORD it, answered or refused. Returns the record; an
 * engine that is down or cut short is a failed record carrying its own words.
 */
export async function runLabText(request: LabTextRequest, overrides: Partial<LabPromptDependencies> = {}): Promise<LabTextRunRecord> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const started = dependencies.now();
  const params = { temperature: request.temperature, maxTokens: request.maxTokens, seed: request.seed, ...(request.engine === "planner" ? { thinking: false } : {}) };
  let inputRecord: Record<string, unknown> = request.input.kind === "text"
    ? { kind: "text", text: request.input.text, sha256: sha256Hex(request.input.text) }
    : { ...request.input };
  let answer: { text: string; model: string | null; finishReason: string | null; reasoning: string | null } | null = null;
  let error: string | null = null;
  try {
    if (request.input.kind === "text") {
      const result = await dependencies.brain(
        [{ role: "system", content: request.instruction }, { role: "user", content: request.input.text }],
        { role: request.engine as BrainRole, temperature: request.temperature, maxTokens: request.maxTokens, seed: request.seed, ...(request.engine === "planner" ? { thinking: false } : {}) },
      );
      if (result.truncated) throw new LabPromptError(`The answer was cut short (${result.truncated}); it was not used.`, 502);
      answer = { text: result.text, model: result.model, finishReason: result.finishReason, reasoning: result.reasoning };
    } else {
      const stored = await dependencies.resolveInput(request.input.sha256);
      const want = request.input.kind === "image" ? "image" : "video";
      if (!stored) throw new LabPromptError(`${request.input.sha256.slice(0, 12)} is not in the Lab input store; add it again.`, 409);
      if (stored.mediaKind !== want) throw new LabPromptError(`That input is a ${stored.mediaKind === "video" ? "clip" : "picture"}; this task describes a ${want === "video" ? "clip" : "picture"}.`, 409);
      let images: readonly Buffer[];
      if (request.input.kind === "image") {
        images = [await visionPicture(stored.path)];
      } else {
        const sampled = await dependencies.sampleFrames(stored.path, request.input.frames);
        images = sampled.images;
        inputRecord = { ...inputRecord, seconds: sampled.seconds };
      }
      const result = await dependencies.vision({ instruction: request.instruction, images, temperature: request.temperature, maxTokens: request.maxTokens, seed: request.seed });
      answer = { text: result.text, model: result.model, finishReason: result.finishReason, reasoning: null };
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    if (!(cause instanceof LabPromptError) && !(cause instanceof BrainError)) error = `The call failed: ${error}`;
  }
  return dependencies.record({
    textRunId: dependencies.newId(),
    task: request.task,
    presetId: request.presetId,
    presetVersion: request.presetVersion,
    instruction: request.instruction,
    instructionSha256: sha256Hex(request.instruction),
    engineRole: request.engine,
    endpoint: endpointOf(request.engine),
    model: answer?.model ?? null,
    params,
    input: inputRecord,
    status: answer ? "succeeded" : "failed",
    output: answer?.text ?? null,
    reasoning: answer?.reasoning ?? null,
    finishReason: answer?.finishReason ?? null,
    error,
    durationMs: dependencies.now().getTime() - started.getTime(),
    createdAt: started.toISOString(),
  });
}

/** Which engines answer right now: a health read of each CPU service, nothing started. */
export async function labTextEngineHealth(): Promise<Readonly<Record<LabTextEngine, boolean>>> {
  const [chat, planner, vlm] = await Promise.all([brainHealth(800, "chat"), brainHealth(800, "planner"), brainHealth(800, "critic")]);
  return { chat, planner, vlm };
}
