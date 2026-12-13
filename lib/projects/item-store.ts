import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveStoreDataDir } from "./store-data-dir";
import { createHash, randomUUID } from "node:crypto";
import type {
  ComfyRef,
  DesignAsset,
  ItemRenderSourceSnapshot,
} from "./types";

/**
 * Global item library — reusable props / wardrobe / style / motif cards
 * ("canvas items") generated once and referenced across projects. Formerly
 * per-project (`project.designAssets`); promoted to a global store so the
 * Canvas Studio can build them alongside characters + locations and any project
 * can cast them. Own store + lock, mirroring the character/location libraries.
 *
 * The entity IS `DesignAsset` (already flat + role-driven via design-board.ts),
 * so the whole promptRole system carries over unchanged.
 */
const DATA_DIR = resolveStoreDataDir();
const FILE = path.join(DATA_DIR, "items.json");

interface Db {
  items: DesignAsset[];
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
    if (!parsed || !Array.isArray(parsed.items)) return { items: [] };
    return { items: parsed.items.map(normalizeItem) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { items: [] };
    throw error;
  }
}

async function writeDb(db: Db, assertLive?: () => void): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  assertLive?.();
  const tmp = path.join(DATA_DIR, `.items.${randomUUID()}.tmp`);
  let committed = false;
  try {
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
    // This is the item-file commit linearization point. The assertion runs
    // after every preceding await, immediately before rename is dispatched.
    assertLive?.();
    const rename = fs.rename(tmp, FILE);
    await rename;
    committed = true;
  } finally {
    if (!committed) await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

const now = () => new Date().toISOString();

function normalizeItem(item: DesignAsset): DesignAsset {
  return {
    ...item,
    image: item.image ?? null,
    promptId: typeof item.promptId === "string" ? item.promptId : null,
    lastRenderRunId:
      typeof item.lastRenderRunId === "string" ? item.lastRenderRunId : null,
    imageRunId: typeof item.imageRunId === "string" ? item.imageRunId : null,
    renderError: typeof item.renderError === "string" ? item.renderError : null,
  };
}

/** Freeze the exact item fields that define one reference-render source. */
export function itemRenderSourceSnapshot(
  item: Pick<DesignAsset, "id" | "type" | "name" | "description">,
): ItemRenderSourceSnapshot {
  return Object.freeze({
    id: item.id,
    type: item.type,
    name: item.name,
    description: item.description,
  });
}

/** Stable content identity for an exact item reference-render source snapshot. */
export function itemRenderSourceSha256(
  snapshot: ItemRenderSourceSnapshot,
): string {
  return createHash("sha256").update(JSON.stringify({
    id: snapshot.id,
    type: snapshot.type,
    name: snapshot.name,
    description: snapshot.description,
  })).digest("hex");
}

export interface ItemRenderClaimResult {
  readonly outcome: "claimed" | "already-owned" | "busy" | "diverged" | "missing";
  readonly item: DesignAsset | null;
}

export interface ItemRenderAdoptionResult {
  readonly outcome: "adopted" | "already-adopted" | "stale" | "diverged" | "missing";
  readonly item: DesignAsset | null;
}

export interface ItemRenderFailureResult {
  readonly outcome: "failed" | "already-failed" | "stale" | "missing";
  readonly item: DesignAsset | null;
}

export async function listItems(): Promise<DesignAsset[]> {
  const db = await readDb();
  return [...db.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getItem(id: string): Promise<DesignAsset | null> {
  const db = await readDb();
  return db.items.find((i) => i.id === id) ?? null;
}

/** Resolve many ids to items, preserving the caller's id order + skipping misses. */
export async function getItemsByIds(ids: string[]): Promise<DesignAsset[]> {
  if (!ids.length) return [];
  const db = await readDb();
  const byId = new Map(db.items.map((i) => [i.id, i]));
  return ids.map((id) => byId.get(id)).filter((i): i is DesignAsset => !!i);
}

export async function createItem(input: {
  type: string;
  name: string;
  description: string;
}): Promise<DesignAsset> {
  return withLock(async () => {
    const db = await readDb();
    const ts = now();
    const item: DesignAsset = {
      id: randomUUID(),
      type: input.type.trim(),
      name: input.name.trim() || "Untitled item",
      description: input.description.trim(),
      image: null,
      promptId: null,
      lastRenderRunId: null,
      imageRunId: null,
      renderError: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.items.push(item);
    await writeDb(db);
    return item;
  });
}

/**
 * Atomically claim an item's reference-render slot for one durable Run.
 * Existing output provenance is preserved until a verified candidate adopts.
 */
export async function claimItemRender(
  id: string,
  runId: string,
  expectedSourceSha256: string,
): Promise<ItemRenderClaimResult> {
  assertRunId(runId);
  assertSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const item = db.items.find((candidate) => candidate.id === id) ?? null;
    if (!item) return { outcome: "missing", item };
    if (item.promptId !== null && item.promptId !== runId) {
      return { outcome: "busy", item };
    }
    const observedSourceSha256 = itemRenderSourceSha256(
      itemRenderSourceSnapshot(item),
    );
    if (observedSourceSha256 !== expectedSourceSha256) {
      return { outcome: "diverged", item };
    }
    if (item.promptId === runId) {
      return { outcome: "already-owned", item };
    }

    item.promptId = runId;
    item.lastRenderRunId = runId;
    item.renderError = null;
    item.updatedAt = now();
    await writeDb(db);
    return { outcome: "claimed", item };
  });
}

/** Atomically adopt one verified image while the exact Run still owns the item. */
export async function adoptItemRender(
  id: string,
  runId: string,
  expectedSourceSha256: string,
  image: ComfyRef,
  assertLive?: () => void,
): Promise<ItemRenderAdoptionResult> {
  assertRunId(runId);
  assertSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const item = db.items.find((candidate) => candidate.id === id) ?? null;
    if (!item) return { outcome: "missing", item };
    const observedSourceSha256 = itemRenderSourceSha256(
      itemRenderSourceSnapshot(item),
    );
    if (observedSourceSha256 !== expectedSourceSha256) {
      return { outcome: "diverged", item };
    }
    if (
      item.promptId === null &&
      item.imageRunId === runId &&
      sameComfyRef(item.image, image)
    ) {
      return { outcome: "already-adopted", item };
    }
    if (item.promptId !== runId) {
      return { outcome: "stale", item };
    }

    item.image = image;
    item.imageRunId = runId;
    item.promptId = null;
    item.renderError = null;
    item.updatedAt = now();
    await writeDb(db, assertLive);
    return { outcome: "adopted", item };
  });
}

