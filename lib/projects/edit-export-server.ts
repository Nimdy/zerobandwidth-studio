import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { INPUT_DIR, OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { filmPlanPreview } from "@/lib/director/film-plan-preview";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { canonicalReceiptJson, type JsonValue } from "@/lib/receipts/types";
import { cockpitDbPath } from "@/lib/server/sqlite";
import { editAiTakeKind } from "./edit-ai-operations";
import {
  EDIT_ARCHIVE_SECRET_FIELD, editArchiveRefusal, editExportBytes, editExportEstimate, editPreviewSize, type EditArchiveReading, type EditExportBusy, type EditExportKind,
  type EditExportReading, type EditExportRecord,
} from "./edit-export";
import { EditExportProgressCounter, editMasterRunning } from "./edit-export-progress";
import { EDIT_INTERCHANGE_FILES, editInterchangeFiles, editInterchangeMediaName, type EditInterchangeFormat, type EditInterchangeManifest, type EditInterchangeMedia } from "./edit-interchange";
import { EDIT_MEDIA_VERSION } from "./edit-media";
import { EDIT_MEDIA_MAX_BYTES, editMediaBytes, editMediaCacheDir } from "./edit-media-server";
import { editActiveTrackIds, planEditSequence, type EditSequence, type EditSequencePlan, type EditSource } from "./edit-sequence";
import { editSequenceDigest } from "./edit-sequence-authority";
import { currentEditSequence, type ProjectEditor } from "./edit-sequence-state";
import { filmTimeline } from "./film-timeline";
import { readExactLocalArtifactBytes, readLocalArtifactWithIdentity } from "./local-artifact-identity";
import { listProjectPlanningArtifacts } from "./planning/artifact-store";
import { getProjectReadOnly } from "./store";
import { takeName, takeStack } from "./take-stack";
import { readShotTakeRuns, TAKE_STACK_RUN_LIMIT } from "./take-stack-server";
import type { ComfyRef, Project } from "./types";
import { refusalText } from "@/lib/server/refusal-text";

/**
 * THE CUT'S EXPORTS, WRITTEN (P8, spec §4.8): the draft preview, the interchange bundle and the project archive. The
 * master is the existing `action: "export"` of the edit-sequence route and is not touched here.
 *
 * WHERE THEY GO. The project's own export area beside the database (`<dir of COCKPIT_DB_PATH>/exports/<projectId>/`, or
 * EDIT_EXPORT_DIR), never under ComfyUI's trees and never in the checkout's tracked files (`data/` is ignored). Each
 * export is written into a private `.<id>.partial` folder and renamed into place only when its file and `record.json`
 * are complete, so a listing never shows half an export; a failed one is removed.
 *
 * WHAT THEY TOUCH. Nothing in the project: no take, receipt, accepted record or history entry is written. They read the
 * project record, the cut, the exact take bytes (re-hashed against what the cut froze or the Run recorded), the planning
 * versions and the receipts, all read-only.
 *
 * HOW THEY ARE BOUNDED. One export at a time in this process (a second press is refused with what is running, never
 * queued); the preview's ffmpeg runs niced at 10 on two threads and is killed at its ceiling; proxies come through the
 * editor's own two-slot media gate; a take over 1 GiB is refused; an archive needs its size plus 1 GiB free. CPU only:
 * no GPU job, no worker, no ledger row, no claim loop.
 */

export class EditExportError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; this.name = "EditExportError"; }
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const PROJECT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const slugOf = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "cut";

/** The export area's root. Refuses to live under ComfyUI's trees. */
export function editExportRoot(): string {
  const configured = process.env.EDIT_EXPORT_DIR?.trim();
  const dir = path.resolve(configured || path.join(path.dirname(cockpitDbPath()), "exports"));
  for (const tree of [OUTPUT_DIR, INPUT_DIR]) {
    const root = path.resolve(tree);
    if (dir === root || dir.startsWith(`${root}${path.sep}`)) throw new Error(`The export area may not live under ComfyUI's tree (${root}).`);
  }
  return dir;
}
export function editExportProjectDir(projectId: string): string {
  if (!PROJECT_ID.test(projectId)) throw new EditExportError(400, "That is not a project id.");
  return path.join(editExportRoot(), projectId);
}

/* ─────────────────────────────── one at a time ─────────────────────────────── */

