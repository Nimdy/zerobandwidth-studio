import "server-only";
import { filmCutPlacement } from "@/lib/projects/film-clip-handle";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { ASPECT_CANVAS } from "@/lib/comfy/ffmpeg";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance } from "./destructive-admission";
import { editSequenceDigest, editSequenceSourceCandidates, projectEditSequenceExpected } from "./edit-sequence-authority";
import { applyEditSequenceCommand, parseEditSequenceCommand, planEditSequence, type EditInstance, type EditSequence, type EditSource, type EditTrack } from "./edit-sequence";
import { currentEditSequence, EDIT_SEQUENCE_COMMAND_LIMIT, EditSequenceRefusalError, EditSequenceVerdictError, type EditSequencePostInput, type EditSequenceReading, type EditSourceImport, type EditStateChange } from "./edit-sequence-state";
import { EDIT_DIALOGUE_TRACK_ID, editDialogueTrack, editNewClipSound, importedEditSource } from "./edit-sequence-updates";
import { editReframeSequence, editSequenceAspect } from "./edit-export";
import { beginEditMaster } from "./edit-export-progress";
import { probeEditSequenceSource, verifyEditSequenceSource, verifyEditSequenceSourceBytes } from "./edit-sequence-media";
import { identifyLocalArtifact } from "./local-artifact-identity";
import { parseTimelineEdit, timelineEditDurationFrames, timelineEditMatchesTake, timelineEditRetainedFrames } from "./timeline-edit";
import { projectSongAmbienceGain } from "./project-song";
import { projectExportSource } from "./export-source";
import { listMultishotPieceRefs } from "./ingredients-store";
import { commitProjectEditSequence, EditSequenceConflictError, getProjectReadOnly, settleProjectEditSequenceExport } from "./store";
import type { Project } from "./types";
import { isTypedRefusal, refusalText } from "@/lib/server/refusal-text";

class EditSequenceCommandError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
async function requireProject(id: string): Promise<Project> {
  const project = await getProjectReadOnly(id);
  if (!project) throw new EditSequenceCommandError("Project not found.", 404);
  return project;
}
/**
 * The reading every sequence answer carries. Its source bin marks the shots' multi-shot pieces (`wholeTake`), read from
 * their candidate records, so a piece enters the cut whole; a store that cannot be read marks none, as before.
 */
