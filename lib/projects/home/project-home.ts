/**
 * THE STUDIO HOME, AS A READING OF THE PROJECTS (owner, 2026-11-16: "everything else feels cutting edge this feels
 * [bad]... we have all the data... we have work flows... lets wire it").
 *
 * Pure and client-safe: one view per project, derived from what the project already stores and from the workspace's
 * own resume rule (`artistResumeStage`), so the home and the workspace never disagree about where a piece is. It
 * decides nothing, writes nothing and fetches nothing; every number is a count of something on the record.
 */
import type { Character, ComfyRef, Project, Shot } from "@/lib/projects/types";
import type { PlanningStageRow } from "@/lib/api-client";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import { ARTIST_STAGES, artistResumeStage, type ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { FILM_PATH, filmCardStep } from "@/lib/director/film-next-step";
import { directorFirstConversationApplies } from "@/lib/director/first-conversation";
import { directorProgram } from "@/lib/director/program";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { PROJECT_CUT_WORDS, projectCutState, projectFilmCompletionNewerWords } from "@/lib/projects/project-cut-state";
import { editSequenceFilmCompletion } from "@/lib/projects/edit-sequence-state";

export type HomeKind = "film" | "music-video";
export type HomeSort = "recent" | "name";
export type HomeKindFilter = "all" | HomeKind;
export type HomeStepState = "done" | "current" | "todo";

/** Thumbnail widths the view route serves (VIEW_THUMBNAIL_WIDTHS): a card poster, the hero poster, a filmstrip frame. */
export const HOME_CARD_POSTER_WIDTH = 960;
export const HOME_HERO_POSTER_WIDTH = 1280;
export const HOME_FRAME_WIDTH = 320;

export interface HomeStep {
  readonly tab: ArtistStage;
  /** The workspace tab's own name (Brief … Edit), so the path reads like the tabs it leads to. */
  readonly label: string;
  /** The same step in a new artist's words (FILM_PATH: Story … Edit). */
  readonly plain: string;
  readonly state: HomeStepState;
}

export interface HomePoster {
  readonly source: "keyframe" | "board";
  readonly ref: ComfyRef;
  /** Empty for a keyframe (the title says what it is); a board drawing names its panel. */
  readonly alt: string;
  /** A board drawing whose current source no longer matches the one it was drawn from. */
  readonly stale: boolean;
}

export interface HomeFrame {
  readonly id: string;
  readonly number: number;
  readonly label: string;
  readonly ref: ComfyRef | null;
  readonly alt: string;
  /** A shot whose clip exists: the frame has motion behind it. */
  readonly moving: boolean;
  readonly stale: boolean;
}

export interface HomeStat {
  readonly label: string;
  readonly value: string;
  /** "of N": the denominator, shown quieter. */
  readonly of?: string;
  /** 0..1 when the stat is a fraction of something. */
  readonly fraction?: number;
}

export interface ProjectHomeView {
  readonly id: string;
  readonly name: string;
  readonly kind: HomeKind;
  readonly kindLabel: string;
  /** A music video's song, or a film's genre when one is set. */
  readonly subtitle: string | null;
  /** The first sentence of the artist's own brief (else treatment), at most ~140 characters. */
  readonly logline: string | null;
  readonly aspect: string;
  readonly updatedAt: string;
  readonly stage: ArtistStage;
  readonly stageLabel: string;
  /** "Step 5 of 7" and its plain name. */
  readonly stepNumber: number;
  readonly stepName: string;
  /** "complete": the artist marked an approved Editor master as the finished film (owner decision D); "kept": the earlier master's own flag. */
  readonly status: "complete" | "kept" | "cut-ready" | "in-progress";
  /** "Next: Still", "✓ Film complete" once the artist marks the film complete, or "✓ Cut kept" once the earlier final cut is kept. */
  readonly nextLabel: string;
  /** The next step in plain words, with the counts that make it concrete. */
  readonly nextWords: string;
  /** The Continue link's words: "Continue Still", or "Open Edit" for a finished film or a kept cut. */
  readonly cta: string;
  /** Where Continue opens: the project, on the step's own tab when that is not where the workspace would resume. */
  readonly href: string;
  readonly steps: readonly HomeStep[];
  readonly poster: HomePoster | null;
  readonly frames: { readonly source: "shots" | "board" | null; readonly items: readonly HomeFrame[] };
  readonly counts: { readonly shots: number; readonly stills: number; readonly clips: number; readonly panels: number; readonly drawnPanels: number; readonly approved: number };
  readonly runtime: { readonly seconds: number; readonly target: number | null; readonly source: "cut" | "clips" };
  /** The most recent take, for a living poster. */
  readonly take: ComfyRef | null;
  /** The cut the home plays: the finished film's master once the film is complete, else the earlier final cut. */
  readonly finalCut: { readonly ref: ComfyRef; readonly kept: boolean; readonly complete?: boolean } | null;
  /** A stable index into the typographic poster's palettes. */
  readonly tone: number;
}

const STAGE_LABEL: Readonly<Record<ArtistStage, string>> = Object.fromEntries(
  ARTIST_STAGES.map((label) => [label.toLowerCase(), label]),
) as Record<ArtistStage, string>;

export function homeKind(project: Pick<Project, "kind">): HomeKind {
  /* Film and Visual piece both store "visual" (lib/studio/kernel/piece.ts); an absent kind is a pre-feature music video. */
  return project.kind === "visual" ? "film" : "music-video";
}

export const HOME_KIND_LABEL: Readonly<Record<HomeKind, string>> = { film: "Film", "music-video": "Music video" };

function time(iso: string | undefined): number {
  const value = Date.parse(iso ?? "");
  return Number.isFinite(value) ? value : 0;
}

function byIndex(shots: readonly Shot[]): Shot[] {
  return [...shots].sort((a, b) => a.index - b.index);
}

/** The most recently touched shot carrying `pick`, the first in order on a tie. */
function latest(shots: readonly Shot[], pick: (shot: Shot) => ComfyRef | null | undefined): ComfyRef | null {
  let best: { at: number; ref: ComfyRef } | null = null;
  for (const shot of byIndex(shots)) {
    const ref = pick(shot);
    if (!ref) continue;
    const at = time(shot.updatedAt);
    if (!best || at > best.at) best = { at, ref };
  }
  return best?.ref ?? null;
}

/**
 * A LOGLINE, NOT THE STORY. The card used to print the brief or treatment raw, three lines of it, so a piece with no
 * pictures yet read as a paragraph of prose cut mid-word. This keeps the artist's own first sentence, plain (no
 * markdown marks), and stops at a word within `max` characters.
 */
export function homeLogline(text: string | null | undefined, max = 140): string | null {
  const clean = (text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;
  let end = clean.length;
  for (const match of clean.matchAll(/[.!?…](?=\s|$)/g)) {
    if ((match.index ?? 0) + 1 >= 24) { end = (match.index ?? 0) + 1; break; }
  }
  const sentence = clean.slice(0, end);
  if (sentence.length <= max) return sentence;
  const cut = sentence.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/, "")}…`;
}

/** m:ss, or h:mm:ss from an hour. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function editedAgo(iso: string, now: number = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (!Number.isFinite(mins)) return "edited";
  if (mins < 1) return "edited just now";
  if (mins < 60) return `edited ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `edited ${hours}h ago`;
  return `edited ${Math.floor(hours / 24)}d ago`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function nextWords(project: Project, stage: ArtistStage, counts: ProjectHomeView["counts"], kind: HomeKind): string {
  switch (stage) {
    case "brief":
      /* An adopted Director story empties the brief on purpose: the story is there, and its reading waits on Brief. */
      if (project.directorStoryAdoption && project.treatment?.trim()) return "Your story is adopted. Check how the Director read it, then choose a look.";
      if (!project.brief?.trim()) {
        return kind === "music-video" && !project.song ? "Pick the song it is cut to, and say what it is about." : "Say what it is about, how long it runs, and any music or narration.";
      }
      return kind === "film" ? "Shape the idea into a story with the Director." : "Finish the brief, then choose a look.";
    case "look":
      return "Choose a look: visual directions side by side.";
    case "references":
      return "Who and where: your characters and places.";
    case "board":
      if (counts.panels === 0) return "Plan the shots on a storyboard.";
      if (counts.drawnPanels < counts.panels) return `${counts.drawnPanels} of ${plural(counts.panels, "panel")} drawn on the board.`;
      return `All ${plural(counts.panels, "panel")} drawn on the board.`;
    case "still": {
      const waiting = counts.shots - counts.stills;
      return `${waiting} of ${plural(counts.shots, "shot")} still ${waiting === 1 ? "needs its" : "need their"} opening frame.`;
    }
    case "motion": {
      const waiting = counts.shots - counts.clips;
      return `${waiting} of ${plural(counts.shots, "shot")} still ${waiting === 1 ? "needs its" : "need their"} clip.`;
    }
    case "edit": {
      /* The Editor's cut too (2026-11-19), read the way the Director's cut step reads it. */
      const cut = projectCutState(project);
      if (cut === "complete") return ["The film is complete.", projectFilmCompletionNewerWords(project)].filter(Boolean).join(" ");
      if (cut === "kept") return "The final cut is kept.";
      if (cut === "master") return "A final cut is exported. Watch it, then keep it or keep cutting.";
      if (cut !== "none") return PROJECT_CUT_WORDS[cut].say;
      return counts.shots === 1 ? "Its one clip is ready. Export it as the cut." : `All ${counts.shots} clips are ready. Cut them together and export.`;
    }
  }
}

/**
 * A FILM IN PLANNING, READ AS ITS OWN CARD READS IT (Four Seasons take 5, 2026-11-20: the home said "Step 1 of 7 · Story ·
 * Next: Brief — Your story is adopted. Check how the Director read it, then choose a look." while the film was at its
 * places, step 3). Adopting a story empties the brief and no Shot exists until the board is built, so the resume rule
 * could only say Brief, at every planning step. While a film plans, the page reads its planning stage table, the reading
 * its own card reads, and the home says the step `filmCardStep` says (without the Director's question and the places'
 * view readings, which only the open project reads).
 */
export interface HomeFilmPlanning {
  readonly stages: readonly PlanningStageRow[];
  readonly characters: readonly Character[];
  readonly managedReferenceEngine: CharacterManagedReferenceEngine;
}

/** A film the resume rule cannot place: it plans with the Director, its story is begun, and it has no Shots yet. */
export function homeReadsFilmPlanning(project: Project): boolean {
  return filmPlanningApplies(project) && project.shots.length === 0 && !directorFirstConversationApplies(project);
}

export function projectHomeView(project: Project, staleSketchPanelIds: readonly string[] = [], film: HomeFilmPlanning | null = null): ProjectHomeView {
  const kind = homeKind(project);
  const resume = artistResumeStage(project);
  const filmStep = film && homeReadsFilmPlanning(project) ? filmCardStep({ project, snapshot: null, stages: film.stages, tab: resume,
    program: directorProgram(project, film.characters, { staleSketchPanelIds, managedReferenceEngine: film.managedReferenceEngine, planningStages: film.stages }) }) : null;
  const stage = filmStep?.tab ?? resume;
  /* THE FILM IS COMPLETE (owner decision D) when the artist marked an approved Editor master as the finished film and that
     still stands; the earlier master's own kept flag reads as before. Either one is a finished piece on the home. */
  const finishedMaster = editSequenceFilmCompletion(project.editor);
  const complete = finishedMaster.complete && !!finishedMaster.master;
  const kept = !!project.finalCutApproved;
  const finished = complete || kept;
  const shots = byIndex(project.shots);
  const panels = [...(project.storyboardBoard?.panels ?? [])].sort((a, b) => a.order - b.order);
  const stale = new Set(staleSketchPanelIds);
  const counts = {
    shots: shots.length,
    stills: shots.filter((shot) => shot.keyframe).length,
    clips: shots.filter((shot) => shot.clip).length,
    panels: panels.length,
    drawnPanels: panels.filter((panel) => panel.art).length,
    approved: shots.filter((shot) => shot.status === "approved").length,
  };

  const here = ARTIST_STAGES.findIndex((label) => label.toLowerCase() === stage);
  const steps: HomeStep[] = ARTIST_STAGES.map((label, index) => {
    const tab = label.toLowerCase() as ArtistStage;
    return {
      tab,
      label,
      plain: FILM_PATH.find((row) => row.tab === tab)?.name ?? label,
      state: finished || index < here ? "done" : index === here ? "current" : "todo",
    };
  });

  const keyframe = latest(shots, (shot) => shot.keyframe);
  const drawn = panels.find((panel) => panel.art);
  const poster: HomePoster | null = keyframe
    ? { source: "keyframe", ref: keyframe, alt: "", stale: false }
    : drawn?.art
      ? { source: "board", ref: drawn.art.ref, alt: `Panel ${drawn.order + 1}: ${drawn.beat || "Untitled panel"}`, stale: stale.has(drawn.id) }
      : null;

  const frames: ProjectHomeView["frames"] = shots.length > 0
    ? {
      source: "shots",
      items: shots.map((shot, index) => ({
        id: shot.id,
        number: index + 1,
        label: shot.label?.trim() || `Shot ${index + 1}`,
        ref: shot.keyframe ?? null,
        alt: "",
        moving: !!shot.clip,
        stale: false,
      })),
    }
    : panels.length > 0
      ? {
        source: "board",
        items: panels.map((panel) => ({
          id: panel.id,
          number: panel.order + 1,
          label: panel.beat || "Untitled panel",
          ref: panel.art?.ref ?? null,
          alt: panel.art ? `Panel ${panel.order + 1}: ${panel.beat || "Untitled panel"}` : "",
          moving: false,
          stale: !!panel.art && stale.has(panel.id),
        })),
      }
      : { source: null, items: [] };

  const cutSeconds = (project.finalCut?.timeline ?? []).reduce((sum, row) => sum + (Number.isFinite(row.seconds) ? row.seconds : 0), 0);
  const clipSeconds = shots.reduce((sum, shot) => sum + (shot.clip && Number.isFinite(shot.durationSeconds) ? shot.durationSeconds : 0), 0);
  const target = kind === "music-video"
    ? project.song?.durationSeconds ?? project.targetDurationSeconds ?? null
    : project.targetDurationSeconds ?? null;

  const stageLabel = STAGE_LABEL[stage];
  const path = FILM_PATH.findIndex((row) => row.tab === stage);
  return {
    id: project.id,
    name: project.name,
    kind,
    kindLabel: HOME_KIND_LABEL[kind],
    subtitle: kind === "music-video"
      ? project.songTitle?.trim() || project.song?.name || "No song yet"
      : project.genre?.trim() || null,
    logline: homeLogline(project.brief) ?? homeLogline(project.treatment),
    aspect: project.aspect,
    updatedAt: project.updatedAt,
    stage,
    stageLabel,
    stepNumber: (path < 0 ? here : path) + 1,
    stepName: FILM_PATH[path]?.name ?? stageLabel,
    status: complete ? "complete" : kept ? "kept" : project.finalCut ? "cut-ready" : "in-progress",
    nextLabel: complete ? "✓ Film complete" : kept ? "✓ Cut kept" : `Next: ${stageLabel}`,
    nextWords: filmStep ? `${filmStep.title}${/[.?!…]$/.test(filmStep.title) ? "" : "."}` : nextWords(project, stage, counts, kind),
    cta: finished ? "Open Edit" : `Continue ${stageLabel}`,
    href: stage === resume ? `/projects/${project.id}` : `/projects/${project.id}?stage=${stage}`,
    steps,
    poster,
    frames,
    counts,
    runtime: cutSeconds > 0 ? { seconds: cutSeconds, target, source: "cut" } : { seconds: clipSeconds, target, source: "clips" },
    take: latest(shots, (shot) => shot.clip),
    finalCut: complete && finishedMaster.master ? { ref: finishedMaster.master.ref, kept: true, complete: true } : project.finalCut?.ref ? { ref: project.finalCut.ref, kept } : null,
    tone: homeTone(project.id),
  };
}

/**
 * The three stats every card carries: stills and clips against the shots (the board's panels and drawings before any
 * shot exists), and runtime against the target. A count with nothing to count it against is a bare number, never
 * "0 / 0".
 */
export function homeStats(view: ProjectHomeView): HomeStat[] {
  const { shots, stills, clips, panels, drawnPanels } = view.counts;
  const runtimeLabel = view.runtime.source === "cut" ? "Cut" : "Runtime";
  const runtime: HomeStat = view.runtime.target
    ? { label: runtimeLabel, value: formatClock(view.runtime.seconds), of: formatClock(view.runtime.target), fraction: Math.min(1, view.runtime.seconds / view.runtime.target) }
    : { label: runtimeLabel, value: formatClock(view.runtime.seconds) };
  const share = (label: string, count: number, of: number): HomeStat => of > 0
    ? { label, value: String(count), of: String(of), fraction: count / of }
    : { label, value: String(count) };
  if (shots === 0 && panels > 0) return [{ label: "Panels", value: String(panels) }, share("Drawn", drawnPanels, panels), runtime];
  return [share("Stills", stills, shots), share("Clips", clips, shots), runtime];
}

/** Six palettes for a poster with no pictures; the same project always gets the same one. */
export const HOME_TONE_COUNT = 6;
export function homeTone(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return hash % HOME_TONE_COUNT;
}

/** The search the dashboard always had: the project's own name, brief and treatment. */
export function homeMatches(project: Pick<Project, "name" | "brief" | "treatment">, query: string): boolean {
  const words = query.trim().toLowerCase();
  return !words || `${project.name} ${project.brief ?? ""} ${project.treatment ?? ""}`.toLowerCase().includes(words);
}

export function homeSorted<T extends Pick<Project, "name" | "updatedAt">>(projects: readonly T[], sort: HomeSort): T[] {
  return [...projects].sort(sort === "name"
    ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    : (a, b) => time(b.updatedAt) - time(a.updatedAt));
}

export interface StudioTotals {
  readonly projects: number;
  readonly stills: number;
  readonly clips: number;
  readonly finalCuts: number;
  readonly footageSeconds: number;
  readonly kinds: Readonly<Record<HomeKind, number>>;
}

export function studioTotals(projects: readonly Project[]): StudioTotals {
  const kinds: Record<HomeKind, number> = { film: 0, "music-video": 0 };
  let stills = 0, clips = 0, finalCuts = 0, footageSeconds = 0;
  for (const project of projects) {
    kinds[homeKind(project)] += 1;
    for (const shot of project.shots) {
      if (shot.keyframe) stills += 1;
      if (shot.clip) {
        clips += 1;
        if (Number.isFinite(shot.durationSeconds)) footageSeconds += shot.durationSeconds;
      }
    }
    /* An exported cut is the shot-order master OR an Editor export (review 2026-12-12: since the Editor became the one
       edit surface its exports are where cuts live, and the home said "Final cuts 0" beside a card reading "Your cut is
       exported"). One per piece, however many times it was exported. */
    if (project.finalCut || (project.editor?.exports?.length ?? 0) > 0) finalCuts += 1;
  }
  return { projects: projects.length, stills, clips, finalCuts, footageSeconds, kinds };
}
