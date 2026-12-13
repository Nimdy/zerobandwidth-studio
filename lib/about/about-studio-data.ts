/**
 * WHAT THE ABOUT PAGE SHOWS OF THIS STUDIO'S OWN WORK (owner, 2026-11-16: "make it just cutting edge ... a flex page").
 *
 * The page's hero is a wall of the studio's real stills, its monitor plays the latest real take, its numbers count what
 * is on the record, and its receipt is a finished take's. This is the one reading of the projects behind all of that:
 * pure and client-safe, a count or a pick of what the projects already store, never a write and never a guess. The
 * server page (app/about/page.tsx) reads the projects through the existing read-only list and passes this snapshot to
 * the client page, so the browser receives a few file references and numbers, not the projects.
 *
 * A fresh install has no projects: the snapshot is EMPTY_ABOUT_STUDIO, and every part of the page has a still way of
 * saying so (blank film on the wall, a signal on the monitor, zeros that say they count your work).
 */
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { studioTotals } from "@/lib/projects/home/project-home";

/** A picture on the wall: a shot's still, or a drawn board panel where a piece has no stills yet. */
export interface AboutFrame {
  readonly ref: ComfyRef;
  readonly kind: "still" | "board";
}

/** A take the page can show: the clip, the still it grew from, and where it lives. */
export interface AboutTake {
  readonly projectId: string;
  readonly projectName: string;
  readonly shotLabel: string;
  readonly clip: ComfyRef;
  readonly still: ComfyRef | null;
  /** The Run that rendered this clip (the shot's clipRunId), whose receipt the page can read. */
  readonly runId: string | null;
  readonly seconds: number;
}

export interface AboutStudioTotals {
  readonly projects: number;
  readonly films: number;
  readonly musicVideos: number;
  readonly shots: number;
  readonly stills: number;
  readonly clips: number;
  readonly finalCuts: number;
  readonly footageSeconds: number;
  readonly drawnPanels: number;
}

export interface AboutStudioSnapshot {
  /** "unavailable" when the projects could not be read: the page says so instead of showing zeros as fact. */
  readonly source: "projects" | "unavailable";
  readonly totals: AboutStudioTotals;
  /** The wall, most recent first: stills, then board drawings. At most ABOUT_WALL_MAX. */
  readonly frames: readonly AboutFrame[];
  /** The most recently touched shot's take, for the hero's monitor. */
  readonly latestTake: AboutTake | null;
  /** The most recent take whose rendering Run is known, for the receipt excerpt. */
  readonly receiptTake: AboutTake | null;
}

export const ABOUT_WALL_MAX = 24;

const ZERO_TOTALS: AboutStudioTotals = Object.freeze({
  projects: 0, films: 0, musicVideos: 0, shots: 0, stills: 0, clips: 0, finalCuts: 0, footageSeconds: 0, drawnPanels: 0,
});

export const EMPTY_ABOUT_STUDIO: AboutStudioSnapshot = Object.freeze({
  source: "projects",
  totals: ZERO_TOTALS,
  frames: Object.freeze([]),
  latestTake: null,
  receiptTake: null,
});

/** The projects could not be read: nothing is shown as a count of zero. */
export const UNAVAILABLE_ABOUT_STUDIO: AboutStudioSnapshot = Object.freeze({ ...EMPTY_ABOUT_STUDIO, source: "unavailable" });

const time = (iso: string | undefined | null) => {
  const value = Date.parse(iso ?? "");
  return Number.isFinite(value) ? value : 0;
};

const sameRef = (a: ComfyRef, b: ComfyRef) => a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output");

function takeOf(project: Project, shot: Shot): AboutTake | null {
  if (!shot.clip) return null;
  return {
    projectId: project.id,
    projectName: project.name,
    shotLabel: shot.label?.trim() || `Shot ${shotNumber(shot, project.shots)}`,
    clip: shot.clip,
    still: shot.keyframe ?? null,
    runId: typeof shot.clipRunId === "string" && shot.clipRunId.trim() ? shot.clipRunId : null,
    seconds: Number.isFinite(shot.durationSeconds) ? shot.durationSeconds : 0,
  };
}