async function readingOf(project: Project, includeProject = false): Promise<EditSequenceReading> {
  const editor = project.editor ?? null, sequence = currentEditSequence(editor);
  if (editor && !sequence) throw new EditSequenceCommandError("The saved sequence history is invalid. Its original records have been preserved.", 422);
  const pieces = await listMultishotPieceRefs(project.id).catch(() => []);
  return { editor, sequence, plan: sequence ? planEditSequence(sequence) : null, expected: projectEditSequenceExpected(project),
    sources: editSequenceSourceCandidates(project, pieces), ...(includeProject ? { project } : {}) };
}
export async function getEditSequenceReading(projectId: string): Promise<EditSequenceReading> {
  return readingOf(await requireProject(projectId));
}
/** The reading every sequence answer carries, with the project when asked (the master verdict's answer is the same). */
export function editSequenceReadingOf(project: Project, includeProject = false): Promise<EditSequenceReading> {
  return readingOf(project, includeProject);
}
function parseInput(value: unknown): EditSequencePostInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new EditSequenceCommandError("Invalid edit command.", 400);
  const row = value as Record<string, unknown>;
  if (typeof row.expected !== "string" || !/^[a-f0-9]{64}$/.test(row.expected)
    || typeof row.requestId !== "string" || !/^[a-zA-Z0-9:_-]{8,160}$/.test(row.requestId)) throw new EditSequenceCommandError("The current sequence identity and a stable request identity are required.", 400);
  const identity = { expected: row.expected, requestId: row.requestId };
  const exact = (allowed: string[]) => Object.keys(row).every(key => ["action", "expected", "requestId", ...allowed].includes(key));
  const name = (value: unknown) => typeof value === "string" && value.trim().length > 0 && value.length <= 160 && !/[\x00-\x1f\x7f]/.test(value);
  if (row.action === "create" && exact(["from", "name"]) && (row.from === "current-cut" || row.from === "empty") && (row.name === undefined || name(row.name)))
    return { ...identity, action: row.action, from: row.from, ...(row.name !== undefined ? { name: row.name as string } : {}) };
  if (row.action === "import-source" && exact(["sourceKey"]) && typeof row.sourceKey === "string" && /^[a-f0-9]{64}$/.test(row.sourceKey))
    return { ...identity, action: row.action, sourceKey: row.sourceKey };
  if (row.action === "commands" && exact(["label", "commands", "imports"]) && Array.isArray(row.commands) && row.commands.length > 0 && row.commands.length <= EDIT_SEQUENCE_COMMAND_LIMIT && (row.label === undefined || name(row.label))) {
    const commands = row.commands.map(parseEditSequenceCommand);
    if (commands.some(command => !command || command.kind === "insert" && command.source)) throw new EditSequenceCommandError("Use valid edit operations and sources imported from this project's source bin.", 400);
    const imports = row.imports === undefined ? undefined : parseImports(row.imports);
    if (imports === null) throw new EditSequenceCommandError("Each imported take names one source-bin entry and one new source identity.", 400);
    return { ...identity, action: row.action, commands: commands as NonNullable<typeof commands[number]>[], ...(row.label !== undefined ? { label: row.label as string } : {}), ...(imports ? { imports } : {}) };
  }
  if ((row.action === "undo" || row.action === "redo" || row.action === "export") && exact([])) return { ...identity, action: row.action };
  if (row.action === "save-version" && exact(["name"]) && name(row.name)) return { ...identity, action: row.action, name: row.name as string };
  if (row.action === "restore-version" && exact(["versionId"]) && name(row.versionId)) return { ...identity, action: row.action, versionId: row.versionId as string };
  if (row.action === "aspect-version" && exact(["aspect", "name"]) && (row.aspect === "16:9" || row.aspect === "9:16" || row.aspect === "1:1") && name(row.name))
    return { ...identity, action: row.action, aspect: row.aspect, name: row.name as string };
  throw new EditSequenceCommandError("Invalid or unsupported edit command.", 400);
}
function parseImports(value: unknown): EditSourceImport[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 20) return null;
  const rows = value.map(row => row && typeof row === "object" && !Array.isArray(row) && Object.keys(row).length === 2
    && typeof row.sourceKey === "string" && /^[a-f0-9]{64}$/.test(row.sourceKey)
    && typeof row.sourceId === "string" && /^[a-zA-Z0-9:_-]{8,160}$/.test(row.sourceId) ? { sourceKey: row.sourceKey as string, sourceId: row.sourceId as string } : null);
  return rows.every(row => row) && new Set(rows.map(row => row!.sourceId)).size === rows.length && new Set(rows.map(row => row!.sourceKey)).size === rows.length ? rows as EditSourceImport[] : null;
}
function usedSources(sequence: EditSequence): EditSource[] {
  return sequence.sources.filter(source => sequence.instances.some(instance => instance.sourceId === source.id));
}
const verifyBytes = async (sources: readonly EditSource[]) => { for (const source of sources) await verifyEditSequenceSourceBytes(source); };

