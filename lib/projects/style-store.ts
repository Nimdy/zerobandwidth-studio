import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { resolveStoreDataDir } from "./store-data-dir";
import {
  STYLE_REFERENCE_SUBJECT,
  composeStylePrompt,
  isShippedAsset,
  resolveStyleSubject,
  parseStyleCreateInput,
  parseStylePatchInput,
  parseStylePromptSections,
  styleSeedPlan,
  type StyleCreateInput,
  type StyleEntry,
  type StyleKind,
  type StyleDemo,
  type StylePreview,
  type StylePreviewSubject,
} from "./style-input";
import { createHash } from "node:crypto";
import STYLE_EXAMPLES from "./style-examples.json" with { type: "json" };
import type { ComfyRef } from "./types";
import { listActiveGpuJobs } from "./gpu-job-store";

/**
 * The style library -- reusable visual identities, authored in the playground
 * and reached from any project. Own store and own lock, mirroring the
 * character, item and location libraries rather than inventing a sixth shape.
 *
 * ## Why a library rather than a longer catalog
 *
 * A shipped catalog everyone draws from is a pipeline for sameness: eight
 * baselines plus a Director that recommends them means every piece on the
 * platform rhymes. The owner named this directly. So baselines are SEEDS here,
 * not the menu, and a producer's own locked entries sit beside them.
 *
 * ## Why every entry carries its own render
 *
 * Measured 2026-08-31 across 43 renders: "In the style of Arcane by Fortiche",
 * alone, produced a photograph indistinguishable from no style at all, while
 * reading as entirely authoritative. A catalog of names is only as good as the
 * renders nobody did. Storing the proof beside the entry makes that failure
 * visible instead of inherited.
 */
const DATA_DIR = resolveStoreDataDir();
const FILE = path.join(DATA_DIR, "styles.json");

interface Db {
  styles: StyleEntry[];
  /**
   * When the shipped examples were planted. Its PRESENCE is the whole
   * mechanism: seeding happens once and never again, so a producer who deletes
   * an example keeps it deleted instead of watching it reappear on the next
   * boot. A library that fights the person using it is worse than an empty one.
   */
  seededAt?: string;
}

let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

const now = (): string => new Date().toISOString();

function normalize(entry: StyleEntry): StyleEntry {
  return {
    ...entry,
    tags: Array.isArray(entry.tags) ? entry.tags : [],
    styleTags: Array.isArray(entry.styleTags) ? entry.styleTags : [],
    note: typeof entry.note === "string" ? entry.note : "",
    proof: entry.proof ?? null,
    proofPrompt: entry.proofPrompt ?? null,
    proofSeed: typeof entry.proofSeed === "number" ? entry.proofSeed : null,
    /*
     * Defaulted at READ time, so the 19 entries already on disk load without a
     * migration and an older build's file still parses. Same rule the rest of
     * this store follows.
     */
    /*
     * Defaulted per entry, because previews stored before the subject existed
     * carry none -- and every one of those WAS the reference subject, which is
     * the only thing that could be rendered then. Reading them as anything else
     * would retroactively mark them incomparable.
     */
    previews: (Array.isArray(entry.previews) ? entry.previews : []).map((preview) => ({
      ...preview,
      subject: resolveStyleSubject(preview.subject),
    })),
    previewRunId: typeof entry.previewRunId === "string" ? entry.previewRunId : null,
    previewError: typeof entry.previewError === "string" ? entry.previewError : null,
    /* Absent on every entry written before demos existed, which is all of them. */
    demo: entry.demo ?? null,
    /* Absent on every entry written before behaviours were judged. An absent
     * judgement must read as absent, never as a default verdict. */
    behaviour: entry.behaviour ?? null,
    /* Absent on every entry written before a style could say what it does over
     * time. Empty is the honest default: it means "nothing to add", and the demo
     * lane's own dull motion stands. */
    motionBias: typeof entry.motionBias === "string" ? entry.motionBias : "",
    /* Every entry written before the axis split is a rendering style, which is
     * what the library was. An absent kind is that, not an unknown. */
    kind: entry.kind === "shot" || entry.kind === "artist" ? entry.kind : "style",
    builtin: entry.builtin === true,
  };
}