export type ItemChooseRenderOutcome = "used" | "already-current" | "missing" | "busy" | "diverged";

/**
 * Make an EARLIER settled render this item's image again (2026-09-29, the
 * item studio). The caller has already proved the Run is this item's, that it
 * succeeded, and that its output bytes still match the digest the worker
 * recorded. Here, under the lock: nothing may be rendering, and the render must
 * have been drawn from the item's CURRENT source (type, name, description),
 * exactly the check `adoptItemRender` makes, so an image never sits beside
 * words it was not drawn from.
 */
export async function chooseItemRender(
  id: string,
  runId: string,
  expectedSourceSha256: string,
  image: ComfyRef,
): Promise<{ outcome: ItemChooseRenderOutcome; item: DesignAsset | null }> {
  assertRunId(runId);
  assertSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const item = db.items.find((candidate) => candidate.id === id) ?? null;
    if (!item) return { outcome: "missing", item };
    if (item.promptId !== null) return { outcome: "busy", item };
    if (itemRenderSourceSha256(itemRenderSourceSnapshot(item)) !== expectedSourceSha256) {
      return { outcome: "diverged", item };
    }
    if (item.imageRunId === runId && sameComfyRef(item.image, image)) {
      return { outcome: "already-current", item };
    }
    item.image = image;
    item.imageRunId = runId;
    item.renderError = null;
    item.updatedAt = now();
    await writeDb(db);
    return { outcome: "used", item };
  });
}

