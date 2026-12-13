"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { isVideoName, labRunSourceChoice, labSourceKey, labTakeSourceChoice, type LabSourceChoice } from "@/components/rnd/lab/use-lab-source";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import type { LabSourceDescriptor } from "@/lib/lab/lab-chain-contract";
import type { LabSourceListing } from "@/lib/lab/lab-sources-server";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { uploadLabInput } from "@/lib/lab/lab-upload-client";
import { isResearchLabRun } from "@/lib/lab/lab-research-runs";
import { ACCENT_WASH, MEDIA_TILE, buttonClass } from "@/components/ui/primitives";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";

/**
 * ONE WELL FOR A LAB TOOL'S SOURCE, CHOSEN BY SEEING IT (owner, 2026-12-10: the clip was a dropdown of names and a
 * button). The chosen clip is a small card (its picture, what it is, its length, Change); choosing opens a bin of
 * poster tiles in tabs:
 *
 *   Lab clips   the newest finished Lab takes of the right kind, and "Search every Lab clip…" (the take picker, locked
 *               to finished takes, and to clips where the tool takes only a clip), so any take the Lab made can be chosen
 *   Shots       every shot with a clip, by project, drawn by the shot's own still   (GET /api/lab/sources)
 *   Exports     each project's export                                             (the same read)
 *   Upload      drop or choose a file; it is stored by its SHA-256 and the original is never written
 *
 * With nothing chosen yet the bin is open, so the first choice is one press. Every tile makes the same LabSourceChoice
 * the dropdown did (the same descriptor, label and preview), so nothing downstream changed: choosing reads nothing
 * heavy and writes nothing to a project; the tool resolves the choice by its bytes when it plans, and copies them in
 * only when it runs.
 *
 * `projectSources={false}` (Retake and Extend) offers Lab clips and an upload only: no shot's clip and no export, and
 * no read of the projects to list them. Its Lab clips are then read from GET /api/lab/runs under the picker's own
 * lock, once, when the bin is first shown.
 */

export type { LabSourceChoice } from "@/components/rnd/lab/use-lab-source";

type BinTab = "lab" | "shots" | "exports" | "upload";

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

interface BinClip {
  readonly choice: LabSourceChoice;
  readonly runId: string | null;
  readonly mode: string | null;
  readonly still: { readonly filename: string; readonly subfolder: string; readonly type: string } | null;
  readonly title: string;
  readonly detail: string;
}

/** The tile's picture: a Lab take's poster from its own file, a shot's still, else the clip's first frame. */
function ClipPicture({ clip }: { clip: BinClip }) {
  if (clip.runId && clip.mode) return <LabTakePoster runId={clip.runId} mode={clip.mode} alt={clip.title} className="pointer-events-none h-full w-full bg-black" />;
  // eslint-disable-next-line @next/next/no-img-element
  if (clip.still) return <img src={labMediaUrl(clip.still, 320)} alt={clip.title} className="h-full w-full object-cover" />;
  if (clip.choice.preview && clip.choice.mediaKind === "video") return <video src={`${labMediaUrl(clip.choice.preview)}#t=0.5`} muted playsInline preload="metadata" className="pointer-events-none h-full w-full bg-black object-cover" />;
  // eslint-disable-next-line @next/next/no-img-element
  if (clip.choice.preview) return <img src={labMediaUrl(clip.choice.preview, 320)} alt={clip.title} className="h-full w-full object-cover" />;
  return <span className="text-2xs text-muted">no picture</span>;
}