async function readDb(): Promise<Db> {
  try {
    const parsed = JSON.parse(await fs.readFile(FILE, "utf8")) as Db;
    if (!parsed || !Array.isArray(parsed.styles)) return { styles: [] };
    return { styles: parsed.styles.map(normalize), seededAt: parsed.seededAt };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { styles: [] };
    throw error;
  }
}

/**
 * Written through a temp file and renamed, the way every other library here
 * writes. A partial write of this file is a library that fails to parse, and
 * the read path above would then report zero styles rather than an error --
 * which is the shape that turns one bad write into a silent wipe.
 */
async function writeDb(db: Db): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = path.join(DATA_DIR, `.styles.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
    await fs.rename(tmp, FILE);
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/**
 * Plant the shipped examples, ONCE, into a library that has none.
 *
 * ## Why it writes rather than merging on read
 *
 * A read-time merge would make examples second-class: uneditable, undeletable,
 * and different from everything around them. Written in once, they are ordinary
 * entries -- a producer can rename one, retag it, delete it, or render their own
 * proof over the shipped picture, which is what a starting point is for.
 *
 * ## Why an existing library is never seeded
 *
 * This machine had 29 styles before examples existed, and every other machine
 * that has been used has some. Planting 24 more into a library somebody already
 * built is not a helpful default, it is vandalism. So a non-empty library is
 * marked as seeded WITHOUT adding anything: the mechanism is satisfied, nothing
 * is touched, and it never runs again.
 */
async function ensureSeeded(): Promise<void> {
  const probe = await readDb();
  if (styleSeedPlan({ styleCount: probe.styles.length, seededAt: probe.seededAt }) === "skip") return;
  await withLock(async () => {
    const db = await readDb();
    const plan = styleSeedPlan({ styleCount: db.styles.length, seededAt: db.seededAt });
    if (plan === "skip") return;
    const ts = now();
    if (plan === "seed") {
      for (const example of STYLE_EXAMPLES) {
        db.styles.push(normalize({
          ...example,
          id: randomUUID(),
          previews: [],
          previewRunId: null,
          previewError: null,
          builtin: true,
          createdAt: ts,
          updatedAt: ts,
        } as unknown as StyleEntry));
      }
    }
    db.seededAt = ts;
    await writeDb(db);
  });
}

export async function listStyles(): Promise<readonly StyleEntry[]> {
  await ensureSeeded();
  const db = await readDb();
  /* Newest first, but builtins last: a producer's own work outranks the seeds. */
  return [...db.styles].sort((a, b) => {
    if (a.builtin !== b.builtin) return a.builtin ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export async function getStyle(id: string): Promise<StyleEntry | null> {
  await ensureSeeded();
  const db = await readDb();
  return db.styles.find((entry) => entry.id === id) ?? null;
}

export async function createStyle(
  input: StyleCreateInput | unknown,
  options: { builtin?: boolean; behaviour?: StyleEntry["behaviour"] } = {},
): Promise<StyleEntry> {
  const parsed = parseStyleCreateInput(input);
  return withLock(async () => {
    const db = await readDb();
    const ts = now();
    const entry: StyleEntry = {
      id: randomUUID(),
      ...parsed,
      proof: null,
      proofPrompt: null,
      proofSeed: null,
      previews: [],
      previewRunId: null,
      previewError: null,
      demo: null,
      behaviour: options.behaviour ?? null,
      builtin: options.builtin === true,
      createdAt: ts,
      updatedAt: ts,
    };
    db.styles.push(entry);
    await writeDb(db);
    return entry;
  });
}

export async function updateStyle(
  id: string,
  patch: unknown,
): Promise<StyleEntry | null> {
  const parsed = parseStylePatchInput(patch);
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return null;
    const next = { ...db.styles[index], ...parsed, updatedAt: now() };
    db.styles[index] = next;
    await writeDb(db);
    return next;
  });
}

/**
 * Attach the render that earned this style, with the exact prompt that made it.
 *
 * The PROMPT is stored, not just the picture, and that is the point: a proof
 * whose prompt is unknown cannot be reproduced, re-judged, or checked against
 * what the entry now says. An entry whose tags were edited after its proof was
 * taken is showing a picture of a different style, and keeping the prompt is
 * what makes that detectable.
 */
export async function attachStyleProof(
  id: string,
  proof: { ref: ComfyRef; prompt: string; seed: number },
): Promise<StyleEntry | null> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return null;
    const next: StyleEntry = {
      ...db.styles[index],
      proof: proof.ref,
      proofPrompt: proof.prompt,
      proofSeed: proof.seed,
      updatedAt: now(),
    };
    db.styles[index] = next;
    await writeDb(db);
    return next;
  });
}

/* -------------------------------------------------------------------------- *
 * The preview Run: claim, adopt, fail.
 *
 * Modelled on `item-store`'s reference-render slot, and it is the same problem:
 * one resource, one slot, a durable worker settling it later, and a producer who
 * can edit the resource while the GPU is busy with it. The compare-and-swap on
 * a source SHA is what makes an edit mid-Run safe -- the Run finds the style has
 * moved and declines rather than attaching a picture of the old tags.
 * -------------------------------------------------------------------------- */

/**
 * The exact bytes a preview of this style submits.
 *
 * Composed from the entry plus the FIXED subject, so it is a pure function of
 * the style -- which is what lets the same call decide "is this Run still
 * valid" on the server and "what will this submit" in the browser.
 */
export function stylePreviewPrompt(
  entry: Pick<StyleEntry, "tags" | "styleTags"> & Partial<Pick<StyleEntry, "kind">>,
  subject: StylePreviewSubject = STYLE_REFERENCE_SUBJECT,
): string {
  return composeStylePrompt(entry, subject.target, subject.design);
}

/**
 * THE STYLE'S IDENTITY, and deliberately not the Run's intent.
 *
 * Seed, raster and SUBJECT are not here, exactly as seed and raster are not in
 * the item lane's snapshot: they are what the producer asked for on this Run,
 * not what the style IS. This matters more than it looks. The snapshot decides
 * what "diverged" means, and divergence should fire when the STYLE changed
 * under a running Run -- not when the producer chose a different scene, which
 * is a thing they are now supposed to do freely.
 *
 * It held the composed prompt for one revision, while the subject was fixed and
 * the two were the same fact. They stopped being the same fact the moment the
 * subject became the producer's, and a snapshot that still carried it would
 * have reported every custom scene as the style having changed.
 */
interface StylePreviewSourceFields {
  readonly id: string;
  readonly tags: string;
  readonly styleTags: string;
}

/** Unversioned snapshots retain the original placement of both tag lists. */
export interface StylePreviewSourceSnapshotV1 extends StylePreviewSourceFields {
  readonly version?: never;
  readonly kind?: never;
}

export interface StylePreviewSourceSnapshotV2 extends StylePreviewSourceFields {
  readonly version: 2;
  readonly kind: StyleKind;
}

export type StylePreviewSourceSnapshot = StylePreviewSourceSnapshotV1 | StylePreviewSourceSnapshotV2;

export function stylePreviewSourceSnapshot(
  entry: Pick<StyleEntry, "id" | "tags" | "styleTags"> & Partial<Pick<StyleEntry, "kind">>,
): StylePreviewSourceSnapshotV2 {
  return {
    version: 2,
    id: entry.id,
    kind: entry.kind ?? "style",
    tags: entry.tags.join(", "),
    styleTags: entry.styleTags.join(", "),
  };
}

export function stylePreviewSourceSha256(snapshot: StylePreviewSourceSnapshot): string {
  /*
   * Field order written out rather than spread, exactly as the item and panel
   * contracts do it: JSON.stringify preserves insertion order, so a spread
   * would make the digest depend on how the object happened to be built.
   */
  return createHash("sha256").update(JSON.stringify({
    ...(snapshot.version === 2 ? { version: 2 } : {}),
    id: snapshot.id,
    ...(snapshot.version === 2 ? { kind: snapshot.kind } : {}),
    tags: snapshot.tags,
    styleTags: snapshot.styleTags,
  })).digest("hex");
}

/** Old queued Runs keep their original tag-only authority; new Runs also bind the axis. */
function stylePreviewSourceMatches(style: StyleEntry, expectedSha256: string): boolean {
  const current = stylePreviewSourceSnapshot(style);
  if (stylePreviewSourceSha256(current) === expectedSha256) return true;
  const legacy: StylePreviewSourceSnapshotV1 = {
    id: current.id, tags: current.tags, styleTags: current.styleTags,
  };
  return stylePreviewSourceSha256(legacy) === expectedSha256;
}

/*
 * THREE VOCABULARIES, NOT ONE. Claim, adopt and fail each answer a different
 * question, and the generic resource boundary types them separately -- so a
 * single wide union here compiles against nothing. tsc named it the moment the
 * adapter was wired, which is the boundary doing its job.
 */
export type StylePreviewClaimOutcome =
  "claimed" | "already-owned" | "busy" | "diverged" | "missing";
export type StylePreviewAdoptionOutcome =
  "adopted" | "already-adopted" | "stale" | "diverged" | "missing";
export type StylePreviewFailureOutcome =
  "failed" | "already-failed" | "stale" | "missing";

export interface StylePreviewResult<Outcome extends string> {
  readonly outcome: Outcome;
  readonly style: StyleEntry | null;
}

/** Atomically claim this style's preview slot for one durable Run. */
export async function claimStylePreview(
  id: string,
  runId: string,
  expectedSourceSha256: string,
): Promise<StylePreviewResult<StylePreviewClaimOutcome>> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return { outcome: "missing" as const, style: null };
    const style = db.styles[index];
    if (style.previewRunId !== null && style.previewRunId !== runId) {
      return { outcome: "busy" as const, style };
    }
    if (!stylePreviewSourceMatches(style, expectedSourceSha256)) {
      return { outcome: "diverged" as const, style };
    }
    if (style.previewRunId === runId) return { outcome: "already-owned" as const, style };
    const next: StyleEntry = {
      ...style, previewRunId: runId, previewError: null, updatedAt: now(),
    };
    db.styles[index] = next;
    await writeDb(db);
    return { outcome: "claimed" as const, style: next };
  });
}

/**
 * Attach one verified render while this exact Run still owns the style.
 *
 * APPENDED, never replacing. The producer asked for every generation to be
 * remembered whether or not it was used, because the GPU time is the expensive
 * part and a variant they passed over at 9pm is one they may want at 10.
 */
export async function adoptStylePreview(
  id: string,
  runId: string,
  expectedSourceSha256: string,
  preview: {
    ref: ComfyRef; prompt: string; seed: number; subject: StylePreviewSubject;
  },
): Promise<StylePreviewResult<StylePreviewAdoptionOutcome>> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return { outcome: "missing" as const, style: null };
    const style = db.styles[index];
    if (style.previews.some((entry) => entry.runId === runId)) {
      return { outcome: "already-adopted" as const, style };
    }
    /*
     * The CAS, on the way in as well as the way out. A producer who edits their
     * tags while the GPU is drawing the old ones must not get the old picture
     * filed under the new words -- that is precisely the stale-proof failure
     * `styleProofIsStale` exists to report, arriving through the writer.
     */
    if (!stylePreviewSourceMatches(style, expectedSourceSha256)) {
      return { outcome: "diverged" as const, style };
    }
    if (style.previewRunId !== runId) return { outcome: "stale" as const, style };
    const entry: StylePreview = {
      runId,
      ref: preview.ref,
      prompt: preview.prompt,
      seed: preview.seed,
      /* Normalised on the way in, so a remembered render always names a whole
       * scene and the surface never has to guess what half of one meant. */
      subject: resolveStyleSubject(preview.subject),
      createdAt: now(),
    };
    const next: StyleEntry = {
      ...style,
      previews: [entry, ...style.previews],
      previewRunId: null,
      previewError: null,
      updatedAt: now(),
    };
    db.styles[index] = next;
    await writeDb(db);
    return { outcome: "adopted" as const, style: next };
  });
}

/** Release the slot and keep the reason, without touching any remembered render. */
export async function failStylePreview(
  id: string,
  runId: string,
  error: string,
): Promise<StylePreviewResult<StylePreviewFailureOutcome>> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return { outcome: "missing" as const, style: null };
    const style = db.styles[index];
    if (style.previewRunId !== runId) return { outcome: "stale" as const, style };
    const next: StyleEntry = {
      ...style, previewRunId: null, previewError: error.slice(0, 400), updatedAt: now(),
    };
    db.styles[index] = next;
    await writeDb(db);
    return { outcome: "failed" as const, style: next };
  });
}

/** A reviewed admission wins once; replaying its review cannot queue twice. */
export async function claimStyleDemoRun(
  id: string,
  expectedAdmissionId: string | null,
  run: import("./style-demo-contract").StyleDemoRunRecord,
): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex(entry => entry.id === id);
    if (index < 0 || (db.styles[index].demoRun?.id ?? null) !== expectedAdmissionId) return false;
    const previous = db.styles[index].demoRun;
    if (previous && listActiveGpuJobs().some(job => job.projectId === previous.projectId && job.shotId === previous.shotId)) return false;
    db.styles[index] = { ...db.styles[index], demoRun: run, updatedAt: now() };
    await writeDb(db);
    return true;
  });
}

export async function updateStyleDemoRun(
  id: string,
  admissionId: string,
  patch: { runId?: string; error?: string },
): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex(entry => entry.id === id);
    const run = db.styles[index]?.demoRun;
    if (!run || run.id !== admissionId) return false;
    db.styles[index] = { ...db.styles[index], demoRun: { ...run, ...patch }, updatedAt: now() };
    await writeDb(db);
    return true;
  });
}

/** Explicit adoption may only attach the completed admission the artist reviewed. */
export async function attachReviewedStyleDemo(
  id: string,
  admissionId: string,
  demo: Omit<StyleDemo, "createdAt"> & { runId: string },
): Promise<StyleEntry | null> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex(entry => entry.id === id);
    const run = db.styles[index]?.demoRun;
    if (!run || run.id !== admissionId || (run.runId !== null && run.runId !== demo.runId)) return null;
    const next = { ...db.styles[index], demoRun: { ...run, runId: demo.runId },
      demo: { ...demo, createdAt: now() }, updatedAt: now() };
    db.styles[index] = next;
    await writeDb(db);
    return next;
  });
}

/**
 * FORGET ONE REMEMBERED RENDER.
 *
 * A style accumulates every render it has ever produced, deliberately -- a
 * producer trying four variants is choosing between them and may want the
 * second one an hour later. What that shape had no answer for is a render
 * nobody will ever want: three drawn on the wrong scene while a bug rotated the
 * subject, sitting in the strip forever, each one a picture of a different
 * style than the entry now describes.
 *
 * THE PROOF IS PROTECTED. Deleting the render the library shows would leave the
 * card pointing at bytes with no row behind them -- the proof holds its own
 * `ComfyRef`, so nothing else would notice until somebody looked. Refused with
 * the remedy named, rather than cascading: choosing a different proof is a
 * decision, and a delete that silently makes one is a delete that surprises.
 */
export type StylePreviewRemoval =
  | { readonly outcome: "removed"; readonly style: StyleEntry }
  | { readonly outcome: "missing" }
  | { readonly outcome: "is-proof" };

export async function forgetStylePreview(
  id: string,
  runId: string,
): Promise<StylePreviewRemoval> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return { outcome: "missing" };
    const entry = db.styles[index];
    const preview = entry.previews.find((candidate) => candidate.runId === runId);
    if (!preview) return { outcome: "missing" };
    /*
     * Compared by REF rather than by runId: the proof stores the picture, not
     * the Run that made it, so a runId comparison would miss every stored proof
     * and the guard would be one that cannot fire.
     */
    const proof = entry.proof;
    /*
     * `!isShippedAsset` is a TYPE narrowing, not a behaviour branch, and the
     * distinction is worth stating because a break test could not tell.
     * Removing it changes no outcome at runtime -- a shipped asset has no
     * `filename`, so the comparison below is false either way -- and it is
     * caught by `tsc` rather than by any test here (TS2339, four errors). A
     * shipped proof is never one of the remembered renders, so it protects
     * nothing and is right not to.
     */
    if (
      proof && !isShippedAsset(proof)
      && proof.filename === preview.ref.filename
      && (proof.subfolder ?? "") === (preview.ref.subfolder ?? "")
    ) {
      return { outcome: "is-proof" };
    }
    const next: StyleEntry = {
      ...entry,
      previews: entry.previews.filter((candidate) => candidate.runId !== runId),
      updatedAt: now(),
    };
    db.styles[index] = next;
    await writeDb(db);
    return { outcome: "removed", style: next };
  });
}

/**
 * Drop the demo clip, so a style whose video is of the wrong thing can lose it
 * without losing the entry. The bytes stay on disk: this store has never
 * deleted a render's file, and a clip somebody re-adopts later is cheaper to
 * keep than to re-earn at six minutes a go.
 */
export async function forgetStyleDemo(id: string): Promise<StyleEntry | null> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return null;
    const next: StyleEntry = { ...db.styles[index], demo: null, updatedAt: now() };
    db.styles[index] = next;
    await writeDb(db);
    return next;
  });
}

export async function deleteStyle(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.styles.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    db.styles.splice(index, 1);
    await writeDb(db);
    return true;
  });
}

/**
 * Does this entry's stored proof still show what the entry says?
 *
 * A producer edits tags after locking a style in, and the picture beside it
 * quietly becomes a picture of the old style. This does not repair anything --
 * it reports, so a surface can say "this proof predates your edits" instead of
 * showing a stale image as though it were current.
 *
 * Compared on the COMPOSED prompt's style sections rather than on a timestamp,
 * because an edit that changes nothing about the tags leaves the proof valid.
 */
export function styleProofIsStale(entry: StyleEntry): boolean {
  if (!entry.proof || !entry.proofPrompt) return false;
  if (entry.kind === "shot") {
    const sections = parseStylePromptSections(entry.proofPrompt);
    const framing = [...entry.tags, ...entry.styleTags].join(", ");
    return !sections || Boolean(sections.tags || sections.styleTags)
      || Boolean(framing && sections.target !== framing && !sections.target.endsWith(`, ${framing}`));
  }
  const tags = `[Tags]: ${entry.tags.join(", ")}`;
  const style = `[Style]: ${entry.styleTags.join(", ")}`;
  const hasTags = entry.tags.length === 0 || entry.proofPrompt.includes(tags);
  const hasStyle = entry.styleTags.length === 0 || entry.proofPrompt.includes(style);
  return !(hasTags && hasStyle);
}
