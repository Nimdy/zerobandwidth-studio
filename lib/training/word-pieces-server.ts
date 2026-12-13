import "server-only";

import fs from "node:fs";
import type { FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cockpitPythonBin, cockpitPythonExists, execCockpitPython } from "@/lib/server/cockpit-python";
import { readSafetensorsHeader } from "@/lib/adapters/safetensors-header";
import { FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST } from "@/lib/comfy/flux2-klein-4b";
import { comfyModelsDir } from "@/lib/training/trainer-backends";
import { ltxTextEncoderPath } from "@/lib/training/trigger-check-server";
import {
  WordPiecesCoverageError,
  comfyPreprocessNotes,
  readWordPieces,
  type LibraryAdapter,
  type TokenizerFileHash,
  type WordPiece,
  type WordPiecesAnswer,
  type WordTokenizer,
} from "@/lib/projects/word-pieces";
import type { WordRiskKind } from "@/lib/projects/word-risks";

/**
 * THE WORD CHECK'S PIECES, SERVER SIDE (issue #276, part 1, 2026-11-23). Asks `lib/qa/trigger_tokens.py` how the
 * encoder each kind of words goes to splits them, and maps the pieces onto the words (lib/projects/word-pieces.ts).
 *
 *  - Clip words go to LTX 2.5. The script reads the Gemma tokenizer out of the same text-encoder file the trigger check
 *    reads (`ltxTextEncoderPath`), header and tokenizer tensor only, with the cockpit interpreter, as the trigger check
 *    runs it.
 *  - Still words go to the FLUX.2 klein lanes, whose encoder (qwen_3_4b.safetensors) carries no tokenizer. ComfyUI
 *    builds theirs from its own checkout with transformers' Qwen2Tokenizer, so the script runs in ComfyUI's OWN
 *    interpreter (`$COMFY_DIR/venv/bin/python`, the one start-comfy.sh runs), reads KleinTokenizer's template and
 *    folder out of ComfyUI's source, and builds the tokenizer with that class from that folder. If that interpreter or
 *    source is not here, still words are NOT tokenized, and the answer says so: they are never shown with LTX's pieces.
 *
 * A read. CPU only (the card is hidden from both interpreters), offline (no hub lookup), no bytecode written, nothing
 * stored on disk, no weights read. The words are bounded at 6,000 characters by the request and by the script; each
 * read is killed (SIGKILL) after 30 seconds; one runs at a time, at most two more wait their turn, and past that the
 * answer is "busy". A reading that maps onto its words is kept in memory for fifteen minutes (at most sixteen), keyed by
 * the kind, the words, and the tokenizer's source files as they stand on disk (path, size, time), so asking again about
 * the same words starts no interpreter. Every refusal is a fixed sentence: what failed goes to the server log, never to
 * the answer.
 */

const SCRIPT = ["lib", "qa", "trigger_tokens.py"];
const TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 4 * 1024 * 1024;
/** In the queue at once, the running read included: one reads, two wait. */
const MAX_IN_QUEUE = 3;
const MAX_PIECES = 20_000;
const CACHE_ENTRIES = 16;
const CACHE_MS = 15 * 60_000;

export type WordPiecesRunner = (args: readonly string[], stdin: string) => Promise<{ readonly stdout: string }>;

export interface WordPiecesDependencies {
  readonly modelsDir?: string;
  readonly comfyDir?: string;
  /** Runs the script with the cockpit interpreter (clip words). */
  readonly runCockpit?: WordPiecesRunner;
  /** Runs the script with ComfyUI's own interpreter (still words). */
  readonly runComfy?: WordPiecesRunner;
  /** The real runners' kill time (tests); never longer than 30 seconds. */
  readonly timeoutMs?: number;
}

/** The fixed sentences a read that cannot answer gives, by kind. */
export const WORD_PIECES_REFUSALS = Object.freeze({
  motion: Object.freeze({
    "no-encoder": "LTX's text encoder is not on this machine, so the clip words' pieces cannot be read.",
    "no-interpreter": "The cockpit's Python is not on this machine, so the clip words' pieces cannot be read.",
    "no-tokenizer": "LTX's text encoder carries no tokenizer, so the clip words' pieces cannot be read.",
    unreadable: "LTX's tokenizer could not be read, so the clip words' pieces are not shown.",
  }),
  still: Object.freeze({
    "no-interpreter": "ComfyUI's own interpreter is not on this machine, so still words are not tokenized here: their tokenizer is built inside ComfyUI, not read from the encoder file.",
    "no-comfy-source": "ComfyUI's klein tokenizer source is not on this machine, so still words are not tokenized here.",
    "comfy-shape": "ComfyUI's klein tokenizer is not built the way this check reads it, so still words are not tokenized here.",
    "no-transformers": "ComfyUI's interpreter has no transformers library, so still words are not tokenized here.",
    "no-tokenizer": "ComfyUI's klein tokenizer folder is missing, so still words are not tokenized here.",
    unreadable: "The klein tokenizer could not be read, so still words are not tokenized here.",
  }),
  "too-long": "The words are longer than the tokenizer check reads (6,000 characters).",
  busy: "The tokenizer is reading other words; check again in a moment.",
  coverage: "The tokenizer's pieces did not map back onto the words, so they are not shown.",
});

