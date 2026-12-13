import "server-only";
import { promises as fs } from "node:fs";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SignalRender, SignalTrack } from "@/lib/signal/types";

/**
 * Signal Lab track store — its own JSON file (data/signal.json), deliberately
 * separate from the guarded projects db so music experiments can never
 * threaten video project data. Same conventions: single-process write chain,
 * atomic tmp-rename writes.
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
const DB_FILE = path.join(DATA_DIR, "signal.json");

interface Db {
  tracks: SignalTrack[];
}

let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readDb(): Promise<Db> {
  try {
    const raw = await fs.readFile(DB_FILE, "utf8");
    const parsed = JSON.parse(raw) as Db;
    return { tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [] };
  } catch {
    return { tracks: [] };
  }
}

async function writeDb(db: Db): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, DB_FILE);
}

export async function listTracks(): Promise<SignalTrack[]> {
  const db = await readDb();
  return [...db.tracks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getTrack(id: string): Promise<SignalTrack | null> {
  const db = await readDb();
  return db.tracks.find((t) => t.id === id) ?? null;
}

export async function createTrack(
  track: Omit<SignalTrack, "id" | "createdAt" | "updatedAt">,
): Promise<SignalTrack> {
  return withLock(async () => {
    const db = await readDb();
    const now = new Date().toISOString();
    const full: SignalTrack = { ...track, id: randomUUID(), createdAt: now, updatedAt: now };
    db.tracks.push(full);
    await writeDb(db);
    return full;
  });
}

export async function updateTrack(
  id: string,
  patch: Partial<Pick<SignalTrack, "name" | "controls" | "spec" | "code" | "render" | "attachedProjectId" | "composedBy">>,
): Promise<SignalTrack | null> {
  return withLock(async () => {
    const db = await readDb();
    const at = db.tracks.findIndex((t) => t.id === id);
    if (at === -1) return null;
    db.tracks[at] = { ...db.tracks[at], ...patch, updatedAt: new Date().toISOString() };
    await writeDb(db);
    return db.tracks[at];
  });
}

export async function deleteTrack(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const before = db.tracks.length;
    db.tracks = db.tracks.filter((t) => t.id !== id);
    if (db.tracks.length === before) return false;
    await writeDb(db);
    return true;
  });
}

export async function setTrackRender(id: string, render: SignalRender | null): Promise<SignalTrack | null> {
  return updateTrack(id, { render });
}
