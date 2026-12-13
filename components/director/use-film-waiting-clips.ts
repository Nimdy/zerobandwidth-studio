"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchProject, renderStage } from "@/lib/api-client";
import { shotStartsFrom } from "@/lib/continuity/plan";
import { renderQueueClipLane, shotRenderInFlight } from "@/lib/projects/render-queue-order";
import { shotNumber } from "@/lib/projects/shot-number";
import type { Project } from "@/lib/projects/types";

/**
 * CLIPS THAT WAIT FOR THE CLIP BEFORE THEM (owner, 2026-12-06: "continue from a shot"). A shot set to start where the one
 * before ends opens on that clip's last frame, which admission reads when the clip is queued, so it cannot be queued with
 * the clip it starts from. The artist's press names it anyway; this keeps that press until the clip before lands, then
 * sends the same clip admission the shot's own render sends, one shot at a time and only once. A clip before it that
 * fails ends the wait with that reason. Kept for the browser tab (sessionStorage), so moving between steps keeps it.
 */
export interface FilmWaitingClips {
  readonly waiting: ReadonlySet<string>;
  readonly add: (shotIds: readonly string[]) => void;
  readonly drop: (shotId: string) => void;
  /** The last thing the wait did that the artist should read: a clip it sent, or why it stopped. */
  readonly note: string | null;
}

const key = (projectId: string) => `zb-film-waiting-clips:${projectId}`;

function readStored(projectId: string): string[] {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key(projectId)) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function useFilmWaitingClips(project: Project, onProjectUpdated: (project: Project) => void): FilmWaitingClips {
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(() => new Set(typeof window === "undefined" ? [] : readStored(project.id)));
  const [note, setNote] = useState<string | null>(null);
  const sending = useRef(new Set<string>());

  const store = useCallback((next: ReadonlySet<string>) => {
    setWaiting(next);
    try { window.sessionStorage.setItem(key(project.id), JSON.stringify([...next])); } catch { /* the wait still holds for this page */ }
  }, [project.id]);
  const add = useCallback((ids: readonly string[]) => store(new Set([...waiting, ...ids])), [store, waiting]);
  const drop = useCallback((id: string) => { const next = new Set(waiting); next.delete(id); store(next); }, [store, waiting]);

  useEffect(() => {
    if (!waiting.size) return;
    const next = new Set(waiting);
    const due: string[] = [];
    for (const id of waiting) {
      const shot = project.shots.find(row => row.id === id);
      const from = shot ? shotStartsFrom(project, shot) : null;
      if (!shot || !from || shot.clip || shotRenderInFlight(shot)) { next.delete(id); continue; }
      if (from.clip && !shotRenderInFlight(from)) { due.push(id); next.delete(id); continue; }
      if (from.status === "failed" && !shotRenderInFlight(from) && !waiting.has(from.id)) {
        next.delete(id);
        setNote(`Shot ${shotNumber(shot, project.shots)} was waiting for Shot ${shotNumber(from, project.shots)}'s clip, which did not finish, so it was not rendered.`);
      }
    }
    if (next.size !== waiting.size) store(next);
    for (const id of due) {
      if (sending.current.has(id)) continue;
      sending.current.add(id);
      const shot = project.shots.find(row => row.id === id)!;
      void (async () => {
        try {
          await renderStage(project.id, id, "clip", false, renderQueueClipLane(shot));
          setNote(`Shot ${shotNumber(shot, project.shots)}'s clip is queued: the clip before it landed.`);
          onProjectUpdated(await fetchProject(project.id));
        } catch (cause) {
          setNote(`Shot ${shotNumber(shot, project.shots)} could not be queued:${cause instanceof Error ? cause.message : "the request failed"}.`);
        } finally {
          sending.current.delete(id);
        }
      })();
    }
  }, [project, waiting, store, onProjectUpdated]);

  return { waiting, add, drop, note };
}