interface Gate { busy: (Omit<EditExportBusy, "progress"> & { readonly counter: EditExportProgressCounter }) | null }
const GATE = Symbol.for("zb.edit.export.gate");
function gate(): Gate {
  const holder = globalThis as unknown as Record<symbol, Gate | undefined>;
  holder[GATE] ??= { busy: null };
  return holder[GATE]!;
}
/** Test seam. */
export function resetEditExportGate(): void { (globalThis as unknown as Record<symbol, Gate | undefined>)[GATE] = undefined; }
/** The export being written now, with how far it has got once its work reports any (the preview's frames). */
export function editExportBusy(nowMs = Date.now()): EditExportBusy | null {
  const busy = gate().busy;
  if (!busy) return null;
  const { counter, ...rest } = busy, progress = counter.read(nowMs);
  return progress ? { ...rest, progress } : rest;
}
const KIND_WORDS: Readonly<Record<EditExportKind, string>> = { preview: "a preview", interchange: "an interchange", archive: "a project archive" };
async function exclusively<T>(projectId: string, kind: EditExportKind, work: (progress: EditExportProgressCounter) => Promise<T>): Promise<T> {
  const state = gate();
  if (state.busy) {
    const seconds = Math.round((Date.now() - Date.parse(state.busy.startedAt)) / 1000);
    throw new EditExportError(409, `${KIND_WORDS[state.busy.kind][0].toUpperCase()}${KIND_WORDS[state.busy.kind].slice(1)} is being written${state.busy.projectId === projectId ? "" : " for another project"} (started ${seconds} s ago). Exports run one at a time; press again when it finishes.`);
  }
  const counter = new EditExportProgressCounter();
  state.busy = { projectId, kind, startedAt: new Date(counter.startedMs).toISOString(), counter };
  try { return await work(counter); } finally { state.busy = null; }
}

/* ─────────────────────────────── records ─────────────────────────────── */

async function hashFile(file: string): Promise<{ sha256: string; byteLength: number }> {
  return new Promise((resolve, reject) => {
    const digest = createHash("sha256");
    let byteLength = 0;
    createReadStream(file).on("error", reject).on("data", chunk => { byteLength += chunk.length; digest.update(chunk); })
      .on("end", () => resolve({ sha256: digest.digest("hex"), byteLength }));
  });
}
const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type RecordFields = Pick<EditExportRecord, "file" | "entryId" | "sequenceSha256" | "sequenceName" | "revision" | "summary" | "notes">;
/** Write one export into its partial folder, then publish it by renaming the folder into place. */
async function publish(projectId: string, kind: EditExportKind, work: (dir: string) => Promise<RecordFields>): Promise<EditExportRecord> {
  const root = editExportProjectDir(projectId), id = randomUUID(), partial = path.join(root, `.${id}.partial`), started = Date.now();
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  await fs.mkdir(partial, { mode: 0o700 });
  try {
    const fields = await work(partial);
    if (!FILE.test(fields.file)) throw new Error("The export named an unsafe file.");
    const identity = await hashFile(path.join(partial, fields.file));
    const record: EditExportRecord = { version: 1, id, kind, ...fields, ...identity, createdAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 100) / 10 };
    await fs.writeFile(path.join(partial, "record.json"), `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    await fs.rename(partial, path.join(root, id));
    return record;
  } catch (error) {
    await fs.rm(partial, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}
function parseRecord(value: unknown, id: string): EditExportRecord | null {
  const row = value as Partial<EditExportRecord> | null;
  if (!row || row.version !== 1 || row.id !== id || !["preview", "interchange", "archive"].includes(row.kind as string) || typeof row.file !== "string" || !FILE.test(row.file)
    || typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.sha256) || !Number.isSafeInteger(row.byteLength) || typeof row.createdAt !== "string" || typeof row.summary !== "string") return null;
  return row as EditExportRecord;
}
/** The project's finished exports, newest first. A folder without a readable record is not listed. */
export async function listEditExports(projectId: string): Promise<EditExportRecord[]> {
  const root = editExportProjectDir(projectId);
  const names = await fs.readdir(root).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return [] as string[]; throw error; });
  const records: EditExportRecord[] = [];
  for (const name of names) {
    if (!UUID.test(name)) continue;
    const record = await fs.readFile(path.join(root, name, "record.json"), "utf8").then(text => parseRecord(JSON.parse(text), name), () => null);
    if (record) records.push(record);
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** `GET …?file=<exportId>`: the export's file, a byte range of it, or a refusal in words. */
export async function editExportFileResponse(request: Request, projectId: string, exportId: string): Promise<Response> {
  if (!UUID.test(exportId)) return Response.json({ error: "Name an export by its id." }, { status: 400 });
  const record = (await listEditExports(projectId)).find(row => row.id === exportId);
  if (!record) return Response.json({ error: "That export is not in this project's export area." }, { status: 404 });
  const file = path.join(editExportProjectDir(projectId), record.id, record.file), stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return Response.json({ error: "The export's file is gone." }, { status: 410 });
  const type = record.file.endsWith(".mp4") ? "video/mp4" : "application/x-tar";
  const headers: Record<string, string> = { "Content-Type": type, "Accept-Ranges": "bytes", ETag: `"${record.sha256}"`, "Cache-Control": "private, max-age=31536000, immutable",
    "Content-Disposition": `${type === "video/mp4" ? "inline" : "attachment"}; filename="${record.file}"` };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let start = 0, end = stat.size - 1, status = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(stat.size - 1, Number(range[2])) : stat.size - 1;
    if (!(start <= end && start < stat.size)) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${stat.size}` } });
    status = 206; headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers["Content-Length"] = String(end - start + 1);
  const body = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}

