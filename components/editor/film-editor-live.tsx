"use client";

import { useEffect, useRef, useState } from "react";
import { fetchShotTakeRuns, fetchStoryboardBoard, getProjectActiveWork } from "@/lib/api-client";
import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import type { FilmEditorActiveWork } from "@/lib/projects/film-editor-model";
import type { TakeStackRun } from "@/lib/projects/take-stack";
import type { ViewRender } from "@/lib/telemetry/telemetry-view";
import type { Project } from "@/lib/projects/types";

/**
 * WHAT THE WHOLE-FILM EDITOR READS, LIVE. Every read is a GET of a route the studio already serves, and none writes:
 * the project's GPU ledger (`active-work`) and the machine's queue every four seconds, the relay's sampler progress while
 * a job is on the GPU, this machine's telemetry once a minute (the medians and the GPU spent), the board's out-of-date
 * readings whenever the board moves, and each built shot's Runs whenever its media or render moves.
 */
export interface FilmEditorLive {
  readonly activeWork: readonly FilmEditorActiveWork[] | null;
  /** Render jobs waiting on this machine, any project; null until read. */
  readonly machineQueued: number | null;
  readonly progress: { readonly value: number; readonly max: number } | null;
  /** When the job now on the GPU was first seen running here (ms since the epoch), keyed by its Run. */
  readonly runningSince: { readonly runId: string; readonly at: number } | null;
  readonly renders: readonly ViewRender[] | null;
  readonly staleSketchPanelIds: readonly string[];
  readonly staleStillShotIds: readonly string[];
  readonly handEditedPanelIds: readonly string[];
  readonly runs: Readonly<Record<string, readonly TakeStackRun[]>>;
  readonly now: number;
}

const POLL_MS = 4000;
/* What the header monitor leaves out of its queue count (components/monitor.tsx): CPU planning passes and a Lab ladder's own row. */
const renderItems = (items: unknown[]) => items.filter((item) => {
  const row = item as { kind?: unknown; jobClass?: unknown } | null;
  return row?.kind !== "planning pass" && row?.kind !== "lab ladder" && row?.jobClass !== "cpu";
});

export function useFilmEditorLive(project: Project): FilmEditorLive {
  const [activeWork, setActiveWork] = useState<readonly FilmEditorActiveWork[] | null>(null);
  const [machineQueued, setMachineQueued] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ value: number; max: number } | null>(null);
  const [runningSince, setRunningSince] = useState<{ runId: string; at: number } | null>(null);
  const [renders, setRenders] = useState<readonly ViewRender[] | null>(null);
  const [board, setBoard] = useState<{ stale: readonly string[]; stills: readonly string[]; edited: readonly string[] }>({ stale: [], stills: [], edited: [] });
  const [runs, setRuns] = useState<Readonly<Record<string, readonly TakeStackRun[]>>>({});
  const [now, setNow] = useState(() => Date.now());
  const projectId = project.id;

  /* The ledger and the machine's queue. */
  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const work = await getProjectActiveWork(projectId);
        if (live) setActiveWork(work.shots);
      } catch { /* the shots' own status stands in */ }
      try {
        const response = await fetch("/api/queue", { cache: "no-store" });
        if (response.ok) {
          const body = await response.json() as { items?: unknown[] };
          if (live && Array.isArray(body.items)) setMachineQueued(renderItems(body.items).filter((item) => (item as { status?: unknown }).status !== "running").length);
        }
      } catch { /* the film's own line stands in */ }
      if (live) setNow(Date.now());
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [projectId]);

  /* When the job on the GPU was first seen running: the time-left estimate counts from here. */
  const running = activeWork?.find((row) => row.status === "running" || row.status === "claimed") ?? null;
  const runningId = running?.runId ?? null;
  useEffect(() => {
    if (!runningId) { setRunningSince(null); setProgress(null); return; }
    setRunningSince((current) => current?.runId === runningId ? current : { runId: runningId, at: Date.now() });
  }, [runningId]);

  /* The relay's sampler progress, only while something of this film is on the GPU (one job at a time: it is that job's). */
  useEffect(() => {
    if (!runningId || typeof EventSource === "undefined") return;
    const events = new EventSource(COMFY_EVENTS_URL);
    events.onmessage = (event: MessageEvent) => {
      try {
        const message = JSON.parse(String(event.data)) as { type?: string; data?: { value?: number; max?: number } };
        if (message.type === "progress" && message.data?.max) setProgress({ value: message.data.value ?? 0, max: message.data.max });
      } catch { /* a frame that is not JSON says nothing */ }
    };
    return () => events.close();
  }, [runningId]);

  /* This machine's telemetry: its medians and the GPU spent per shot. */
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const response = await fetch("/api/telemetry?limit=200", { cache: "no-store" });
        if (!response.ok) { if (live) setRenders(null); return; }
        const body = await response.json() as { renders?: unknown };
        if (live) setRenders(Array.isArray(body.renders) ? body.renders as ViewRender[] : []);
      } catch { if (live) setRenders(null); }
    };
    void read();
    const timer = setInterval(() => void read(), 60_000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  /* The board's out-of-date readings, whenever the board moves. */
  const boardStamp = project.storyboardBoard?.updatedAt ?? null, hasBoard = !!project.storyboardBoard;
  useEffect(() => {
    if (!hasBoard) return;
    let live = true;
    void fetchStoryboardBoard(projectId)
      .then((reading) => { if (live) setBoard({ stale: reading.staleSketchPanelIds, stills: reading.staleStillShotIds ?? [], edited: reading.handEditedPanelIds ?? [] }); })
      .catch(() => { /* advisory: the film shows without its out-of-date marks */ });
    return () => { live = false; };
  }, [projectId, hasBoard, boardStamp]);

  /* Each built shot's Runs, read again when its media or render moves (a take landed, was put back, started or ended). */
  const marks = project.shots.map((shot) => `${shot.id}:${[shot.status, shot.stage, shot.keyframeRunId, shot.clipRunId, shot.keyframe?.filename, shot.clip?.filename, shot.takes?.length ?? 0].join("|")}`);
  const read = useRef(new Map<string, string>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const markKey = marks.join(",");
  useEffect(() => {
    for (const mark of marks) {
      const shotId = mark.slice(0, mark.indexOf(":"));
      if (read.current.get(shotId) === mark) continue;
      read.current.set(shotId, mark);
      void fetchShotTakeRuns(projectId, shotId)
        .then((rows) => { if (mounted.current && read.current.get(shotId) === mark) setRuns((current) => ({ ...current, [shotId]: rows })); })
        .catch(() => { if (read.current.get(shotId) === mark) read.current.delete(shotId); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markKey carries every input the reads depend on.
  }, [projectId, markKey]);

  return { activeWork, machineQueued, progress: runningId ? progress : null, runningSince, renders, staleSketchPanelIds: board.stale, staleStillShotIds: board.stills,
    handEditedPanelIds: board.edited, runs, now };
}