async function createSequence(project: Project, from: "current-cut" | "empty", name?: string): Promise<EditSequence> {
  const cut = from === "current-cut" ? projectExportSource(project).plan : null;
  const fps = cut?.fps ?? project.timelineEditMode?.fps ?? Math.max(1, Math.min(60, Math.round(project.fps) || 24));
  const canvas = ASPECT_CANVAS[project.aspect];
  const tracks: EditTrack[] = [
    { id: "v1", kind: "video", label: "V1 · Picture", order: 0, muted: false, solo: false, locked: false, gain: 1 },
    { id: "v2", kind: "video", label: "V2 · Overlay", order: 1, muted: false, solo: false, locked: false, gain: 1 },
    /* A1 carries each clip's own sound; the Film editor and the Edit stage call it the same (take 3, 2026-11-20: a new cut said
       "A1 · Ambience" beside the editor's "A1 · Clip sound"). A cut saved with the old label keeps it. */
    { id: "a1", kind: "audio", label: "A1 · Clip sound", order: 0, muted: false, solo: false, locked: false, gain: project.song ? projectSongAmbienceGain(project.song) : 1 },
    { id: "a2", kind: "audio", label: "A2 · Music", order: 1, muted: false, solo: false, locked: false, gain: 1 },
    { id: "a3", kind: "audio", label: "A3 · Narration", order: 2, muted: false, solo: false, locked: false, gain: 1 },
    /* P6: imported sounds. A cut started before this track existed adds it with its first sound (`add-track`). */
    { id: "a4", kind: "audio", label: "A4 · SFX", order: 3, muted: false, solo: false, locked: false, gain: 1 },
  ];
  const sources: EditSource[] = [], instances: EditInstance[] = [], candidates = editSequenceSourceCandidates(project);
  /* Where each sound track's last item ends: a sound joins the one before it only where that one meets it on its track. */
  const soundEnds = new Map<string, number>();
  let cursor = 0;
  if (from === "current-cut") {
    let previousScene: string | null = null;
    for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
      /* A Film shot's Director scene; a change from the shot before is a scene change (`filmCutPlacement`). */
      const scene = shot.film?.directorSceneId ?? null, sceneChange = previousScene !== null && scene !== null && scene !== previousScene;
      previousScene = scene;
      if (!shot.clip) throw new EditSequenceCommandError(`“${shot.label}” has no selected clip. Choose an empty sequence or complete this Shot first.`, 409);
      const candidate = candidates.find(row => row.kind === "video" && row.shotId === shot.id && row.takeRunId === (shot.clipRunId ?? null)
        && JSON.stringify(row.ref) === JSON.stringify(shot.clip));
      if (!candidate) throw new EditSequenceCommandError("The selected take is unavailable in the project source bin.", 409);
      const source = await probeEditSequenceSource(candidate, randomUUID());
      sources.push(source);
      const existing = parseTimelineEdit(shot.clipEdit);
      if (project.timelineEditMode && (!existing || !timelineEditMatchesTake(existing, shot.clip, shot.clipRunId))) throw new EditSequenceCommandError("A saved frame cut belongs to a different take. Review the Shot cut first.", 409);
      if (existing && (existing.source.sha256 !== source.sha256 || existing.source.byteLength !== source.byteLength
        || existing.source.frameCount !== source.frameCount || existing.source.fpsNumerator !== source.fpsNumerator
        || existing.source.fpsDenominator !== source.fpsDenominator)) throw new EditSequenceCommandError("The selected clip no longer matches the saved cut's exact source.", 409);
      const legacy = cut!.clips.find(row => row.shotId === shot.id)!;
      if (!existing && (legacy.transitionInSeconds ?? 0) > 0) throw new EditSequenceCommandError("This legacy cut uses a seconds-based transition. Start an empty sequence to rebuild that join with source handles; its original cut remains saved.", 409);
      const placed = filmCutPlacement({ source, fps, slotSeconds: legacy.seconds ?? null, startSeconds: legacy.startSeconds ?? 0, sceneChange });
      const inFrame = existing ? existing.inFrame : placed.inFrame;
      if (inFrame >= source.frameCount) throw new EditSequenceCommandError("The legacy slip starts beyond the source take. Review that Shot first.", 409);
      const edit = existing ?? { version: 1 as const, source, inFrame, outFrame: placed.outFrame, holdFrames: placed.holdFrames, outputFps: fps,
        ...(placed.overlapFrames ? { videoOverlapFrames: placed.overlapFrames } : {}) };
      const linkedId = randomUUID(), instance: EditInstance = { id: randomUUID(), sourceId: source.id, trackId: "v1", startFrame: cursor,
        inFrame: edit.inFrame, outFrame: edit.outFrame, holdFrames: edit.holdFrames, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1,
        overlapFrames: edit.videoOverlapFrames ?? 0, linkedId };
      instances.push(instance);
      /*
       * EVERY CLIP'S OWN SOUND IS IN THE CUT, SONG OR NOT (owner decision A, 2026-11-23), linked to its picture: generated
       * sound on A1 muted until the artist keeps it (or kept, where the shot opted in under the song), and a take that
       * speaks the shot's line on A5 · Dialogue at full level (`editNewClipSound`). Nothing is deleted: a muted sound is
       * one press from playing. A1's own gain under a song stays the song's ambience gain.
       */
      if (source.hasAudio) {
        const sound = editNewClipSound(shot), trackId = sound.dialogue ? EDIT_DIALOGUE_TRACK_ID : "a1";
        const meets = soundEnds.get(trackId) === instance.startFrame;
        instances.push({ ...instance, id: randomUUID(), trackId, holdFrames: 0, gain: sound.gain, overlapFrames: meets ? edit.audioOverlapFrames ?? 0 : 0 });
        soundEnds.set(trackId, instance.startFrame + timelineEditRetainedFrames(edit));
      }
      cursor += timelineEditDurationFrames(edit);
    }
    if (soundEnds.has(EDIT_DIALOGUE_TRACK_ID)) tracks.push(editDialogueTrack(4));
    for (const [audio, trackId] of [[project.song, "a2"], [project.voiceover, "a3"]] as const) {
      if (!audio) continue;
      const candidate = candidates.find(row => row.kind === "audio" && JSON.stringify(row.ref) === JSON.stringify(audio.ref))!;
      const source = await probeEditSequenceSource(candidate, randomUUID()); sources.push(source);
      const outFrame = cursor ? Math.min(source.frameCount, Math.ceil(cursor * source.fpsNumerator / (fps * source.fpsDenominator))) : source.frameCount;
      instances.push({ id: randomUUID(), sourceId: source.id, trackId, startFrame: 0, inFrame: 0, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
    }
  }
  const sequence: EditSequence = { version: 1, id: randomUUID(), name: name?.trim() || `${project.name} · Edit`, fps, width: canvas.w, height: canvas.h, sources, tracks, instances };
  planEditSequence(sequence);
  return sequence;
}

/** Shared manual/chat boundary. Every operation passes the same parser, source checks and locked CAS. */
export async function executeEditSequenceCommand(projectId: string, value: unknown): Promise<EditSequenceReading> {
  const input = parseInput(value), { expected: _expected, requestId: _requestId, ...payload } = input;
  const payloadSha256 = editSequenceDigest(payload);
  return withProjectTimelineMutationMaintenance(projectId, async () => {
    let project = await requireProject(projectId);
    const previous = project.editor?.requests.find(row => row.id === input.requestId);
    if (previous) {
      if (previous.payloadSha256 !== payloadSha256) throw new EditSequenceConflictError("That request identity was already used for a different edit.");
      if (previous.status === "failed") throw new EditSequenceCommandError(previous.error || "The previous export failed. Start a new export to try again.", 422);
      if (previous.status === "exporting") throw new EditSequenceConflictError("This export attempt was already reserved. It will not start another encode during reconnect recovery.");
      return { ...await readingOf(project, true), replayed: true, ...(previous.importedSourceId ? { importedSourceId: previous.importedSourceId } : {}) };
    }
    if (projectEditSequenceExpected(project) !== input.expected) throw new EditSequenceConflictError("The sequence or its source bin changed. Reload before applying this edit.");
    let change: EditStateChange, checkSources: readonly EditSource[] = [];
    if (input.action === "create") {
      if (project.editor) throw new EditSequenceConflictError("An edit sequence already exists.");
      const sequence = await createSequence(project, input.from, input.name);
      change = { action: "create", sequence }; checkSources = sequence.sources;
    } else if (input.action === "import-source") {
      const sequence = currentEditSequence(project.editor);
      if (!sequence) throw new EditSequenceCommandError("Start a sequence before importing a source.", 409);
      const candidate = editSequenceSourceCandidates(project).find(row => row.key === input.sourceKey);
      if (!candidate) throw new EditSequenceCommandError("The project source is no longer attached or available.", 409);
      const existing = sequence.sources.find(source => source.kind === candidate.kind && source.shotId === candidate.shotId && source.clipRunId === candidate.takeRunId
        && JSON.stringify(source.ref) === JSON.stringify(candidate.ref));
      const source = existing ?? await probeEditSequenceSource(candidate, randomUUID());
      if (existing) await verifyEditSequenceSource(existing);
      change = { action: "import-source", source }; checkSources = [source];
    } else if (input.action === "export") {
      const sequence = currentEditSequence(project.editor);
      if (!sequence || !planEditSequence(sequence).durationFrames) throw new EditSequenceCommandError("Place footage on a sequence before exporting.", 409);
      const sources = usedSources(sequence);
      /* HOW FAR (2026-11-19): the exports reading shows this master's checks and frames while the press waits. */
      const { renderEditSequence, editSequenceRenderSources } = await import("./edit-sequence-render");
      const running = beginEditMaster(projectId, project.editor!.cursor);
      try {
        running.counter.expectChecks(sources.length + editSequenceRenderSources(sequence).size);
        for (const source of sources) { await verifyEditSequenceSource(source); running.counter.checked(); }
        const exportId = randomUUID();
        // Reserve a fresh immutable namespace before FFmpeg creates anything. Partial attempts remain evidence.
        const slug = project.slug.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "export";
        await fs.mkdir(path.join(OUTPUT_DIR, "export", slug), { recursive: true });
        await fs.mkdir(path.join(OUTPUT_DIR, "export", slug, exportId), { recursive: false });
        const committed = await commitProjectEditSequence({ projectId, expected: input.expected, requestId: input.requestId, payloadSha256,
          change: { action: "reserve-export", exportId }, recheckBytes: () => verifyBytes(sources) });
        if (committed.replayed) throw new EditSequenceConflictError("This export was already reserved. It will not be encoded twice.");
        project = committed.project;
        const entryId = project.editor!.cursor;
        try {
          const ref = await renderEditSequence(sequence, slug, exportId, running.counter), identity = await identifyLocalArtifact(ref);
          await verifyBytes(sources);
          project = await settleProjectEditSequenceExport({ projectId, requestId: input.requestId, payloadSha256,
            record: { id: exportId, entryId, sequenceSha256: editSequenceDigest(sequence), ref, ...identity, createdAt: new Date().toISOString(), plan: planEditSequence(sequence) },
            recheckBytes: async () => { await verifyBytes(sources); const after = await identifyLocalArtifact(ref);
              if (after.sha256 !== identity.sha256 || after.byteLength !== identity.byteLength) throw new EditSequenceRefusalError("The export changed before publication."); } });
          // The published master is what the Director's movie review reads (2026-11-22): a Film's master is this one.
          // The hook decides whether to ask (the Spark only, once per source) and never throws; it hashes every source,
          // so it is not awaited here.
          void import("@/lib/director/quality-review-server")
            .then((owner) => owner.queueDirectorQualityReviewAfterExport(projectId, ref))
            .catch((error) => console.error("[edit-sequence] the master's quality review could not be asked for:", error));
          return await readingOf(project, true);
        } catch (error) {
          /* The export record keeps a typed refusal's words; anything else is logged by the route boundary below (P0 #18). */
          await settleProjectEditSequenceExport({ projectId, requestId: input.requestId, payloadSha256,
            error: isTypedRefusal(error) ? error.message : "Export failed.", recheckBytes: async () => {} }).catch(() => undefined);
          throw error;
        }
      } finally { running.end(); }
    } else {
      if (input.action === "undo" || input.action === "redo") change = { action: input.action };
      else if (input.action === "commands") {
        /* Takes the same edit brings in are probed here, exactly as an import is; a take already in the sequence is named, never imported twice. */
        const sequence = currentEditSequence(project.editor), candidates = editSequenceSourceCandidates(project), imported: EditSource[] = [];
        if (!sequence) throw new EditSequenceCommandError("Start an edit sequence first.", 409);
        for (const row of input.imports ?? []) {
          const candidate = candidates.find(entry => entry.key === row.sourceKey);
          if (!candidate) throw new EditSequenceCommandError("A take this edit uses is no longer in the project's source bin.", 409);
          const existing = importedEditSource(sequence, candidate);
          if (existing) throw new EditSequenceConflictError(`That take is already in the sequence as ${existing.label}. Reload and use it from there.`);
          if (sequence.sources.some(source => source.id === row.sourceId)) throw new EditSequenceCommandError("Choose a new source identity for the imported take.", 400);
          imported.push(await probeEditSequenceSource(candidate, row.sourceId));
        }
        change = { action: input.action, commands: input.commands, ...(input.label ? { label: input.label } : {}), ...(imported.length ? { sources: imported } : {}) };
      }
      else if (input.action === "restore-version") change = { action: input.action, versionId: input.versionId };
      else if (input.action === "save-version") change = { action: input.action, name: input.name };
      else if (input.action === "aspect-version") {
        /* P8: the same takes, reframed by the server for the new canvas; nothing is regenerated and nothing renders. */
        const sequence = currentEditSequence(project.editor);
        if (!sequence) throw new EditSequenceCommandError("Start an edit sequence first.", 409);
        let reframed: EditSequence;
        try { reframed = editReframeSequence(sequence, input.aspect); }
        catch (failure) {
          if (failure instanceof EditSequenceRefusalError) throw new EditSequenceCommandError(failure.message, 409);
          /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
          console.error("Reframing an edit sequence failed", failure);
          throw new EditSequenceCommandError("That reframe is not possible.", 409);
        }
        const from = editSequenceAspect(sequence) ?? `${sequence.width}×${sequence.height}`;
        change = { action: input.action, sequence: reframed, label: `Reframe ${from} to ${input.aspect}`, name: input.name, before: `${sequence.name} · ${from}` };
      }
      else throw new EditSequenceCommandError("Unsupported edit operation.", 400);
      const sequence = currentEditSequence(project.editor);
      if (!sequence) throw new EditSequenceCommandError("Start an edit sequence first.", 409);
      let target = change.action === "aspect-version" ? change.sequence : sequence;
      if (input.action === "commands") {
        if (change.action === "commands" && change.sources) target = { ...target, sources: [...target.sources, ...change.sources] };
        for (const command of input.commands) target = applyEditSequenceCommand(target, command);
      }
      if (input.action === "undo") {
        const current = project.editor!.history.find(row => row.id === project.editor!.cursor)!;
        target = project.editor!.history.find(row => row.id === current.parentId)?.sequence ?? sequence;
      } else if (input.action === "redo") target = project.editor!.history.find(row => row.id === project.editor!.redoIds[0])?.sequence ?? sequence;
      else if (input.action === "restore-version") {
        const version = project.editor!.versions.find(row => row.id === input.versionId);
        target = project.editor!.history.find(row => row.id === version?.entryId)?.sequence ?? sequence;
      }
      checkSources = usedSources(target);
      await verifyBytes(checkSources);
    }
    const committed = await commitProjectEditSequence({ projectId, expected: input.expected, requestId: input.requestId, payloadSha256, change,
      ...(input.action === "import-source" ? { sourceKey: input.sourceKey } : {}),
      ...(input.action === "commands" && input.imports ? { sourceKeys: input.imports.map(row => row.sourceKey) } : {}), recheckBytes: () => verifyBytes(checkSources) });
    return { ...await readingOf(committed.project, true), replayed: committed.replayed, ...(committed.importedSourceId ? { importedSourceId: committed.importedSourceId } : {}) };
  });
}
export async function editSequenceResponse(run: () => Promise<EditSequenceReading>): Promise<Response> {
  try { return Response.json(await run()); }
  catch (error) {
    const status = error instanceof EditSequenceCommandError || error instanceof EditSequenceConflictError || error instanceof EditSequenceVerdictError ? error.status : error instanceof DestructiveMaintenanceBusyError ? 409 : 422;
    /* A refusal from the sequence's owners keeps its words (EditSequenceRefusalError, EditSequenceError, ...); an unexpected
       failure's text can name host paths, so it goes to the server log and the answer is a fixed sentence (P0 #18). */
    return Response.json({ error: refusalText(error, "Edit operation failed.", "An edit sequence operation failed") }, { status });
  }
}