/* ─────────────────────────────── a tar, written and read ─────────────────────────────── */

/** A POSIX ustar member header; a name over 100 bytes is split at a slash into prefix and name. */
function tarHeader(name: string, size: number, mtime: number): Buffer {
  const header = Buffer.alloc(512);
  let prefix = "", rest = name;
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf("/", 155);
    if (cut <= 0 || Buffer.byteLength(name.slice(cut + 1)) > 100) throw new Error(`The archive path ${name} is too long.`);
    prefix = name.slice(0, cut); rest = name.slice(cut + 1);
  }
  if (size > 0o77777777777) throw new Error(`${name} is too large for one archive member.`);
  const octal = (value: number, width: number) => value.toString(8).padStart(width - 1, "0") + "\0";
  header.write(rest, 0, 100, "utf8");
  header.write(octal(0o644, 8), 100, "ascii"); header.write(octal(0, 8), 108, "ascii"); header.write(octal(0, 8), 116, "ascii");
  header.write(octal(size, 12), 124, "ascii"); header.write(octal(Math.floor(mtime / 1000), 12), 136, "ascii");
  header.fill(" ", 148, 156); header.write("0", 156, "ascii");
  header.write("ustar\0", 257, "ascii"); header.write("00", 263, "ascii");
  header.write("zerobandwidth", 265, "ascii"); header.write("zerobandwidth", 297, "ascii");
  header.write(prefix, 345, 155, "utf8");
  let sum = 0; for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return header;
}
class TarWriter {
  private readonly handle: Awaited<ReturnType<typeof fs.open>>;
  private readonly mtime: number;
  private constructor(handle: Awaited<ReturnType<typeof fs.open>>, mtime: number) { this.handle = handle; this.mtime = mtime; }
  static async open(file: string): Promise<TarWriter> { return new TarWriter(await fs.open(file, "wx", 0o600), Date.now()); }
  async add(name: string, bytes: Uint8Array): Promise<void> {
    await this.handle.write(tarHeader(name, bytes.length, this.mtime));
    await this.handle.write(bytes);
    const pad = (512 - (bytes.length % 512)) % 512;
    if (pad) await this.handle.write(Buffer.alloc(pad));
  }
  async close(): Promise<void> { await this.handle.write(Buffer.alloc(1024)); await this.handle.close(); }
}
/** Every member of a ustar archive: its path, size and the SHA-256 of its bytes. */
export async function readEditTar(file: string): Promise<{ path: string; size: number; sha256: string }[]> {
  const handle = await fs.open(file, "r"), members: { path: string; size: number; sha256: string }[] = [];
  try {
    const header = Buffer.alloc(512);
    for (let at = 0; ;) {
      const { bytesRead } = await handle.read(header, 0, 512, at);
      if (bytesRead < 512 || header.every(byte => byte === 0)) break;
      let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
      if (parseInt(header.toString("ascii", 148, 155), 8) !== sum) throw new Error(`A damaged archive header at ${at}.`);
      const text = (from: number, length: number) => header.toString("utf8", from, from + length).replace(/\0[\s\S]*$/, "");
      const size = parseInt(text(124, 12), 8), prefix = text(345, 155), name = text(0, 100);
      const body = Buffer.alloc(size);
      if (size) await handle.read(body, 0, size, at + 512);
      members.push({ path: prefix ? `${prefix}/${name}` : name, size, sha256: sha256Of(body) });
      at += 512 + Math.ceil(size / 512) * 512;
    }
  } finally { await handle.close(); }
  return members;
}

/* ─────────────────────────────── the cut, its scenes and its takes ─────────────────────────────── */

