"use client";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Badge, Button, CONTROL_SURFACE, Heading, Panel, PANEL_2, PILL, Select, SectionLabel, Spinner, Toggle, WELL } from "@/components/ui/primitives";
import { EditPopover } from "@/components/editor/edit-sequence-popover";
import { ExportVerdict, type ExportVerdictPress } from "@/components/editor/export-verdict";
import { FilmCompletion, type FilmCompletionPress } from "@/components/editor/film-completion";
import { exportProject, viewUrl } from "@/lib/api-client";
import { EDIT_ASPECTS, editExportBytes, editExportProgressWords, editSequenceAspect, type EditArchiveReading, type EditExportKind, type EditExportReading, type EditExportRecord } from "@/lib/projects/edit-export";
import type { EditSequence } from "@/lib/projects/edit-sequence";
import type { ProjectEditor } from "@/lib/projects/edit-sequence-state";
import { projectSongAmbienceGain, projectSongRef, projectVoiceoverRef } from "@/lib/projects/project-song";
import type { AspectId, Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const ASPECTS: { id: AspectId; label: string }[] = [
  { id: "16:9", label: "16:9 · YouTube" },
  { id: "9:16", label: "9:16 · Reels / Shorts" },
  { id: "1:1", label: "1:1 · Square" },
];

export function ExportPanel({
  project,
  onUpdated,
}: {
  project: Project;
  onUpdated?: (p: Project) => void;
}) {
  const [aspect, setAspect] = useState<AspectId>(project.aspect);
  const [crossfade, setCrossfade] = useState(false);
  const [enhance, setEnhance] = useState(true);
  const [enhanceFps, setEnhanceFps] = useState(32);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const frameEdited = Boolean(project.timelineEditMode);
  const exportCrossfade = !frameEdited && crossfade;
  const exportEnhance = !frameEdited && enhance;

  const clipCount = useMemo(
    () => project.shots.filter((s) => s.clip).length,
    [project.shots],
  );
  const hasSong = Boolean(projectSongRef(project));
  const hasNarration = Boolean(projectVoiceoverRef(project));
  const keepsAmbience = hasSong && projectSongAmbienceGain(project.song) > 0
    && project.shots.some((shot) => shot.clip && shot.keepAmbience === true);

  async function handleExport() {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      // The route also returns the updated project (finalCut set server-side);
      // api-client's exportProject typing doesn't declare it yet.
      const res = (await exportProject(
        project.id,
        aspect,
        exportCrossfade ? 0.5 : 0,
        exportEnhance,
        enhanceFps,
      )) as { project?: Project };
      if (res.project) onUpdated?.(res.project);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }

  /*
   * THE FINAL ACTION (2026-11-16): the film's one last press, set apart from the cut's tools. The settings sit beside
   * the words that say what the export will carry, and Export final video stands alone at the end of the row.
   * Presentation only: the same request with the same aspect, crossfade, smoothing and frame rate.
   */
  return (
    <Panel as="section" aria-label="Export final cut" data-export-final="" className="relative isolate overflow-hidden p-0">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 -z-10 h-72 w-72 rounded-full bg-radial from-brand-magenta/25 via-brand-violet/10 to-transparent blur-2xl" />
      <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,auto)] lg:items-center">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-meta font-semibold uppercase tracking-[0.3em] text-accent">Finish</span>
            <Heading as="h2">Export final cut</Heading>
          </div>
      <p className="mb-3 text-xs leading-relaxed text-muted">
        Puts your clips together in shot order into one video file.{" "}
        {hasSong
          ? keepsAmbience
            ? "Uses your attached song. Keeps selected clip ambience underneath, when available."
            : "Uses your attached song; clip audio is off."
          : "Keeps any audio already in those clips."}
        {hasNarration && " Adds your attached narration and lowers any other audio beneath it."}
        {/* Owner decision A (2026-11-23): this older export is left as it was; the cut is where the film's sound is chosen. */}
        {hasSong ? " The cut is where each clip's sound is chosen." : " This export keeps every clip's generated sound, heard or not; the cut is where the film's sound is chosen."}
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="w-48">
          <Select value={aspect} onChange={(e) => setAspect(e.target.value as AspectId)}>
            {ASPECTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </Select>
        </div>
        <Toggle checked={exportCrossfade} onChange={setCrossfade} disabled={frameEdited} label="Crossfade" />
        {/*
          "🔗 Check joins" was removed on 2026-08-21.

          It measured SSIM and per-pixel MAD between the last frame of one clip
          and the first frame of the next, then scored the pair continuous /
          suspect / broken. Three problems, any one of them fatal:

          Its bands were WAN. config.ts said so in its own header - "MEASURED on
          the reference rig, WAN 2.2 TI2V-5B @ 960x544/49f, by an 8-hop
          last-frame-chaining lab" - and told the reader to re-run that lab
          before changing them. The lab's engine is deleted.

          It was intent-blind. `joinPairs` selected on scene equality and both
          clips existing, and never once asked `shotBoundaryMode`, which sat 26
          lines above it in the same file. So a producer's deliberate hard cut
          inside a scene scored the same ❌ as a failed continuation. On LTX 2.5
          most boundaries are editorial, where adjacent frames are SUPPOSED to
          differ, so the instrument was scoring intent as a defect.

          And the answer already exists. On a continuation shot the frozen start
          frame IS the predecessor's final frame, and the identity anchor stays
          pinned to it, so `identityProfile.anchorFirst` in the Run's receipt is
          already a face-continuity reading across that exact seam - per Run,
          hash-bound, and rendered on /runs/[runId]. What was missing was never a
          measurement; it was the label saying the anchor was a handoff frame.
        */}
        <Toggle
          checked={exportEnhance}
          onChange={setEnhance}
          disabled={frameEdited}
          label="Smooth motion and sharpen"
        />
      </div>

          {exportEnhance && (
            <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-meta text-muted">
            smoothness
            <Select
              value={String(enhanceFps)}
              onChange={(e) => setEnhanceFps(Number(e.target.value))}
              size="sm" inline className="w-28"
            >
              <option value="32">32 fps</option>
              <option value="48">48 fps</option>
              <option value="60">60 fps · max</option>
            </Select>
          </label>
            </div>
          )}

      {frameEdited && <p className="mt-3 text-xs text-muted">Frame edits export the saved trims, holds, video dissolves and independent audio overlaps without smoothing or speed fitting. Set joins in the selected take frame editor.</p>}

      <p className="mt-3 text-meta text-muted">
        Export runs on the CPU.{exportEnhance && " Smoothing can take several minutes."}
      </p>
        </div>
        <div className="flex min-w-0 flex-col items-stretch gap-2 lg:w-72">
          <Badge tone={clipCount ? "accent" : "muted"} className="self-start lg:self-end">
            {clipCount} clip{clipCount === 1 ? "" : "s"} ready
          </Badge>
          <Button variant="primary" size="md" onClick={handleExport} disabled={busy || clipCount === 0} className="h-12 w-full text-base shadow-[0_10px_40px_-12px_var(--color-accent)]">
          {busy ? <Spinner /> : "🎬"} {busy ? "Exporting…" : "Export final video"}
        </Button>
          {busy && (
            <span className="text-meta text-muted">
            Exporting {clipCount} clip{clipCount === 1 ? "" : "s"}. This can take a few minutes.
          </span>
        )}
        </div>
      </div>

      {error && (
        <p className="mx-5 mb-5 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {done && (
        <p className="mx-5 mb-5 flex items-center gap-2 text-xs text-muted">
          <Badge tone="good">Ready</Badge>
          Final cut updated. Playing in the monitor above.
        </p>
      )}
    </Panel>
  );
}