type RefusalCode = "no-encoder" | "no-interpreter" | "no-tokenizer" | "unreadable" | "no-comfy-source" | "comfy-shape" | "no-transformers";

function refused(kind: WordRiskKind, code: RefusalCode | "too-long" | "busy" | "coverage"): WordPiecesAnswer {
  if (code === "too-long" || code === "busy" || code === "coverage") return { kind, available: false, reason: WORD_PIECES_REFUSALS[code] };
  const table = WORD_PIECES_REFUSALS[kind] as Readonly<Record<string, string>>;
  return { kind, available: false, reason: table[code] ?? table.unreadable };
}

export function comfyRoot(): string {
  return process.env.COMFY_DIR?.trim() || path.join(os.homedir(), "ComfyUI");
}

/** ComfyUI's own interpreter: the venv start-comfy.sh activates. */
export function comfyInterpreter(root: string = comfyRoot()): string {
  return path.join(root, "venv", "bin", "python");
}

/* Both run through the CPU-interpreter owner (lib/server/cockpit-python.ts): niced, bounded, killed on time, the card hidden. */
function cockpitRunner(timeout: number): WordPiecesRunner {
  return (args, stdin) => execCockpitPython(["-I", "-B", ...args], { stdin: Buffer.from(stdin, "utf8"), timeout, maxBuffer: MAX_OUTPUT, niceness: 10, killSignal: "SIGKILL" });
}

function comfyRunner(root: string, timeout: number): WordPiecesRunner {
  /* Importing transformers imports ComfyUI's CUDA torch, so the hidden card is load-bearing here; the hub is never asked. */
  return (args, stdin) => execCockpitPython(["-I", "-B", ...args], {
    interpreter: comfyInterpreter(root),
    env: { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" },
    stdin: Buffer.from(stdin, "utf8"), timeout, maxBuffer: MAX_OUTPUT, niceness: 10, killSignal: "SIGKILL",
  });
}

let tail: Promise<void> = Promise.resolve();
let waiting = 0;

/** One tokenizer read at a time (each loads a tokenizer, a still's ComfyUI's torch too), and at most two more waiting. */
async function oneAtATime<T>(work: () => Promise<T>): Promise<T | null> {
  if (waiting >= MAX_IN_QUEUE) return null;
  waiting += 1;
  const previous = tail;
  let release: () => void = () => {};
  tail = new Promise<void>((resolve) => { release = resolve; });
  try {
    await previous;
    return await work();
  } finally {
    waiting -= 1;
    release();
  }
}

/* Readings that mapped onto their words, newest last. */
const readings = new Map<string, { readonly at: number; readonly answer: ScriptAnswer }>();

/** The tokenizer's source as it stands on disk: a changed file, or another interpreter, is another key. */
function sourceStamp(files: readonly string[]): string {
  return files.map((file) => {
    try {
      const stat = fs.statSync(file);
      return `${file}:${stat.size}:${stat.mtimeMs}`;
    } catch {
      return `${file}:absent`;
    }
  }).join("\0");
}

function keptReading(key: string): ScriptAnswer | null {
  const kept = readings.get(key);
  if (!kept) return null;
  if (Date.now() - kept.at > CACHE_MS) {
    readings.delete(key);
    return null;
  }
  return kept.answer;
}

function keepReading(key: string, answer: ScriptAnswer): void {
  readings.delete(key);
  readings.set(key, { at: Date.now(), answer });
  while (readings.size > CACHE_ENTRIES) readings.delete(readings.keys().next().value as string);
}

const SHA256 = /^[0-9a-f]{64}$/;
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isText = (value: unknown, max = 2_000): value is string => typeof value === "string" && value.length <= max;

interface ScriptAnswer {
  readonly identity: {
    readonly encoderFile: string | null;
    readonly files: readonly TokenizerFileHash[];
    readonly vocab: number;
    readonly library: string;
    readonly template: string | null;
    readonly folder: string | null;
    readonly comfyVersion: string | null;
    readonly source: { readonly file: string; readonly sha256: string } | null;
  };
  readonly pieces: readonly WordPiece[];
}

/** The script's last line, held to the shape it promises; anything else is a code, never its text. */
export function parseWordPiecesOutput(stdout: string): ScriptAnswer | { readonly code: string } {
  const line = stdout.trim().split("\n").pop() ?? "";
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(line) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { code: "unreadable" };
    body = parsed as Record<string, unknown>;
  } catch {
    return { code: "unreadable" };
  }
  if (body.ok !== true) return { code: typeof body.code === "string" && /^[a-z-]{1,40}$/.test(body.code) ? body.code : "unreadable" };
  const tokenizer = body.tokenizer as Record<string, unknown> | null;
  const pieces = body.pieces;
  if (!tokenizer || typeof tokenizer !== "object" || !Array.isArray(pieces) || pieces.length > MAX_PIECES) return { code: "unreadable" };
  const files = tokenizer.files;
  if (!Array.isArray(files) || !files.length || files.length > 16 || !isCount(tokenizer.vocab) || !isText(tokenizer.library, 200)) return { code: "unreadable" };
  for (const file of files as Record<string, unknown>[]) {
    if (!file || !isText(file.name, 200) || typeof file.sha256 !== "string" || !SHA256.test(file.sha256) || !isCount(file.bytes)) return { code: "unreadable" };
  }
  for (const piece of pieces as Record<string, unknown>[]) {
    if (!piece || !isText(piece.piece, 400) || !isText(piece.text, 400) || typeof piece.word !== "boolean" || !isCount(piece.id) || !isCount(piece.start) || !isCount(piece.end)) return { code: "unreadable" };
  }
  const optional = (value: unknown, max = 2_000) => (isText(value, max) ? value : null);
  const source = tokenizer.source as Record<string, unknown> | null | undefined;
  return {
    identity: {
      encoderFile: optional(tokenizer.encoderFile, 400),
      files: (files as TokenizerFileHash[]).map((file) => Object.freeze({ name: file.name, sha256: file.sha256, bytes: file.bytes })),
      vocab: tokenizer.vocab as number,
      library: tokenizer.library as string,
      template: optional(tokenizer.template),
      folder: optional(tokenizer.folder, 400),
      comfyVersion: optional(tokenizer.comfyVersion, 40),
      source: source && isText(source.file, 400) && typeof source.sha256 === "string" && SHA256.test(source.sha256) ? { file: source.file, sha256: source.sha256 } : null,
    },
    pieces: (pieces as WordPiece[]).map((piece) => Object.freeze({ piece: piece.piece, text: piece.text, word: piece.word, id: piece.id, start: piece.start, end: piece.end })),
  };
}