function secondsWords(seconds: number): string {
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

const KIND_WORDS: Readonly<Record<LabSourceDescriptor["kind"], string>> = { "lab-run": "Lab take", "shot-clip": "Shot's clip", export: "Project export", upload: "Upload" };

export function LabSourcePicker({
  accept,
  value,
  onChange,
  idPrefix,
  projectSources = true,
}: {
  accept: "video" | "video-or-image";
  value: LabSourceChoice | null;
  onChange: (choice: LabSourceChoice | null) => void;
  idPrefix: string;
  /** Offer shots' clips and projects' exports beside uploads and Lab takes (the default). */
  projectSources?: boolean;
}) {
  const [listing, setListing] = useState<LabSourceListing | null>(null);
  const [labRuns, setLabRuns] = useState<readonly LabRunListing[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [picking, setPicking] = useState(false);
  const [binOpen, setBinOpen] = useState(false);
  const [tab, setTab] = useState<BinTab | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  /* A research take never leaves the Lab: the server refuses it as a tool source (lab-sources-server.ts), so neither the
     bin nor the take picker offers one (UI review, 2026-12-12: Retake and Extend listed research takes first). */
  const lock = `${accept === "video" ? "is:succeeded is:video" : "is:succeeded"} -mode:research`;
  const showBin = binOpen || !value;

  useEffect(() => {
    if (!projectSources) return;
    let cancelled = false;
    fetch("/api/lab/sources", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as LabSourceListing;
        if (!cancelled) setListing(body);
      })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { cancelled = true; };
  }, [projectSources]);

  /* Without the projects' listing, the Lab clips are read once, under the picker's lock, when the bin is first shown. */
  useEffect(() => {
    if (projectSources || !showBin || labRuns !== null) return;
    let cancelled = false;
    fetch(`/api/lab/runs?lock=${encodeURIComponent(lock)}&limit=24&count=1`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { runs?: LabRunListing[] };
        if (!cancelled) setLabRuns(body.runs ?? []);
      })
      .catch(() => { if (!cancelled) setLabRuns([]); });
    return () => { cancelled = true; };
  }, [projectSources, showBin, labRuns, lock]);

  useEffect(() => { setDuration(null); }, [value ? labSourceKey(value.descriptor) : null]);

  const pick = (choice: LabSourceChoice | null) => {
    onChange(choice);
    setBinOpen(false);
  };

  const store = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const input = await uploadLabInput(file);
      if (accept === "video" && input.mediaKind !== "video") throw new Error("This tool takes a clip, not a picture.");
      pick({
        descriptor: { kind: "upload", sha256: input.sha256 },
        label: `${file.name} · ${input.sha256.slice(0, 8)}`,
        mediaKind: input.mediaKind,
        preview: input.ref,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUploading(false);
      setDragging(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };
  const dragOver = (event: DragEvent) => { event.preventDefault(); setDragging(true); };
  const drop = (event: DragEvent) => { event.preventDefault(); void store(event.dataTransfer.files?.[0]); };

  const labClips: BinClip[] = projectSources
    ? (listing?.labRuns ?? [])
      .filter((run) => accept !== "video" || run.mediaKind === "video" || isVideoName(run.ref.filename))
      .map((run) => ({
        choice: labTakeSourceChoice({ runId: run.runId, mode: run.mode, promptPreview: run.prompt, output: { ref: run.ref, sha256: "", mediaKind: run.mediaKind } }),
        runId: run.runId, mode: run.mode, still: null, title: run.prompt || "no words", detail: `Lab ${run.mode} · ${run.runId.slice(0, 8)}`,
      }))
    : (labRuns ?? [])
      .filter((run) => run.output && !isResearchLabRun(run) && (accept !== "video" || run.output.mediaKind === "video"))
      .map((run) => ({ choice: labRunSourceChoice(run), runId: run.runId, mode: run.mode, still: null, title: run.prompt || "no words", detail: `Lab ${run.mode} · ${run.runId.slice(0, 8)}` }));
  const projects = (listing?.projects ?? []).filter((project) => project.shots.length > 0);
  const exports: BinClip[] = (listing?.projects ?? []).flatMap((project) => project.export
    ? [{ choice: { descriptor: { kind: "export" as const, projectId: project.projectId }, label: `${project.name} · export`, mediaKind: "video" as const, preview: project.export.ref }, runId: null, mode: null, still: null, title: project.name, detail: "export" }]
    : []);
  const shotClip = (project: LabSourceListing["projects"][number], shot: LabSourceListing["projects"][number]["shots"][number]): BinClip => ({
    choice: { descriptor: { kind: "shot-clip", projectId: project.projectId, shotId: shot.shotId }, label: `${project.name} · ${shot.label}`, mediaKind: "video", preview: shot.clip },
    runId: null, mode: null, still: shot.keyframe ?? null, title: shot.label, detail: project.name,
  });

  const tabs: { id: BinTab; label: string; count: number | null }[] = [
    { id: "lab", label: "Lab clips", count: projectSources ? (listing ? labClips.length : null) : labRuns ? labClips.length : null },
    ...(projectSources ? [
      { id: "shots" as const, label: "Shots", count: listing ? projects.reduce((sum, project) => sum + project.shots.length, 0) : null },
      { id: "exports" as const, label: "Exports", count: listing ? exports.length : null },
    ] : []),
    { id: "upload", label: "Upload", count: null },
  ];
  /* Until the artist picks a tab: the first with something in it, Lab clips first. */
  const shown: BinTab = tab ?? (labClips.length > 0 ? "lab" : projectSources && projects.length > 0 ? "shots" : projectSources && exports.length > 0 ? "exports" : labClips.length === 0 && ((projectSources && listing) || (!projectSources && labRuns)) ? "upload" : "lab");
  const chosenKey = value ? labSourceKey(value.descriptor) : null;

  const tile = (clip: BinClip) => {
    const key = labSourceKey(clip.choice.descriptor);
    return (
      <li key={key} className="min-w-0">
        <button
          type="button"
          data-source-choice={key}
          aria-pressed={key === chosenKey}
          title={clip.choice.label}
          onClick={() => pick(clip.choice)}
          className={cn("focusable group block w-full min-w-0 overflow-hidden rounded-md border text-left transition-colors", key === chosenKey ? "border-accent bg-accent/10" : "border-line bg-panel/60 hover:border-accent/50")}
        >
          <span className={cn(MEDIA_TILE, "flex aspect-video w-full items-center justify-center overflow-hidden rounded-b-none")}><ClipPicture clip={clip} /></span>
          <span className="block px-1.5 py-1">
            <span className="block truncate text-2xs font-medium text-fg/90">{clip.title}</span>
            <span className="block truncate text-3xs text-muted">{clip.detail}</span>
          </span>
        </button>
      </li>
    );
  };
  const grid = "grid grid-cols-2 gap-1.5";
  const empty = (words: string) => <p className="px-1 py-3 text-meta leading-relaxed text-muted">{words}</p>;

  return (
    <div data-lab-source={idPrefix} className="space-y-2">
      <input
        id={`${idPrefix}-file`}
        ref={fileInput}
        type="file"
        accept={accept === "video" ? "video/mp4,video/quicktime,video/x-matroska,video/webm,video/x-m4v,.mkv,.m4v" : "video/mp4,video/quicktime,video/x-matroska,video/webm,video/x-m4v,.mkv,.m4v,image/png,image/jpeg,image/webp"}
        className="sr-only"
        disabled={uploading}
        onChange={(event) => void store(event.target.files?.[0])}
      />
      {value && (
        <figure data-lab-source-chosen={labSourceKey(value.descriptor)} className="flex min-w-0 gap-2 rounded-lg border border-accent/40 bg-bg/60 p-1.5">
          <span className={cn(MEDIA_TILE, "flex aspect-video w-32 shrink-0 items-center justify-center overflow-hidden bg-black")}>
            {value.preview && (value.mediaKind === "video" ? (
              <video src={labMediaUrl(value.preview)} muted playsInline preload="metadata" onLoadedMetadata={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : null)} className="h-full w-full object-contain" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={labMediaUrl(value.preview, 320)} alt="The chosen source" className="h-full w-full object-contain" />
            ))}
          </span>
          <figcaption className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-3xs font-semibold uppercase tracking-wider text-accent">{KIND_WORDS[value.descriptor.kind]}{duration !== null ? <span className="font-mono font-normal normal-case tracking-normal text-muted"> · {secondsWords(duration)}</span> : null}</span>
            <span className="line-clamp-2 break-words text-2xs leading-snug text-fg/90">{value.label}</span>
            <span className="mt-auto flex items-center gap-1">
              <button type="button" aria-expanded={binOpen} aria-controls={`${idPrefix}-bin`} onClick={() => setBinOpen((open) => !open)} className={buttonClass("subtle", "xs")}>{binOpen ? "Keep this clip" : "Change"}</button>
            </span>
          </figcaption>
        </figure>
      )}
      {showBin && (
        <div
          id={`${idPrefix}-bin`}
          data-lab-clip-bin=""
          onDragOver={dragOver}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
          className={cn("overflow-hidden rounded-lg border bg-bg/40", dragging ? "border-accent/70 bg-accent/5" : "border-line")}
        >
          <div role="tablist" aria-label={accept === "video" ? "Where the clip comes from" : "Where the source comes from"} className="flex flex-wrap items-center gap-0.5 border-b border-line/70 p-1">
            {tabs.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                id={`${idPrefix}-tab-${entry.id}`}
                aria-selected={shown === entry.id}
                aria-controls={`${idPrefix}-bin-panel`}
                data-source-tab={entry.id}
                onClick={() => setTab(entry.id)}
                className={cn("focusable rounded px-2 py-0.5 text-meta font-semibold", shown === entry.id ? ACCENT_WASH : "text-muted hover:text-fg")}
              >
                {entry.label}{entry.count !== null && entry.count > 0 ? <span className="ml-1 font-mono text-3xs font-normal opacity-80">{entry.count}</span> : null}
              </button>
            ))}
          </div>
          <div id={`${idPrefix}-bin-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-tab-${shown}`} className="max-h-[22rem] space-y-2 overflow-y-auto overscroll-contain p-1.5">
            {shown === "lab" && (
              <>
                {labClips.length > 0 ? <ul className={grid}>{labClips.map(tile)}</ul>
                  : empty((projectSources ? listing : labRuns) ? (accept === "video" ? "No finished Lab clip yet. Make one in Image → Video or Text → Video, or upload a clip." : "No finished Lab take yet.") : "Reading the Lab's takes…")}
                <button type="button" onClick={() => setPicking(true)} className={cn(buttonClass("subtle", "xs"), "w-full justify-center")}>{accept === "video" ? "Search every Lab clip…" : "Search every Lab take…"}</button>
              </>
            )}
            {shown === "shots" && (projects.length > 0 ? projects.map((project) => (
              <div key={project.projectId} className="space-y-1">
                <p className="truncate px-0.5 text-3xs font-semibold uppercase tracking-wider text-muted">{project.name}</p>
                <ul className={grid}>{project.shots.map((shot) => tile(shotClip(project, shot)))}</ul>
              </div>
            )) : empty(listing ? "No shot has a clip yet." : "Reading the projects…"))}
            {shown === "exports" && (exports.length > 0 ? <ul className={grid}>{exports.map(tile)}</ul> : empty(listing ? "No project has an export yet." : "Reading the projects…"))}
            {shown === "upload" && (
              <label
                htmlFor={`${idPrefix}-file`}
                className={cn("flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted hover:border-line-strong hover:text-fg", dragging ? "border-accent/70 text-fg" : "border-line", uploading && "opacity-60")}
              >
                <span className="font-semibold text-fg/90">{uploading ? "Storing…" : accept === "video" ? "Drop a clip here, or choose one" : "Drop a clip or a picture here, or choose one"}</span>
                <span className="text-2xs">copied in by its SHA-256; the original is never written</span>
              </label>
            )}
          </div>
          {shown !== "upload" && <p className="border-t border-line/60 px-2 py-1 text-3xs text-muted">{uploading ? "Storing…" : <>Or drop a file anywhere here, or <label htmlFor={`${idPrefix}-file`} className="cursor-pointer text-accent hover:underline">choose one from this computer</label>.</>}</p>}
        </div>
      )}
      <LabTakePicker
        open={picking}
        pickerId={`source-${idPrefix}`}
        title={accept === "video" ? "Choose a finished Lab clip" : "Choose a finished Lab take"}
        lock={lock}
        lockLabel={accept === "video" ? "finished clips" : "finished takes"}
        max={1}
        onPick={(rows) => { if (rows[0]) pick(labTakeSourceChoice(rows[0])); }}
        onClose={() => setPicking(false)}
      />
      {error && <p className="text-meta text-danger">{error}</p>}
    </div>
  );
}