/* ─────────────────────────────── P8 · the cut's exports ─────────────────────────────── */

const KIND_LABEL: Readonly<Record<EditExportKind, string>> = { preview: "Preview", interchange: "Interchange", archive: "Project archive" };
const exportsUrl = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/edit-sequence/export`;
const fileUrl = (projectId: string, id: string) => `${exportsUrl(projectId)}?file=${id}`;
const clock = (frames: number, fps: number) => { const s = frames / fps; return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`; };

/**
 * EXPORT ▸ (P8, spec §4.8 and §6.2): the cut's five outputs in one table, each row saying what it writes and how long it
 * may take, each a labelled press. Preview, interchange and the archive are written by the export route into the
 * project's own export area; the master is the existing sequence export (`onMaster`), and a new aspect is a named version
 * of the cut (`onAspectVersion`). Opening the panel reads; only a press writes, and no press touches a take or the GPU.
 */
export function CutExportMenu(props: { projectId: string; sequence: EditSequence; durationFrames: number; editor: ProjectEditor; busy: boolean; masterBusy: boolean;
  onMaster: () => Promise<unknown>; onAspectVersion: (aspect: AspectId, name: string) => Promise<unknown>; onVerdict?: ExportVerdictPress; onFilmCompletion?: FilmCompletionPress }) {
  return <EditPopover id="edit-export" align="right" width="w-[min(64rem,94vw)]" disabled={false}
    label={<span data-export-trigger="" className="font-semibold">Export <span aria-hidden>▸</span></span>} heading="Export the cut"
    note="Every output is read from the cut as it is now. Nothing here renders on the GPU or changes a take.">
    {() => <CutExportPanel {...props} />}
  </EditPopover>;
}