export function aboutStudioSnapshot(projects: readonly Project[]): AboutStudioSnapshot {
  if (projects.length === 0) return EMPTY_ABOUT_STUDIO;
  const totals = studioTotals(projects);
  /* Every shot, the most recently touched first; a tie keeps the project's own order. */
  const shots = projects
    .flatMap((project) => project.shots.map((shot) => ({ project, shot, at: time(shot.updatedAt) || time(project.updatedAt) })))
    .sort((a, b) => b.at - a.at || a.shot.index - b.shot.index);

  const frames: AboutFrame[] = [];
  const add = (ref: ComfyRef, kind: AboutFrame["kind"]) => {
    if (frames.length < ABOUT_WALL_MAX && !frames.some((frame) => sameRef(frame.ref, ref))) frames.push({ ref, kind });
  };
  for (const { shot } of shots) if (shot.keyframe) add(shot.keyframe, "still");
  const boards = [...projects].sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
  for (const project of boards) {
    for (const panel of [...(project.storyboardBoard?.panels ?? [])].sort((a, b) => a.order - b.order)) {
      if (panel.art) add(panel.art.ref, "board");
    }
  }

  let latestTake: AboutTake | null = null;
  let receiptTake: AboutTake | null = null;
  for (const { project, shot } of shots) {
    const take = takeOf(project, shot);
    if (!take) continue;
    latestTake ??= take;
    if (!receiptTake && take.runId) receiptTake = take;
    if (latestTake && receiptTake) break;
  }

  return {
    source: "projects",
    totals: {
      projects: totals.projects,
      films: totals.kinds.film,
      musicVideos: totals.kinds["music-video"],
      shots: projects.reduce((sum, project) => sum + project.shots.length, 0),
      stills: totals.stills,
      clips: totals.clips,
      finalCuts: totals.finalCuts,
      footageSeconds: totals.footageSeconds,
      drawnPanels: projects.reduce((sum, project) => sum + (project.storyboardBoard?.panels ?? []).filter((panel) => panel.art).length, 0),
    },
    frames,
    latestTake,
    receiptTake,
  };
}

/* ── The machine, read from /api/health, /api/gpu and /api/models ─────────────────────────────────────────────── */

/** ComfyUI's model folders that hold no models: node code, configs and the fonts a node pack ships. */
const NOT_MODEL_FOLDERS = new Set(["custom_nodes", "configs", "kjnodes_fonts"]);
const WEIGHTS = /\.(safetensors|sft|gguf|ckpt|pt|pth|bin|onnx)$/i;

/**
 * The model files ComfyUI can see, as GET /api/models lists them: weight files only, outside the folders that hold
 * node code and configs (ComfyUI lists every file under custom_nodes as if it were a model folder).
 */
export function aboutModelFiles(models: Readonly<Record<string, readonly string[]>> | null | undefined): { readonly total: number; readonly loras: number } {
  let total = 0, loras = 0;
  for (const [folder, files] of Object.entries(models ?? {})) {
    if (NOT_MODEL_FOLDERS.has(folder) || !Array.isArray(files)) continue;
    const weights = files.filter((file) => typeof file === "string" && WEIGHTS.test(file)).length;
    total += weights;
    if (folder === "loras") loras += weights;
  }
  return { total, loras };
}

/** Footage as minutes and seconds, or hours past the hour. */
export function aboutClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Memory in GB as the header's machine chip writes it (MiB / 1024), whole when large. */
export function aboutGigabytes(megabytes: number | null | undefined): string | null {
  if (typeof megabytes !== "number" || !Number.isFinite(megabytes) || megabytes <= 0) return null;
  const gb = megabytes / 1024;
  return gb >= 20 ? `${Math.round(gb)} GB` : `${gb.toFixed(1)} GB`;
}