/** Clear only the matching failed Run while preserving the last good image. */
export async function failItemRender(
  id: string,
  runId: string,
  error: string,
  assertLive?: () => void,
): Promise<ItemRenderFailureResult> {
  assertRunId(runId);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const item = db.items.find((candidate) => candidate.id === id) ?? null;
    if (!item) return { outcome: "missing", item };
    if (
      item.promptId === null &&
      item.lastRenderRunId === runId &&
      item.renderError !== null
    ) {
      return { outcome: "already-failed", item };
    }
    if (item.promptId !== runId) {
      return { outcome: "stale", item };
    }

    item.promptId = null;
    item.renderError = error;
    item.updatedAt = now();
    await writeDb(db, assertLive);
    return { outcome: "failed", item };
  });
}

export async function updateItem(
  id: string,
  patch: Partial<
    Pick<
      DesignAsset,
      | "type"
      | "name"
      | "description"
      | "image"
      | "promptId"
      | "lastRenderRunId"
      | "imageRunId"
      | "renderError"
    >
  >,
): Promise<DesignAsset | null> {
  return withLock(async () => {
    const db = await readDb();
    const item = db.items.find((i) => i.id === id);
    if (!item) return null;
    Object.assign(item, patch);
    item.updatedAt = now();
    await writeDb(db);
    return item;
  });
}

/**
 * Finalize an item's in-flight render. A no-op unless `promptId` is still the
 * item's current one, so a stale poll (the user already re-queued) can never
 * clobber the newer render's tracking or image.
 */
export async function settleItemRender(
  id: string,
  promptId: string,
  image: ComfyRef | null,
): Promise<DesignAsset | null> {
  return withLock(async () => {
    const db = await readDb();
    const item = db.items.find((i) => i.id === id);
    if (!item || item.promptId !== promptId) return item ?? null;
    item.promptId = null;
    // This compatibility path predates durable Workflow Package Runs. Never
    // retain provenance from a previous verified image after replacing bytes
    // with an unreceipted legacy result.
    item.lastRenderRunId = null;
    item.renderError = null;
    if (image) {
      item.image = image;
      item.imageRunId = null;
    }
    item.updatedAt = now();
    await writeDb(db);
    return item;
  });
}

export async function deleteItem(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const before = db.items.length;
    db.items = db.items.filter((i) => i.id !== id);
    if (db.items.length === before) return false;
    await writeDb(db);
    return true;
  });
}

/**
 * Bulk import (migration): insert items that aren't already present (by id),
 * preserving their existing ids so `shot.designAssetIds` keeps resolving.
 * Returns how many were newly inserted. Idempotent.
 */
export async function importItems(incoming: DesignAsset[]): Promise<number> {
  return withLock(async () => {
    const db = await readDb();
    const have = new Set(db.items.map((i) => i.id));
    let added = 0;
    for (const it of incoming) {
      if (have.has(it.id)) continue;
      db.items.push(it);
      have.add(it.id);
      added++;
    }
    if (added) await writeDb(db);
    return added;
  });
}

function assertRunId(runId: string): void {
  if (typeof runId !== "string" || runId.trim().length === 0) {
    throw new Error("Item render Run id must be a non-empty string.");
  }
}

function assertSourceSha256(sourceSha256: string): void {
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) {
    throw new Error("Item render source SHA-256 must be 64 lowercase hexadecimal characters.");
  }
}

function sameComfyRef(left: ComfyRef | null, right: ComfyRef): boolean {
  return (
    left !== null &&
    left.filename === right.filename &&
    left.subfolder === right.subfolder &&
    left.type === right.type
  );
}
