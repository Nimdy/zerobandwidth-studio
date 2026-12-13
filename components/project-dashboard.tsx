"use client";
import { useState } from "react";
import Link from "next/link";
import { Portal } from "@/components/ui/portal";
import { Button, CONTROL_SURFACE, Heading, overlaySurface, PAGE_TITLE, Panel, PanelTitle, Segmented } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icon";
import { ContinueHero, EmptyStudio, FinalCutPlayer, HOME_CTA, ProjectCard } from "@/components/projects/home-cards";
import { ApiError, deleteProject, type PlanningStageRow } from "@/lib/api-client";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import type { Character, Project } from "@/lib/projects/types";
import {
  formatClock,
  homeMatches,
  homeSorted,
  projectHomeView,
  studioTotals,
  type HomeKindFilter,
  type HomeSort,
} from "@/lib/projects/home/project-home";
import { cn } from "@/lib/utils";

// Type-to-confirm: deleting purges the db entry AND every render on disk —
// a browser confirm() proved too easy to blow through (it erased a live
// session once). The name must be typed back before the button arms.
// Shared by the dashboard and the storage panel.
export function DeleteProjectModal({
  name,
  detail,
  onConfirm,
  onCancel,
}: {
  name: string;
  /** Extra consequence line, e.g. bytes reclaimed. */
  detail?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const armed = typed === name;
  return (
    <Portal><div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        className={cn(overlaySurface("danger"), "w-full max-w-md p-5")}
        onClick={(e) => e.stopPropagation()}
      >
        <PanelTitle as="h3" className="text-danger">Delete "{name}"?</PanelTitle>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          This permanently removes the project AND purges every render on disk
          (keyframes, clips, exports, canvas refs).{detail ? ` ${detail}` : ""}{" "}
          There is no undo. Type the project name to arm the button.
        </p>
        <input
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={name}
          className={cn(CONTROL_SURFACE, "focusable mt-3 w-full px-3 py-2 text-sm text-fg placeholder:text-muted/40")}
          onKeyDown={(e) => {
            if (e.key === "Enter" && armed) onConfirm();
            if (e.key === "Escape") onCancel();
          }}
        />
        <div className="mt-4 flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            className="border-danger bg-danger/20 text-danger hover:bg-danger/30"
            onClick={onConfirm}
            disabled={!armed}
          >
            Delete forever
          </Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </div></Portal>
  );
}

function deleteBlockedMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const jobs = error.details.activeJobs ?? [];
    if (jobs.length > 0) {
      const summary = jobs
        .slice(0, 3)
        .map((job) => `${job.kind} ${job.status}`)
        .join(", ");
      const more = jobs.length > 3 ? `, +${jobs.length - 3} more` : "";
      return `${error.message} Blocking job${jobs.length === 1 ? "" : "s"}: ${summary}${more}. Clear/cancel the queued work, then delete again.`;
    }
    if ((error.details.activeShotIds?.length ?? 0) > 0) {
      return `${error.message} Active shot${error.details.activeShotIds!.length === 1 ? "" : "s"}: ${error.details.activeShotIds!.join(", ")}.`;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Delete failed.";
}

/**
 * THE STUDIO HOME (owner, 2026-11-16: "lets get a bad ass … design... we have all the data... we have work
 * flows... lets wire it"). The most recently edited piece is the hero, to continue in one press; the rest are a library
 * of films in progress, each with its poster, filmstrip, place on the seven steps and how much of it exists. Search,
 * sort and a kind filter read the projects already loaded; the hero steps aside while they are in use, so what is
 * found is the whole answer.
 */
export function ProjectDashboard({
  initialProjects,
  characters,
  staleSketchPanelIdsByProject,
  filmStagesByProject = {},
  managedReferenceEngine = "qwen-image-edit",
}: {
  initialProjects: Project[];
  /** The library's characters: a film in planning reads its step with them, as its own card does. */
  characters: readonly Character[];
  staleSketchPanelIdsByProject: Readonly<Record<string, readonly string[]>>;
  /** Each film in planning's stage table (`homeReadsFilmPlanning`), read by the page: its card says the step its own card says. */
  filmStagesByProject?: Readonly<Record<string, readonly PlanningStageRow[]>>;
  /** The engine this machine draws managed character views with, for the Director's program those steps are read from. */
  managedReferenceEngine?: CharacterManagedReferenceEngine;
}) {
  const [projects, setProjects] = useState<Project[]>(initialProjects);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<HomeSort>("recent");
  const [kind, setKind] = useState<HomeKindFilter>("all");
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  const views = new Map(projects.map((project) => {
    const stages = filmStagesByProject[project.id];
    return [project.id, projectHomeView(project, staleSketchPanelIdsByProject[project.id] ?? [], stages ? { stages, characters, managedReferenceEngine } : null)];
  }));
  const totals = studioTotals(projects);
  const filtering = query.trim() !== "" || kind !== "all";
  const hero = filtering ? null : homeSorted(projects, "recent")[0] ?? null;
  const heroView = hero ? views.get(hero.id) ?? null : null;
  const library = homeSorted(projects.filter((project) => project.id !== hero?.id
    && homeMatches(project, query)
    && (kind === "all" || views.get(project.id)?.kind === kind)), sort);
  const kindsPresent = Object.values(totals.kinds).filter((count) => count > 0).length;
  const playingView = playing ? views.get(playing) ?? null : null;

  function requestDelete(project: Project) {
    setDeleteError(null);
    setDeleting(project);
  }

  async function confirmDelete() {
    const project = deleting;
    if (!project) return;
    setDeleting(null);
    const idx = projects.findIndex((p) => p.id === project.id);
    setProjects((ps) => ps.filter((p) => p.id !== project.id));
    try {
      await deleteProject(project.id);
    } catch (error) {
      // Restore at its original position, not the front.
      setProjects((ps) => {
        const next = [...ps];
        next.splice(idx < 0 ? next.length : idx, 0, project);
        return next;
      });
      setDeleteError(deleteBlockedMessage(error));
    }
  }

  const studioNumbers: readonly (readonly [string, string])[] = [
    ["Projects", String(totals.projects)],
    ["Stills", String(totals.stills)],
    ["Clips", String(totals.clips)],
    ["Final cuts", String(totals.finalCuts)],
    ["Footage", formatClock(totals.footageSeconds)],
  ];

  return (
    <div data-projects-home className="space-y-10 max-sm:-mx-1 sm:space-y-12">
      {/*
        ONE DOOR. This opened a three-step modal wizard — Basics, Video type,
        Quality — alongside the Studio's "Start a piece", and both POSTed
        /api/projects. Two doors asking overlapping questions is how a project
        ends up with settings its creator never saw. New project is a link to
        that one door, /projects/new, and creates nothing itself.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div className="min-w-0">
          <p className="text-meta font-semibold uppercase tracking-[0.3em] text-accent">ZeroBandwidth Studio</p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Your <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">studio</span>
          </h1>
          <p className="mt-1 text-sm text-muted">One platform. Multiple creative worlds. <span className="text-fg">Fully local.</span></p>
        </div>
        <div className="flex min-w-0 flex-wrap items-end gap-x-8 gap-y-4">
          {projects.length > 0 && (
            <dl aria-label="Your studio in numbers" className="flex flex-wrap gap-x-6 gap-y-3">
              {studioNumbers.map(([label, value]) => (
                <div key={label} data-studio-number={label} className="min-w-0">
                  <dt className="text-2xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
                  <dd className="font-mono text-xl font-semibold tabular-nums text-fg">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <Link href="/projects/new" className={HOME_CTA}>
            <span aria-hidden="true" className="text-base leading-none">+</span> New project
          </Link>
        </div>
      </header>

      {deleteError && (
        <Panel tone="warm" role="alert" className="px-4 py-3 text-sm text-warm">
          {deleteError}
        </Panel>
      )}

      {projects.length === 0 ? (
        <EmptyStudio />
      ) : (
        <>
          {hero && heroView && (
            <ContinueHero view={heroView} onPlay={() => setPlaying(hero.id)} onDelete={() => requestDelete(hero)} />
          )}

          {(filtering || library.length > 0) && (
            <section aria-labelledby="studio-library" className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div className="flex min-w-0 items-baseline gap-3">
                  <Heading as="h2" id="studio-library">{filtering ? "Found" : "More projects"}</Heading>
                  <p className="font-mono text-sm tabular-nums text-muted">{library.length}{filtering ? ` of ${projects.length}` : ""}</p>
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
                  <label className="relative min-w-0 flex-[1_1_14rem] sm:w-72 sm:flex-none">
                    <Icon name="search" size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input type="search" aria-label="Find a project" placeholder="Find a project…" value={query} onChange={(event) => setQuery(event.target.value)} className={cn(CONTROL_SURFACE, "focusable h-9 w-full pl-9 pr-3 text-sm text-fg placeholder:text-muted/60")} />
                  </label>
                  <Segmented label="Sort projects" size="sm" value={sort} onChange={setSort} options={[{ id: "recent", label: "Recent" }, { id: "name", label: "Name" }]} />
                  {kindsPresent > 1 && (
                    <Segmented label="Show one kind" size="sm" value={kind} onChange={setKind} options={[{ id: "all", label: "All" }, { id: "film", label: `Films · ${totals.kinds.film}` }, { id: "music-video", label: `Music videos · ${totals.kinds["music-video"]}` }]} />
                  )}
                </div>
              </div>

              {library.length === 0 ? (
                <Panel tone="dashed" className="flex flex-col items-center gap-3 p-10 text-center">
                  <p className="text-sm text-muted">No projects match {query.trim() ? <>&ldquo;{query.trim()}&rdquo;</> : "this filter"}.</p>
                  <Button variant="subtle" size="sm" onClick={() => { setQuery(""); setKind("all"); }}>Show every project</Button>
                </Panel>
              ) : (
                <ul aria-label="Projects" className="grid grid-cols-1 gap-5 md:grid-cols-2 2xl:grid-cols-3 min-[2400px]:grid-cols-4">
                  {library.map((project, index) => (
                    <ProjectCard key={project.id} view={views.get(project.id)!} index={index} onPlay={() => setPlaying(project.id)} onDelete={() => requestDelete(project)} />
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      {playingView && <FinalCutPlayer view={playingView} onClose={() => setPlaying(null)} />}

      {deleting && (
        <DeleteProjectModal
          name={deleting.name}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            setDeleting(null);
            setDeleteError(null);
          }}
        />
      )}
    </div>
  );
}