/* The master row carries the artist's verdict on the master it plays (`ExportVerdict`), and under it the film's own
   decision (`FilmCompletion`): Mark film complete on an approved master, Reopen the film while it is complete, whichever
   master the cut is on. Their presses are the parent's `onVerdict` and `onFilmCompletion`, the same request owner as the
   master's own press. Without one the state is shown, not offered. */
export function CutExportPanel({ projectId, sequence, durationFrames, editor, busy, masterBusy, onMaster, onAspectVersion, onVerdict, onFilmCompletion }: { projectId: string; sequence: EditSequence; durationFrames: number; editor: ProjectEditor;
  busy: boolean; masterBusy: boolean; onMaster: () => Promise<unknown>; onAspectVersion: (aspect: AspectId, name: string) => Promise<unknown>; onVerdict?: ExportVerdictPress; onFilmCompletion?: FilmCompletionPress }) {
  const [reading, setReading] = useState<EditExportReading | null>(null);
  const [archive, setArchive] = useState<EditArchiveReading | null>(null);
  const [pressing, setPressing] = useState<EditExportKind | "aspect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [written, setWritten] = useState<EditExportRecord | null>(null);
  const aspect = editSequenceAspect(sequence);
  const others = EDIT_ASPECTS.filter(row => row.id !== aspect);
  const [target, setTarget] = useState<AspectId>(others[0]?.id ?? "9:16");
  const [versionName, setVersionName] = useState(`${sequence.name} · ${others[0]?.id ?? "9:16"}`);
  /* A new aspect (or a restored one) offers the others again. */
  useEffect(() => {
    const next = EDIT_ASPECTS.find(row => row.id !== aspect)?.id ?? "9:16";
    setTarget(next); setVersionName(`${sequence.name} · ${next}`);
  }, [aspect, sequence.name]);
  const read = useCallback(async () => {
    try {
      const response = await fetch(exportsUrl(projectId), { cache: "no-store" }), body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The exports could not be read.");
      setReading(body);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The exports could not be read."); }
  }, [projectId]);
  const readArchive = useCallback(async () => {
    try {
      const response = await fetch(`${exportsUrl(projectId)}?archive=plan`, { cache: "no-store" }), body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The archive's contents could not be read.");
      setArchive(body);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The archive's contents could not be read."); }
  }, [projectId]);
  useEffect(() => { void read(); void readArchive(); }, [read, readArchive, editor.cursor]);
  /* While an export is being written (another tab's, or this tab's master, whose press waits for the whole encode), look
     again every few seconds for how far it has got; never otherwise. */
  const masterRunning = masterBusy || !!reading?.master;
  useEffect(() => {
    if (!masterRunning && (!reading?.busy || pressing)) return;
    const timer = setTimeout(() => void read(), 3000);
    return () => clearTimeout(timer);
  }, [reading, pressing, masterRunning, read]);
  async function press(kind: EditExportKind) {
    setPressing(kind); setError(null); setWritten(null);
    try {
      const response = await fetch(exportsUrl(projectId), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "archive" ? { kind } : { kind, entryId: editor.cursor }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The export was refused.");
      setWritten(body.record);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The export failed."); }
    finally { setPressing(null); void read(); if (kind === "archive") void readArchive(); }
  }
  async function makeVersion() {
    setPressing("aspect"); setError(null);
    try { await onAspectVersion(target, versionName.trim()); } finally { setPressing(null); }
  }
  const cut = reading?.cut && reading.cut.entryId === editor.cursor ? reading.cut : null;
  /* The newest master of this entry: a re-export of the unchanged cut appends a second one, and the verdict binds what
     the artist watches (the latest), never the first one made. */
  const master = [...editor.exports].reverse().find(row => row.entryId === editor.cursor);
  const locked = busy || !!pressing || !!reading?.busy;
  const running = reading?.busy ? `${KIND_LABEL[reading.busy.kind]} is being written (started ${new Date(reading.busy.startedAt).toLocaleTimeString()})${reading.busy.progress ? `: ${editExportProgressWords(reading.busy.progress)}` : ""}. Exports run one at a time.` : null;
  /* The master's own line: how far it has got once the reading has it, and until then that it has started. */
  const masterProgress = reading?.master ? editExportProgressWords(reading.master.progress) : masterBusy ? "Starting the master…" : null;
  const masterLine = reading?.master ? `The master${reading.master.entryId === editor.cursor ? "" : " of an earlier revision"} is being written (started ${new Date(reading.master.startedAt).toLocaleTimeString()}): ${masterProgress}.` : null;
  const row = (kind: string, title: string, what: ReactNode, cost: string, control: ReactNode, extra?: ReactNode) => (
    <tr data-export-row={kind} className="zb-export-row align-top">
      <th scope="row" className="w-36 py-3 pr-3 text-left"><span className="zb-export-kind block text-sm font-semibold text-fg">{title}</span></th>
      <td className="py-3 pr-4 text-muted"><div className="space-y-1">{what}{extra}</div></td>
      <td className="w-44 py-3 pr-4"><span className={cn(PILL, "zb-export-cost inline-flex items-center px-2 py-0.5 text-2xs font-medium")}>{cost}</span></td>
      <td className="w-56 py-3 text-right">{control}</td>
    </tr>);
  return <div className="space-y-3" data-export-panel="">
    <div className={cn(WELL, "zb-export-head flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-2xs text-muted")}>
      <span className="font-semibold text-fg">{sequence.name}</span>
      <span>revision {editor.revision}</span>
      <span>{clock(durationFrames, sequence.fps)}</span>
      <span>{sequence.fps} fps</span>
      <span>{sequence.width} × {sequence.height}{aspect ? ` · ${aspect}` : ""}</span>
    </div>
    {masterLine && <p role="status" data-export-progress="master" className="zb-export-running text-2xs">{masterLine}</p>}
    {running && <p role="status" data-export-progress={reading?.busy?.kind} className="zb-export-running text-2xs">{running}</p>}
    <table className="zb-export-table w-full border-collapse text-xs" aria-label="What each export writes">
      <thead className="sr-only"><tr><th scope="col">Output</th><th scope="col">What it writes</th><th scope="col">Time</th><th scope="col">Press</th></tr></thead>
      <tbody>
        {row("preview", "Preview", <p>A draft at <b className="text-fg">{cut ? `${cut.preview.width} × ${cut.preview.height}` : "960 px"}</b>, slated “Draft”, through the master&apos;s own graph, so every track, dissolve and title sits where the master puts it.
          {cut ? ` ${cut.preview.proxiesReady} of ${cut.preview.pictures} picture${cut.preview.pictures === 1 ? "" : "s"} have a proxy ready${cut.preview.proxiesReady < cut.preview.pictures ? "; the rest are made first, from their exact bytes" : ""}.` : ""}</p>,
          `CPU · ${cut?.preview.estimate ?? "…"}`,
          <Button size="sm" disabled={locked || !cut} onClick={() => void press("preview")}>{pressing === "preview" ? <Spinner /> : null}Write the preview</Button>)}
        {row("master", "Master", <p>The cut at <b className="text-fg">{sequence.width} × {sequence.height}</b>: immutable, hashed and tied to the exact sequence it plays (history entry {editor.cursor.slice(0, 8)}). {master ? `This entry already has one (sequence SHA-256 ${master.sequenceSha256.slice(0, 12)}…).` : "Made once per press; earlier masters stay as they are."}</p>,
          `CPU · ${cut?.master.estimate ?? "…"}`,
          <div className="flex flex-col items-end gap-1"><Button size="sm" variant="primary" disabled={locked || masterRunning} onClick={() => void onMaster()}>{masterRunning ? <Spinner /> : null}Export the master</Button>
            {masterProgress && <span data-master-progress="" className="max-w-56 text-right text-2xs text-muted">{masterProgress}</span>}
            {master && <a className="focusable text-2xs text-accent" href={viewUrl(master.ref)} target="_blank" rel="noreferrer">Play this revision&apos;s master</a>}</div>,
          <>{master && <ExportVerdict editor={editor} record={master} busy={busy} onVerdict={onVerdict} />}
            <FilmCompletion editor={editor} record={master ?? null} busy={busy} onFilmCompletion={onFilmCompletion} /></>)}
        {row("interchange", "Interchange", <p><b className="text-fg">.otio</b>, <b className="text-fg">FCPXML</b>, <b className="text-fg">FCP7 XML</b> (for Premiere) and a <b className="text-fg">CMX3600 EDL</b>, each with the scene and shot ids, plus <b className="text-fg">media/</b> holding the {cut ? `${cut.interchange.files} take${cut.interchange.files === 1 ? "" : "s"} and sounds (${editExportBytes(cut.interchange.bytes)})` : "takes"} the cut plays and a manifest of their SHA-256s and Runs. Holds become freeze frames, dissolves cross dissolves, titles title items (markers in the EDL).</p>,
          `CPU · ${cut?.interchange.estimate ?? "…"}`,
          <Button size="sm" disabled={locked || !cut} onClick={() => void press("interchange")}>{pressing === "interchange" ? <Spinner /> : null}Write the interchange</Button>)}
        {row("aspect", "Aspect", <p>The cut is <b className="text-fg">{aspect ?? `${sequence.width} × ${sequence.height}`}</b>. Another aspect is a new named version that reframes the same takes, centred; move a take&apos;s frame afterwards in the inspector. Nothing is regenerated, and the {aspect ?? "current"} version stays restorable.</p>,
          "No GPU · instant",
          <div className="flex flex-col items-end gap-1.5">
            <div className="flex items-center gap-1.5"><Select aria-label="The new version's aspect" size="sm" inline className="w-48" value={target} disabled={locked}
              onChange={event => { const next = event.target.value as AspectId; setTarget(next); setVersionName(`${sequence.name} · ${next}`); }}>
              {others.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</Select></div>
            <input aria-label="The new version's name" className={cn(CONTROL_SURFACE, "w-56 px-2 py-1 text-2xs")} value={versionName} disabled={locked} onChange={event => setVersionName(event.target.value)} />
            <Button size="sm" disabled={locked || !versionName.trim()} onClick={() => void makeVersion()}>{pressing === "aspect" ? <Spinner /> : null}Make the {target} version</Button></div>)}
        {row("archive", "Project archive", <p>Planning versions{archive ? ` (${archive.planning})` : ""}, receipts{archive ? ` (${archive.receipts})` : ""}, {archive ? `${archive.takes} takes and sounds` : "takes"} and the pinned workflow and model hashes, in one archive with a manifest of every file&apos;s SHA-256.{archive ? ` ${archive.files} files, ${editExportBytes(archive.bytes)}.` : " Measuring…"}</p>,
          `CPU · ${archive?.estimate ?? "…"}`,
          <Button size="sm" disabled={locked || !archive} onClick={() => void press("archive")}>{pressing === "archive" ? <Spinner /> : null}{archive ? `Write the archive · ${editExportBytes(archive.bytes)}` : "Write the archive"}</Button>,
          archive && archive.leftOut.length > 0 && <details className="text-2xs"><summary className="focusable cursor-pointer text-warm">{archive.leftOut.length} file{archive.leftOut.length === 1 ? "" : "s"} the project names {archive.leftOut.length === 1 ? "is" : "are"} left out</summary>
            <ul className="mt-1 space-y-0.5">{archive.leftOut.slice(0, 20).map(row => <li key={row.name} className="break-all">{row.name} · {row.why}</li>)}</ul></details>)}
      </tbody>
    </table>
    <p className="text-2xs text-muted">Previews, interchange and archives are kept in this project&apos;s own export area, never beside the takes; masters are kept with the cut&apos;s history.</p>
    {pressing && pressing !== "aspect" && <p role="status" className="zb-export-running text-2xs">Writing the {KIND_LABEL[pressing].toLowerCase()}… keep working; it runs on the CPU, one export at a time.</p>}
    {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-2xs text-danger">{error}</p>}
    {written && <p role="status" className="text-2xs text-fg"><Badge tone="good">Written</Badge> {KIND_LABEL[written.kind]} · {written.summary} · {editExportBytes(written.byteLength)} in {written.seconds} s</p>}
    <section aria-label="Written exports" className={cn(PANEL_2, "space-y-2 p-3")}>
      <SectionLabel as="h4">Written</SectionLabel>
      {!reading ? <p className="text-2xs text-muted">Reading…</p> : reading.exports.length === 0 ? <p className="text-2xs text-muted">{masterRunning
        ? "No preview, interchange or archive yet; the master being written is kept with the cut's history, and its progress is above."
        : "Nothing written yet. Each press above keeps its own file here."}</p>
        : <ul className="space-y-2">{reading.exports.slice(0, 12).map(record => <li key={record.id} data-export-record={record.kind} className="zb-export-record flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-2xs">
          <span className="font-semibold text-fg">{KIND_LABEL[record.kind]}</span>
          <span className="text-muted">{new Date(record.createdAt).toLocaleString()}{record.revision !== null ? ` · revision ${record.revision}` : ""}</span>
          <span className="min-w-0 flex-1 truncate text-muted" title={record.summary}>{record.summary}</span>
          <span className="font-mono text-muted" title={`SHA-256 ${record.sha256}`}>{editExportBytes(record.byteLength)} · {record.sha256.slice(0, 8)}</span>
          {record.kind === "preview" && <a className="focusable text-accent" href={fileUrl(projectId, record.id)} target="_blank" rel="noreferrer">Play</a>}
          <a className="focusable text-accent" href={fileUrl(projectId, record.id)} download={record.file}>Download</a>
          {record.notes && record.notes.length > 0 && <details className="basis-full"><summary className="focusable cursor-pointer text-warm">What the formats could not carry ({record.notes.length})</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">{record.notes.map(note => <li key={note}>{note}</li>)}</ul></details>}
        </li>)}</ul>}
    </section>
  </div>;
}