async function requireProject(projectId: string): Promise<Project> {
  const project = await getProjectReadOnly(projectId);
  if (!project) throw new EditExportError(404, "Project not found.");
  return project;
}
/** The cut the artist pressed on: the current history entry, refused when the cut has moved since. */
function cutOf(project: Project, entryId: unknown): { editor: ProjectEditor; sequence: EditSequence; plan: EditSequencePlan } {
  const editor = project.editor;
  if (!editor) throw new EditExportError(409, "Start the cut before exporting it.");
  if (typeof entryId !== "string" || entryId !== editor.cursor) throw new EditExportError(409, `The cut changed since you pressed (it is at revision ${editor.revision} now). Nothing was written; press again to export what you see.`);
  const sequence = currentEditSequence(editor);
  if (!sequence) throw new EditExportError(422, "The saved sequence history is invalid. Its original records have been preserved.");
  const plan = planEditSequence(sequence);
  if (!plan.durationFrames) throw new EditExportError(409, "Place footage on the cut before exporting it.");
  return { editor, sequence, plan };
}
const usedSources = (sequence: EditSequence) => sequence.sources.filter(source => sequence.instances.some(instance => instance.sourceId === source.id));
/** The sources whose PICTURE the cut plays (on a picture track that plays). */
function pictureSources(sequence: EditSequence): EditSource[] {
  const active = editActiveTrackIds(sequence.tracks), pictures = new Set(sequence.tracks.filter(track => track.kind === "video" && active.has(track.id)).map(track => track.id));
  return usedSources(sequence).filter(source => sequence.instances.some(instance => instance.sourceId === source.id && pictures.has(instance.trackId)));
}

/** Each shot's scene: the Director's scene (number and id) on a Film, else the shot's own scene number. */
function sceneMap(project: Project): Map<string, { sceneId: string | null; sceneNumber: number | null }> {
  const scenes = new Map<string, { sceneId: string | null; sceneNumber: number | null }>();
  try {
    const artifacts = listProjectPlanningArtifacts(project.id).filter(row => row.status === "accepted")
      .map(row => ({ id: row.id, kind: row.kind, key: row.key, version: row.version, status: row.status, stale: false, content: row.content }));
    const timeline = filmTimeline({ preview: filmPlanPreview({ artifacts }), panels: project.storyboardBoard?.panels ?? [], shots: project.shots, sequence: null });
    for (const ribbon of timeline?.ribbons ?? []) for (const slot of ribbon.slots) if (slot.shot)
      scenes.set(slot.shot.id, { sceneId: slot.shot.film?.directorSceneId ?? ribbon.id ?? slot.shot.film?.sceneId ?? null, sceneNumber: ribbon.number });
  } catch { /* A plan that does not read leaves each shot its own scene number. */ }
  for (const shot of project.shots) if (!scenes.has(shot.id)) scenes.set(shot.id, { sceneId: shot.film?.directorSceneId ?? shot.film?.sceneId ?? null, sceneNumber: shot.sceneNumber ?? null });
  return scenes;
}
const sameRef = (a: ComfyRef | null | undefined, b: ComfyRef | null | undefined) => !!a && !!b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output");

/** The media folder: one file per distinct take or sound the cut plays, named by scene, shot, take and SHA-256. */
export function editInterchangeMediaFor(project: Project, sequence: EditSequence): EditInterchangeMedia[] {
  const scenes = sceneMap(project), stacks = new Map<string, ReturnType<typeof takeStack>>(), names = new Set<string>();
  const stackOf = (shotId: string) => {
    if (!stacks.has(shotId)) {
      const shot = project.shots.find(row => row.id === shotId);
      stacks.set(shotId, shot ? takeStack(shot, readShotTakeRuns(project.id, shot.id, TAKE_STACK_RUN_LIMIT)) : { stills: [], clips: [], selectedStill: null, selectedClip: null, live: null });
    }
    return stacks.get(shotId)!;
  };
  const groups = new Map<string, EditSource[]>();
  for (const source of usedSources(sequence)) groups.set(source.sha256, [...groups.get(source.sha256) ?? [], source]);
  return [...groups.values()].map(group => {
    const source = group[0], shot = source.shotId ? project.shots.find(row => row.id === source.shotId) ?? null : null;
    const scene = shot ? scenes.get(shot.id) ?? null : null;
    const entry = shot ? stackOf(shot.id).clips.find(row => (row.sha256 && row.sha256 === source.sha256) || (source.clipRunId && row.runId === source.clipRunId) || sameRef(row.ref, source.ref)) ?? null : null;
    const extension = path.extname(source.ref.filename).slice(1);
    let file = editInterchangeMediaName({ kind: source.kind, sceneNumber: scene?.sceneNumber ?? null, shotNumber: shot?.index ?? null, take: entry ? takeName(entry) : null,
      sha256: source.sha256, label: source.label, extension });
    for (let n = 2; names.has(file); n++) file = file.replace(/(\.[^.]+)$/, `-${n}$1`);
    names.add(file);
    return { sourceIds: group.map(row => row.id), file, kind: source.kind, sha256: source.sha256, byteLength: source.byteLength, frameCount: source.frameCount,
      fpsNumerator: source.fpsNumerator, fpsDenominator: source.fpsDenominator, hasAudio: source.hasAudio, runId: source.clipRunId ?? null, shotId: source.shotId,
      planShotId: shot?.film?.shotId ?? null, sceneId: scene?.sceneId ?? null, sceneNumber: scene?.sceneNumber ?? null, shotNumber: shot?.index ?? null,
      take: entry ? takeName(entry) : null, label: source.label, lane: editAiTakeKind(entry?.packageId) };
  });
}

