"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { viewUrl } from "@/lib/api-client";
import type { ComfyRef, Project } from "@/lib/projects/types";
import { cn, formatClock } from "@/lib/utils";

/**
 * WHAT THE HERO SHOWS BEHIND THE TITLE: the film's own latest picture. The still of the shot touched most recently
 * (its take too, when it has one, played muted under the title); before any still, the first drawn board panel;
 * before anything is drawn, nothing, and the hero shows the studio's own light instead. It reads what is on the
 * project and invents nothing: no picture is generated or chosen for the hero.
 */
export function workspaceBackdrop(project: Pick<Project, "shots" | "storyboardBoard">): { still: ComfyRef; clip: ComfyRef | null; caption: string } | null {
  const pictured = project.shots.filter((shot) => !!shot.keyframe);
  if (pictured.length > 0) {
    const latest = [...pictured].sort((a, b) => ((Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)) || b.index - a.index)[0];
    return { still: latest.keyframe!, clip: latest.clip ?? null, caption: latest.clip ? `Latest take · ${latest.label}` : `Latest still · ${latest.label}` };
  }
  const panel = [...(project.storyboardBoard?.panels ?? [])].sort((a, b) => a.order - b.order).find((entry) => !!entry.art);
  return panel?.art ? { still: panel.art.ref, clip: null, caption: `Board sketch · panel ${panel.order + 1}` } : null;
}

const KIND_WORDS: Record<string, string> = { visual: "Film", "music-video": "Music video" };

/**
 * THE PROJECT'S HERO (owner, 2026-11-16: "make this … thing cutting edge ... feeling alive"). The film's own
 * latest still drifts behind the title as a slow push-in, its latest take plays muted over it where there is one, and
 * a poster of the same picture sits beside the title. Its facts: what kind of piece, how many shots, and the runtime
 * against the target as a meter. The rename heading and the actions are the workspace's own, passed in, so every
 * control keeps its owner. It is the same header on every stage, Edit included (owner, 2026-11-22: "it should all
 * match"); the one-line form Edit used to have is gone.
 *
 * Its direct children are the backdrop, the poster, the title block and the actions: the title block grows from an
 * 18rem basis, so on a phone the actions wrap under the title instead of squeezing it to a word a line.
 */
export function WorkspaceHero({ project, heading, runtimeWords, runtimeSeconds, targetSeconds, actions }: {
  project: Project;
  /** The page's <h1>, or the rename field in its place. */
  heading: ReactNode;
  /** The runtime as the workspace reads it ("0:20 runtime", "31.875s sequence", "Cut needs verification"). */
  runtimeWords: string;
  runtimeSeconds: number | null;
  targetSeconds: number | null;
  actions: ReactNode;
}) {
  const over = runtimeSeconds !== null && targetSeconds !== null && runtimeSeconds > targetSeconds;
  const share = runtimeSeconds !== null && targetSeconds ? Math.min(1, runtimeSeconds / targetSeconds) : 0;
  const shots = `${project.shots.length} shot${project.shots.length === 1 ? "" : "s"}`;
  const facts = <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
    <span className="tabular-nums">{shots}</span>
    <span className="tabular-nums text-fg/90">{runtimeWords}</span>
    {targetSeconds !== null && <span className="flex items-center gap-2">
      <span aria-hidden className="relative h-1.5 w-24 overflow-hidden rounded-full bg-line sm:w-32">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", over ? "bg-warm" : "bg-linear-to-r from-accent via-brand-violet to-brand-magenta")} style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      <span className={cn("tabular-nums", over ? "text-warm" : "text-muted")}>target {formatClock(targetSeconds)}</span>
    </span>}
  </span>;

  const backdrop = workspaceBackdrop(project);
  const kind = KIND_WORDS[project.kind ?? ""] ?? "Piece";
  return <header data-workspace-hero={backdrop ? (backdrop.clip ? "take" : "still") : "light"}
    /* With no picture yet the hero has nothing to show above the title, so it is only as tall as the title (2026-11-16). */
    className={cn("relative isolate z-20 flex min-w-0 flex-wrap items-end gap-x-6 gap-y-3 px-4 pb-4 sm:px-6 sm:pb-5", backdrop ? "min-h-40 pt-14 sm:min-h-48 sm:pt-20" : "pt-5 sm:pt-6")}>
    {/* The backdrop clips itself, so a menu opened from the actions can fall past the hero's edge. */}
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl ring-1 ring-inset ring-line">
      <div className="absolute inset-0 bg-bg" />
      {backdrop ? <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={viewUrl(backdrop.still, { width: 1280 })} alt="" className="zb-ws-drift absolute inset-0 h-full w-full object-cover opacity-70" />
        {backdrop.clip && <video src={viewUrl(backdrop.clip)} poster={viewUrl(backdrop.still, { width: 1280 })} autoPlay muted loop playsInline preload="metadata"
          className="absolute inset-0 h-full w-full object-cover opacity-60 motion-reduce:hidden" />}
      </> : <>
        <div className="zb-ws-glow absolute -left-1/4 -top-1/2 h-[160%] w-[70%] rounded-full bg-radial from-accent/30 to-transparent blur-3xl" />
        <div className="zb-ws-glow absolute -bottom-1/2 -right-1/4 h-[160%] w-[60%] rounded-full bg-radial from-brand-magenta/25 to-transparent blur-3xl [animation-delay:-7s]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:48px_48px] opacity-25 [mask-image:radial-gradient(ellipse_at_center,black_10%,transparent_75%)]" />
      </>}
      {/* Scrims: the title and facts stay readable over any picture. */}
      <div className="absolute inset-0 bg-linear-to-t from-bg via-bg/75 to-bg/10" />
      <div className="absolute inset-0 bg-linear-to-r from-bg/85 via-bg/30 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-px bg-linear-to-r from-accent via-brand-violet to-brand-magenta opacity-70" />
      {backdrop && <p className="absolute right-4 top-3 max-w-[60%] truncate text-2xs font-semibold uppercase tracking-[0.2em] text-fg/60">{backdrop.caption}</p>}
    </div>
    {backdrop && <figure aria-hidden className="hidden w-36 shrink-0 overflow-hidden rounded-lg shadow-[0_18px_50px_-18px_var(--color-accent)] ring-1 ring-fg/15 sm:block lg:w-44">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={viewUrl(backdrop.still, { width: 480 })} alt="" className="aspect-video w-full object-cover" />
    </figure>}
    <div className="min-w-0 flex-[1_1_18rem] space-y-1.5">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.25em]">
        <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
        <span aria-hidden className="text-muted/60">›</span>
        <span className="text-fg/70">{kind}</span>
      </p>
      {heading}
      {facts}
    </div>
    <div className="flex flex-wrap items-center gap-2 sm:rounded-xl sm:bg-bg/45 sm:p-1.5 sm:ring-1 sm:ring-line/70 sm:backdrop-blur-md">{actions}</div>
  </header>;
}
