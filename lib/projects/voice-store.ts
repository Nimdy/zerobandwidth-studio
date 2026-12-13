import "server-only";
import { promises as fs } from "node:fs";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ComfyRef, Voice, VoiceRecipe } from "./types";
import { refToPath } from "../comfy/ffmpeg";

/**
 * Voice Library — per-character voice SAMPLES (the raw material of a virtual
 * artist's voice, epic #43). The owner uploads WAV takes once; they persist as
 * durable character assets: playable in the canvas, usable as lipsync driving
 * audio (phase 3), and later the TRAINING SET for a cloned voice (phase 4) —
 * the same dataset-is-truth doctrine as the identity LoRAs.
 *
 * Mirrors the Motion Library: own store + lock (data/voices.json), files in
 * ComfyUI's OUTPUT dir (audio/voices/, served by the existing view route);
 * this store owns their lifecycle — deleting a voice unlinks its file.
 */
/*
 * THE GUARDED RESOLVER. Migrated 2026-08-23.
 *
 * This inlined the two-variable condition and fell through to the real data
 * directory when only ZB_TEST_PROJECT_DATA_DIR was set. That is the exact
 * failure store-data-dir.ts was written for on 2026-08-18: a probe asked for
 * isolation, did not get it, and wrote into the producer's library without a
 * word. Three stores were fixed then; nine modules, including this one, kept
 * the silent fallback.
 *
 * Same condition, same behaviour in both real cases. The difference is that
 * asking for isolation and not getting it now THROWS.
 */
const DATA_DIR = resolveStoreDataDir();
const FILE = path.join(DATA_DIR, "voices.json");

interface Db {
  voices: Voice[];
}

let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

async function readDb(): Promise<Db> {
  try {
    const parsed = JSON.parse(await fs.readFile(FILE, "utf8")) as Db;
    if (!parsed || !Array.isArray(parsed.voices)) return { voices: [] };
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { voices: [] };
    throw error;
  }
}

async function writeDb(db: Db): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = path.join(DATA_DIR, `.voices.${randomUUID()}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(db, null, 2));
  await fs.rename(tmp, FILE);
}

export async function listVoices(characterId?: string): Promise<Voice[]> {
  const db = await readDb();
  const all = db.voices.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return characterId ? all.filter((v) => v.characterId === characterId) : all;
}

export async function getVoice(id: string): Promise<Voice | null> {
  const db = await readDb();
  return db.voices.find((v) => v.id === id) ?? null;
}

export async function createVoice(input: {
  characterId: string;
  label: string;
  audio: ComfyRef;
  durationSec: number;
  note?: string | null;
  /** The words a designed sample says. */
  text?: string | null;
  /** How the Voice Designer made it, so another line can be spoken in it. */
  recipe?: VoiceRecipe | null;
}): Promise<Voice> {
  return withLock(async () => {
    const db = await readDb();
    const now = new Date().toISOString();
    const voice: Voice = {
      id: randomUUID(),
      characterId: input.characterId,
      label: input.label || `Voice ${db.voices.length + 1}`,
      audio: input.audio,
      durationSec: Math.round(input.durationSec * 100) / 100,
      note: input.note ?? null,
      /* Written only when known, so an upload's record is byte-identical to before. */
      ...(input.text ? { text: input.text } : {}),
      ...(input.recipe ? { recipe: input.recipe } : {}),
      createdAt: now,
      updatedAt: now,
    };
    db.voices.push(voice);
    await writeDb(db);
    return voice;
  });
}

export async function updateVoice(
  id: string,
  patch: { label?: string; note?: string | null },
): Promise<Voice | null> {
  return withLock(async () => {
    const db = await readDb();
    const voice = db.voices.find((v) => v.id === id);
    if (!voice) return null;
    if (typeof patch.label === "string" && patch.label.trim()) voice.label = patch.label.trim().slice(0, 120);
    if (patch.note !== undefined) voice.note = patch.note ? String(patch.note).slice(0, 500) : null;
    voice.updatedAt = new Date().toISOString();
    await writeDb(db);
    return voice;
  });
}

export async function deleteVoice(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const idx = db.voices.findIndex((v) => v.id === id);
    if (idx === -1) return false;
    const [voice] = db.voices.splice(idx, 1);
    await writeDb(db);
    // The store owns the file's lifecycle — unlink best-effort.
    await fs.rm(refToPath(voice.audio), { force: true }).catch(() => undefined);
    return true;
  });
}