const KLEIN_ENCODER_LOCATOR = FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST.artifacts.find((artifact) => artifact.role === "text-encoder")?.locator ?? "text_encoders/qwen_3_4b.safetensors";
const KLEIN_ENCODER_FILE = path.basename(KLEIN_ENCODER_LOCATOR);

/**
 * Does the klein lanes' encoder file carry a tokenizer of its own? Read from its header (never its weights), so the
 * page says what this machine's file holds: null when the file is not here or has no readable header.
 */
export async function kleinEncoderCarriesTokenizer(modelsDir: string = comfyModelsDir()): Promise<boolean | null> {
  const file = path.join(modelsDir, KLEIN_ENCODER_LOCATOR);
  let handle: FileHandle | null = null;
  try {
    handle = await fs.promises.open(file, "r");
    const header = await readSafetensorsHeader(handle, (await handle.stat()).size, { maxHeaderBytes: 16 * 1024 * 1024 });
    return header.tensors.has("tokenizer_json");
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

function encoderTokenizerWords(carries: boolean | null): string {
  if (carries === null) return `${KLEIN_ENCODER_FILE} is not on this machine`;
  return carries
    ? `${KLEIN_ENCODER_FILE} carries a tokenizer_json tensor too, and ComfyUI's klein loader builds its tokenizer from the folder instead`
    : `${KLEIN_ENCODER_FILE} carries no tokenizer (its header, read here)`;
}

function describeTokenizer(kind: WordRiskKind, identity: ScriptAnswer["identity"], encoderCarries: boolean | null = null): WordTokenizer {
  if (kind === "motion") {
    const encoderFile = identity.encoderFile ?? "the LTX text encoder";
    return Object.freeze({
      model: "Gemma 4 12B, LTX 2.5's text encoder",
      lanes: "the LTX 2.5 clip lanes",
      encoderFile,
      readFrom: `the tokenizer_json tensor inside ${encoderFile} (its header and that tensor only, never the weights), as the trigger check reads it`,
      files: identity.files,
      vocab: identity.vocab,
      library: identity.library,
      reads: "as typed: CLIPTextEncode leaves the LTX tokenizer's template off",
    });
  }
  const comfy = identity.comfyVersion ? `ComfyUI ${identity.comfyVersion}` : "ComfyUI";
  return Object.freeze({
    model: "Qwen3-4B, the FLUX.2 klein lanes' text encoder",
    lanes: "the FLUX.2 klein 4B still lanes",
    encoderFile: KLEIN_ENCODER_FILE,
    readFrom: `${comfy}'s own ${identity.folder ?? "tokenizer folder"}, the folder its KleinTokenizer names (${identity.source ? `${identity.source.file}, sha256 ${identity.source.sha256.slice(0, 12)}` : "its source"}); ${encoderTokenizerWords(encoderCarries)}`,
    files: identity.files,
    vocab: identity.vocab,
    library: identity.library,
    reads: identity.template
      ? `inside KleinTokenizer's chat template, as ComfyUI reads them: ${JSON.stringify(identity.template).slice(1, -1).replace("{}", "{your words}")}`
      : "inside KleinTokenizer's chat template, as ComfyUI reads them",
  });
}

/**
 * How the encoder each kind of words goes to splits them: each word's pieces, where they stand, and the trigger check's
 * rule on each, with the library's names and adapter triggers marked. A read; see the module comment.
 */
export async function readWordPiecesFor(
  input: { readonly text: string; readonly kind: WordRiskKind; readonly libraryNames?: readonly string[]; readonly adapters?: readonly LibraryAdapter[] },
  dependencies: WordPiecesDependencies = {},
): Promise<WordPiecesAnswer> {
  const { text, kind } = input;
  if (text.length > 6_000) return refused(kind, "too-long");
  /* A kill time of 0 would mean none to execFile: only a positive one shorter than 30 s is taken. */
  const timeout = Number.isInteger(dependencies.timeoutMs) && (dependencies.timeoutMs as number) > 0 ? Math.min(dependencies.timeoutMs as number, TIMEOUT_MS) : TIMEOUT_MS;
  let args: string[];
  let run: WordPiecesRunner;
  let stamp: string;
  if (kind === "motion") {
    const encoder = ltxTextEncoderPath(dependencies.modelsDir ?? comfyModelsDir());
    if (!encoder) return refused(kind, "no-encoder");
    if (!dependencies.runCockpit && !cockpitPythonExists()) return refused(kind, "no-interpreter");
    args = [path.join(process.cwd(), ...SCRIPT), "--text", encoder];
    run = dependencies.runCockpit ?? cockpitRunner(timeout);
    stamp = sourceStamp([encoder, cockpitPythonBin()]);
  } else {
    /* Still words: ComfyUI's interpreter and source, never the LTX encoder. */
    const root = dependencies.comfyDir ?? comfyRoot();
    if (!dependencies.runComfy && !fs.existsSync(comfyInterpreter(root))) return refused(kind, "no-interpreter");
    if (!fs.existsSync(path.join(root, "comfy", "text_encoders", "flux.py"))) return refused(kind, "no-comfy-source");
    args = [path.join(process.cwd(), ...SCRIPT), "--text-klein", root];
    run = dependencies.runComfy ?? comfyRunner(root, timeout);
    stamp = sourceStamp([comfyInterpreter(root), path.join(root, "comfy", "text_encoders", "flux.py"), path.join(root, "comfyui_version.py")]);
  }
  const key = `${kind}\0${stamp}\0${text}`;
  const read = async (): Promise<ScriptAnswer | { readonly code: string }> => {
    let stdout = "";
    try {
      ({ stdout } = await run(args, JSON.stringify({ text })));
    } catch (error) {
      stdout = typeof (error as { stdout?: unknown })?.stdout === "string" ? (error as { stdout: string }).stdout : "";
      console.error(`Reading the ${kind} words' pieces failed`, error);
    }
    return parseWordPiecesOutput(stdout);
  };
  /* A kept reading answers at once; otherwise the read waits its turn, and looks again once it has it. */
  const parsed = keptReading(key) ?? await oneAtATime(async () => keptReading(key) ?? await read());
  if (parsed === null) return refused(kind, "busy");
  if ("code" in parsed) {
    if (parsed.code === "too-long") return refused(kind, "too-long");
    return refused(kind, parsed.code as RefusalCode);
  }
  const encoderCarries = kind === "still" ? await kleinEncoderCarriesTokenizer(dependencies.modelsDir ?? comfyModelsDir()) : null;
  try {
    const words = readWordPieces(text, parsed.pieces, { names: input.libraryNames, adapters: input.adapters });
    keepReading(key, parsed);
    return Object.freeze({
      kind, available: true as const, tokenizer: describeTokenizer(kind, parsed.identity, encoderCarries),
      pieces: Object.freeze(parsed.pieces), words: Object.freeze(words), notes: Object.freeze(comfyPreprocessNotes(text, kind)),
    });
  } catch (error) {
    if (!(error instanceof WordPiecesCoverageError)) throw error;
    console.error(`The ${kind} words' pieces did not cover the words`, error.message);
    return refused(kind, "coverage");
  }
}
