import "server-only";
import { promises as fs } from "node:fs";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ComfyRef, Motion } from "./types";
import { refToPath } from "../comfy/ffmpeg";

/**
 * Motion Library — reusable DRIVING clips for LTX Pose Transfer. A user uploads a
 * reference movement once (dance, walk, gesture); it is bounded server-side (the
 * pose pass would otherwise choke on a 2.5K×47s upload and freeze WSL) and kept
 * here so any shot / any character can be re-driven by it without re-uploading.
 *
 * Own store + lock, mirroring the item/character/location libraries. The bounded
 * clip + first-frame thumbnail live in ComfyUI's OUTPUT dir (persistent) — this
 * store owns their lifecycle, so deleting a motion also unlinks those files.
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
const FILE = path.join(DATA_DIR, "motions.json");

interface Db {
  motions: Motion[];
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
    if (!parsed || !Array.isArray(parsed.motions)) return { motions: [] };
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { motions: [] };
    throw error;
  }
}

async function writeDb(db: Db): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = path.join(DATA_DIR, `.motions.${randomUUID()}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, FILE);
}

const now = () => new Date().toISOString();

export async function listMotions(): Promise<Motion[]> {
  const db = await readDb();
  return [...db.motions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Record a motion whose bounded clip + thumbnail have ALREADY been written to the
 * output dir by the ingesting route (ffmpeg bound + first-frame). The store only
 * persists the refs — it never touches the GPU or decodes video.
 */
export async function createMotion(input: {
  label: string;
  video: ComfyRef;
  thumb: ComfyRef | null;
  durationSec: number;
}): Promise<Motion> {
  return withLock(async () => {
    const db = await readDb();
    const ts = now();
    const motion: Motion = {
      id: randomUUID(),
      label: input.label.trim() || "Untitled motion",
      video: input.video,
      thumb: input.thumb,
      durationSec: input.durationSec,
      createdAt: ts,
      updatedAt: ts,
    };
    db.motions.push(motion);
    await writeDb(db);
    return motion;
  });
}

export async function renameMotion(id: string, label: string): Promise<Motion | null> {
  return withLock(async () => {
    const db = await readDb();
    const motion = db.motions.find((m) => m.id === id);
    if (!motion) return null;
    motion.label = label.trim() || motion.label;
    motion.updatedAt = now();
    await writeDb(db);
    return motion;
  });
}

/** Delete a motion AND unlink its bounded clip + thumbnail (best-effort). */
export async function deleteMotion(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const motion = db.motions.find((m) => m.id === id);
    if (!motion) return false;
    db.motions = db.motions.filter((m) => m.id !== id);
    await writeDb(db);
    // Files live under our control in the output dir — clean them up. A miss
    // (already gone / moved) must never fail the delete.
    for (const ref of [motion.video, motion.thumb]) {
      if (!ref) continue;
      try {
        await fs.unlink(refToPath(ref));
      } catch {
        /* already gone */
      }
    }
    return true;
  });
}