/* ─────────────────────────────── preview ─────────────────────────────── */

function proxyCached(sha256: string): Promise<boolean> {
  return fs.access(path.join(editMediaCacheDir(), sha256.slice(0, 2), `${sha256}.${EDIT_MEDIA_VERSION}.proxy.mp4`)).then(() => true, () => false);
}

/** PREVIEW: the draft at 960 px through the master's graph, from proxies where they can be made. */
export async function writeEditPreview(projectId: string, entryId: unknown): Promise<EditExportRecord> {
  return exclusively(projectId, "preview", async progress => {
    const project = await requireProject(projectId), { editor, sequence } = cutOf(project, entryId);
    const proxies = new Map<string, Uint8Array>(), pictures = pictureSources(sequence);
    for (const source of pictures) {
      if (proxies.has(source.sha256)) continue;
      /* Where a frame-exact proxy cannot be made (too large, a damaged file), the exact take is decoded instead. */
      const bytes = await editMediaBytes(source, "proxy").catch(() => null);
      if (bytes) proxies.set(source.sha256, bytes);
    }
    return publish(projectId, "preview", async dir => {
      const file = `${slugOf(sequence.name)}-draft.mp4`;
      const { renderEditSequenceDraft } = await import("./edit-sequence-render");
      const result = await renderEditSequenceDraft(sequence, path.join(dir, file), { proxies, slate: `${sequence.name} · revision ${editor.revision}`, progress });
      const distinct = new Set(pictures.map(source => source.sha256)).size;
      return { file, entryId: editor.cursor, sequenceSha256: editSequenceDigest(sequence), sequenceName: sequence.name, revision: editor.revision,
        summary: `${result.width} × ${result.height} · ${(result.frames / sequence.fps).toFixed(2)} s · draft · ${result.proxies} of ${distinct} picture${distinct === 1 ? "" : "s"} from proxies` };
    });
  });
}

/* ─────────────────────────────── interchange ─────────────────────────────── */

/** INTERCHANGE: the four formats, the media folder of exact takes and its manifest, in one tar. */
export async function writeEditInterchange(projectId: string, entryId: unknown): Promise<EditExportRecord> {
  return exclusively(projectId, "interchange", async () => {
    const project = await requireProject(projectId), { editor, sequence, plan } = cutOf(project, entryId);
    const media = editInterchangeMediaFor(project, sequence);
    const big = media.find(file => file.byteLength > EDIT_MEDIA_MAX_BYTES);
    if (big) throw new EditExportError(413, `${big.label} is larger than the 1 GiB an export copies.`);
    /* Written, read back by each format's own reader and compared with the plan before anything is stored. */
    const { files, notes } = editInterchangeFiles({ sequence, plan, media });
    return publish(projectId, "interchange", async dir => {
      const base = `${slugOf(sequence.name)}-interchange`, file = `${base}.tar`, tar = await TarWriter.open(path.join(dir, file));
      const manifestFiles: EditInterchangeManifest["files"][number][] = [], formats: EditInterchangeManifest["formats"][number][] = [];
      try {
        for (const format of Object.keys(files) as EditInterchangeFormat[]) {
          const bytes = Buffer.from(files[format], "utf8");
          await tar.add(`${base}/${EDIT_INTERCHANGE_FILES[format]}`, bytes);
          formats.push({ path: EDIT_INTERCHANGE_FILES[format], format, sha256: sha256Of(bytes) });
        }
        for (const row of media) {
          const source = sequence.sources.find(entry => entry.id === row.sourceIds[0])!;
          const exact = await readExactLocalArtifactBytes(source.ref, { sha256: row.sha256, byteLength: row.byteLength });
          if (sha256Of(exact.bytes) !== row.sha256) throw new Error(`${row.file} no longer has the bytes the cut froze.`);
          await tar.add(`${base}/media/${row.file}`, exact.bytes);
          manifestFiles.push({ path: `media/${row.file}`, sha256: row.sha256, byteLength: row.byteLength, runId: row.runId, shotId: row.shotId, planShotId: row.planShotId,
            sceneId: row.sceneId, take: row.take, label: row.label, lane: row.lane });
        }
        const manifest: EditInterchangeManifest = { version: 1, sequence: { id: sequence.id, name: sequence.name, fps: sequence.fps, width: sequence.width, height: sequence.height,
          durationFrames: plan.durationFrames, sha256: editSequenceDigest(sequence), entryId: editor.cursor }, files: manifestFiles, formats, notes };
        await tar.add(`${base}/manifest.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"));
      } finally { await tar.close(); }
      /* The bundle, read back: every take in it hashes to the manifest's digest. */
      const members = await readEditTar(path.join(dir, file));
      for (const row of manifestFiles) if (members.find(member => member.path === `${base}/${row.path}`)?.sha256 !== row.sha256) throw new Error(`${row.path} did not land in the bundle byte for byte.`);
      const flat = (Object.keys(notes) as EditInterchangeFormat[]).flatMap(format => notes[format].map(note => `${EDIT_INTERCHANGE_FILES[format]}: ${note}`));
      return { file, entryId: editor.cursor, sequenceSha256: editSequenceDigest(sequence), sequenceName: sequence.name, revision: editor.revision,
        summary: `.otio · FCPXML · FCP7 XML · EDL · ${media.length} file${media.length === 1 ? "" : "s"} in media/ (${editExportBytes(media.reduce((sum, row) => sum + row.byteLength, 0))})`, notes: flat };
    });
  });
}

/* ─────────────────────────────── the project archive ─────────────────────────────── */

export interface EditArchiveMember {
  readonly path: string;
  readonly size: number;
  readonly kind: "json" | "file";
  readonly ref?: ComfyRef;
  /** The digest a record states for this file (the Run's output, the cut's frozen source), when one does. */
  readonly recorded?: string | null;
  readonly runId?: string | null;
  readonly shotId?: string | null;
  readonly json?: () => Buffer;
}
export interface EditArchivePlan {
  readonly root: string;
  readonly members: readonly EditArchiveMember[];
  /** Files the project names that the archive leaves out, and why. */
  readonly leftOut: readonly { readonly name: string; readonly why: string }[];
  readonly bytes: number;
  readonly files: number;
}
/** The project record with any secret-looking field withheld. */
function redacted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redacted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, EDIT_ARCHIVE_SECRET_FIELD.test(key) ? "[withheld]" : redacted(entry)]));
  return value;
}
const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
const segment = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_").slice(0, 80) || "_";
function pinsOf(receipt: ReturnType<typeof readGenerationReceipt>) {
  const pkg = (receipt.links?.["workflow-package"]?.latestEvent?.payload ?? null) as Record<string, unknown> | null;
  const graph = (receipt.links?.["submitted-graph"]?.latestEvent?.payload ?? null) as Record<string, unknown> | null;
  const manifest = (pkg?.modelManifest ?? null) as Record<string, unknown> | null;
  return { packageId: pkg?.packageId ?? null, revisionId: pkg?.revisionId ?? null, rawSourceSha256: pkg?.rawSourceSha256 ?? null, sourceGraphSha256: pkg?.sourceGraphSha256 ?? null,
    submittedGraphSha256: graph?.graphSha256 ?? null, modelManifestSha256: manifest?.manifestSha256 ?? null, modelManifest: manifest };
}

/**
 * WHAT THE ARCHIVE HOLDS, BEFORE THE PRESS (sizes from the file system, nothing read whole): the project record, every
 * planning version, every Run's receipt and pins, every take and sound the project names, and the manifest. A file
 * enters only when the PROJECT NAMES IT and it resolves to a single-link regular file inside its ComfyUI root, under a
 * name that is not an audit document or a secret; everything else the project names is listed as left out, with why.
 */
export async function planProjectArchive(project: Project): Promise<EditArchivePlan> {
  const root = `${segment(project.slug || project.id)}-archive`, members: EditArchiveMember[] = [], leftOut: { name: string; why: string }[] = [];
  members.push({ path: "project.json", kind: "json", size: 0, json: () => json(redacted(project)) });
  let artifacts: ReturnType<typeof listProjectPlanningArtifacts> = [];
  try { artifacts = listProjectPlanningArtifacts(project.id); } catch { /* No planning tables: no planning versions. */ }
  for (const row of artifacts) members.push({ path: `planning/${segment(row.kind)}${row.key ? `/${segment(row.key)}` : ""}/v${row.version}-${segment(row.status)}.json`, kind: "json", size: 0, json: () => json(row) });
  /* Every Run of every shot, with its receipt, and the files those Runs wrote. */
  const runs = project.shots.flatMap(shot => readShotTakeRuns(project.id, shot.id, 200).map(run => ({ shot, run })));
  const receipts = new Map<string, ReturnType<typeof readGenerationReceipt>>();
  for (const { run } of runs) if (!receipts.has(run.runId)) receipts.set(run.runId, readGenerationReceipt(run.runId));
  for (const [runId, receipt] of receipts) members.push({ path: `receipts/${segment(runId)}.json`, kind: "json", size: 0, json: () => Buffer.from(`${canonicalReceiptJson(receipt as unknown as JsonValue)}\n`, "utf8") });
  const pins = runs.map(({ shot, run }) => ({ runId: run.runId, shotId: shot.id, kind: run.kind, status: run.status, ...pinsOf(receipts.get(run.runId)!) }));
  members.push({ path: "pins.json", kind: "json", size: 0, json: () => json({ version: 1, note: "The Workflow Package, graph and model manifest each Run was pinned to, from its receipt.", runs: pins }) });
  /* The files the project names. */
  const seen = new Set<string>(), named: { ref: ComfyRef; folder: string; recorded: string | null; runId: string | null; shotId: string | null }[] = [];
  const name = (ref: ComfyRef | null | undefined, folder: string, extra: { recorded?: string | null; runId?: string | null; shotId?: string | null } = {}) => {
    if (!ref || typeof ref.filename !== "string") return;
    const key = `${ref.type ?? "output"}:${ref.subfolder ?? ""}/${ref.filename}`;
    if (seen.has(key)) return;
    seen.add(key); named.push({ ref, folder, recorded: extra.recorded ?? null, runId: extra.runId ?? null, shotId: extra.shotId ?? null });
  };
  for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
    const folder = `takes/${String(shot.index).padStart(2, "0")}-${segment(shot.id).slice(0, 8)}`;
    for (const { run } of runs.filter(row => row.shot.id === shot.id && row.run.status === "succeeded")) name(run.output, folder, { recorded: run.sha256, runId: run.runId, shotId: shot.id });
    for (const ref of [shot.keyframe, shot.clip, shot.originalClip, shot.audio, shot.referenceImage, shot.output, ...(shot.takes ?? []).map(take => take.clip)]) name(ref, folder, { shotId: shot.id });
  }
  for (const ref of [project.song?.ref, project.voiceover?.ref, ...(project.editorAudio ?? []).map(row => row.ref)]) name(ref, "audio");
  for (const entry of project.editor?.history ?? []) for (const source of entry.sequence.sources) name(source.ref, "takes/cut", { recorded: source.sha256, runId: source.clipRunId, shotId: source.shotId });
  const roots = await Promise.all([OUTPUT_DIR, INPUT_DIR].map(dir => fs.realpath(dir).catch(() => path.resolve(dir))));
  const paths = new Set<string>();
  for (const row of named) {
    const label = `${row.ref.subfolder ? `${row.ref.subfolder}/` : ""}${row.ref.filename}`;
    const refusal = editArchiveRefusal(row.ref.filename) ?? (/(^|[\\/])\.\.([\\/]|$)/.test(`${row.ref.subfolder ?? ""}/${row.ref.filename}`) ? "it names a parent folder" : null);
    if (refusal) { leftOut.push({ name: label, why: refusal }); continue; }
    const file = refToPath(row.ref), stat = await fs.lstat(file).catch(() => null);
    if (!stat) { leftOut.push({ name: label, why: "the file is gone" }); continue; }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) { leftOut.push({ name: label, why: "not a plain file" }); continue; }
    const real = await fs.realpath(file).catch(() => null), root = roots[row.ref.type === "input" ? 1 : 0];
    if (!real || !(real === root || real.startsWith(`${root}${path.sep}`))) { leftOut.push({ name: label, why: "outside the project's media folders" }); continue; }
    if (stat.size > EDIT_MEDIA_MAX_BYTES) { leftOut.push({ name: label, why: "larger than 1 GiB" }); continue; }
    let member = `${row.folder}/${segment(path.basename(row.ref.filename))}`;
    for (let n = 2; paths.has(member); n++) member = `${row.folder}/${n}-${segment(path.basename(row.ref.filename))}`;
    paths.add(member);
    members.push({ path: member, kind: "file", size: stat.size, ref: row.ref, recorded: row.recorded, runId: row.runId, shotId: row.shotId });
  }
  const sized = members.map(member => member.kind === "json" ? { ...member, size: member.json!().length } : member);
  const manifestEstimate = 2048 + sized.length * 360 + leftOut.length * 160;
  const bytes = sized.reduce((sum, member) => sum + 512 + Math.ceil(member.size / 512) * 512, 0) + 512 + Math.ceil(manifestEstimate / 512) * 512 + 1024;
  return { root, members: sized, leftOut, bytes, files: sized.length + 1 };
}

/** PROJECT ARCHIVE: the plan above, written as one tar with a manifest of every member's SHA-256 last. */
export async function writeProjectArchive(projectId: string): Promise<EditExportRecord> {
  return exclusively(projectId, "archive", async () => {
    const project = await requireProject(projectId), plan = await planProjectArchive(project);
    const area = editExportProjectDir(projectId);
    await fs.mkdir(area, { recursive: true, mode: 0o700 });
    const room = await fs.statfs(area).then(stat => stat.bavail * stat.bsize, () => Number.POSITIVE_INFINITY);
    if (room < plan.bytes + 1024 ** 3) throw new EditExportError(507, `The archive needs ${editExportBytes(plan.bytes)} and the export area has ${editExportBytes(room)} free; it keeps 1 GB spare. Nothing was written.`);
    return publish(projectId, "archive", async dir => {
      const file = `${plan.root}.tar`, tar = await TarWriter.open(path.join(dir, file)), written: Record<string, unknown>[] = [];
      try {
        for (const member of plan.members) {
          if (member.kind === "json") {
            const bytes = member.json!();
            await tar.add(`${plan.root}/${member.path}`, bytes);
            written.push({ path: member.path, sha256: sha256Of(bytes), byteLength: bytes.length });
            continue;
          }
          const exact = await readLocalArtifactWithIdentity(member.ref!);
          await tar.add(`${plan.root}/${member.path}`, exact.bytes);
          written.push({ path: member.path, sha256: exact.sha256, byteLength: exact.byteLength, runId: member.runId ?? null, shotId: member.shotId ?? null,
            ...(member.recorded ? { recordedSha256: member.recorded, matchesRecord: member.recorded === exact.sha256 } : {}) });
        }
        await tar.add(`${plan.root}/manifest.json`, json({ version: 1, project: { id: project.id, name: project.name, slug: project.slug }, createdAt: new Date().toISOString(),
          note: "Every file in this archive with its SHA-256; files the project names that were left out, and why. Takes are copied byte for byte.", files: written, leftOut: plan.leftOut }));
      } finally { await tar.close(); }
      const members = await readEditTar(path.join(dir, file));
      for (const row of written) if (members.find(member => member.path === `${plan.root}/${row.path}`)?.sha256 !== row.sha256) throw new Error(`${String(row.path)} did not land in the archive byte for byte.`);
      const takes = plan.members.filter(member => member.kind === "file").length;
      return { file, entryId: project.editor?.cursor ?? null, sequenceSha256: null, sequenceName: null, revision: project.editor?.revision ?? null,
        summary: `${plan.files} files · ${takes} take${takes === 1 ? "" : "s"} and sounds · ${plan.members.filter(member => member.path.startsWith("receipts/")).length} receipts · ${plan.members.filter(member => member.path.startsWith("planning/")).length} planning versions${plan.leftOut.length ? ` · ${plan.leftOut.length} left out` : ""}` };
    });
  });
}

/* ─────────────────────────────── what the panel reads ─────────────────────────────── */

export async function editExportReading(projectId: string): Promise<EditExportReading> {
  const project = await requireProject(projectId), exports = await listEditExports(projectId), editor = project.editor, sequence = currentEditSequence(editor);
  let cut: EditExportReading["cut"] = null;
  if (editor && sequence) {
    const plan = planEditSequence(sequence), pictures = [...new Map(pictureSources(sequence).map(source => [source.sha256, source])).values()];
    const ready = (await Promise.all(pictures.map(source => proxyCached(source.sha256)))).filter(Boolean).length;
    const files = [...new Map(usedSources(sequence).map(source => [source.sha256, source])).values()], bytes = files.reduce((sum, source) => sum + source.byteLength, 0);
    const size = editPreviewSize(sequence.width, sequence.height);
    cut = { entryId: editor.cursor, revision: editor.revision,
      preview: { width: size.width, height: size.height, pictures: pictures.length, proxiesReady: ready, estimate: editExportEstimate("preview", { plan, proxiesMissing: pictures.length - ready }).words },
      master: { width: sequence.width, height: sequence.height, estimate: editExportEstimate("master", { plan }).words },
      interchange: { files: files.length, bytes, estimate: editExportEstimate("interchange", { bytes }).words } };
  }
  return { exports, busy: editExportBusy(), master: editMasterRunning(projectId), cut };
}
/** The archive's size and contents before the press. */
export async function editArchiveReading(projectId: string): Promise<EditArchiveReading> {
  const plan = await planProjectArchive(await requireProject(projectId));
  return { files: plan.files, bytes: plan.bytes, takes: plan.members.filter(member => member.kind === "file").length, receipts: plan.members.filter(member => member.path.startsWith("receipts/")).length,
    planning: plan.members.filter(member => member.path.startsWith("planning/")).length, leftOut: plan.leftOut, estimate: editExportEstimate("archive", { bytes: plan.bytes }).words };
}

/** The route's one boundary: run, answer JSON, and turn refusals into their status. */
export async function editExportResponse(run: () => Promise<unknown>): Promise<Response> {
  try { return Response.json(await run(), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) {
    const status = error instanceof EditExportError ? error.status : 422;
    /* A typed refusal keeps its words; an unexpected failure's text goes to the server log (P0 #18). */
    return Response.json({ error: refusalText(error, "The export failed.", "An Editor export failed") }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
