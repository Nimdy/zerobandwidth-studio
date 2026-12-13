"use client";

import { useEffect, useState } from "react";
import { labRunPosterUrl } from "@/lib/lab/lab-view";

/**
 * A TAKE'S POSTER, AS THE PAGE HOLDS IT.
 *
 * `GET /api/lab/runs/[id]/poster` is fetched (the browser's HTTP cache serves a
 * repeat: the poster is immutable under its digest) and held as a blob URL, so
 * the tile knows what the answer WAS: a 410 is "file gone · receipt kept", a
 * 409 or 502 is said in the route's own words, and nothing is guessed from a
 * broken image. The blob URLs are shared by every tile, card and picker in an
 * LRU of 200 (a URL is revoked when it falls out), so a tile scrolled away and
 * back does not ask again; a request whose last asker unmounts is aborted.
 *
 * Hydration-safe: the first render (the server's, and the one that hydrates it)
 * is always `loading` with no src; the poster arrives after mount.
 */

export type LabPosterState = "idle" | "loading" | "ready" | "gone" | "error";

export interface LabPosterView {
  readonly src: string | null;
  readonly state: LabPosterState;
  /** 9 for a clip's sprite, 1 for a still. */
  readonly cells: number;
  /** The route's words, for gone and error. */
  readonly error: string | null;
}

interface Entry {
  readonly src: string | null;
  readonly state: LabPosterState;
  readonly cells: number;
  readonly error: string | null;
}

const LIMIT = 200;
const entries = new Map<string, Entry>();
const pending = new Map<string, { promise: Promise<Entry>; controller: AbortController; askers: number }>();

function remember(key: string, entry: Entry): void {
  entries.delete(key);
  entries.set(key, entry);
  while (entries.size > LIMIT) {
    const [oldest, value] = entries.entries().next().value as [string, Entry];
    entries.delete(oldest);
    if (value.src) {
      try {
        URL.revokeObjectURL(value.src);
      } catch {
        /* nothing held it */
      }
    }
  }
}

/** 320 and 640 for any take; 1280 for a still only (the inspector's). */
export type LabPosterAskWidth = 320 | 640 | 1280;

export function labPosterUrl(runId: string, width: LabPosterAskWidth): string {
  return labRunPosterUrl(runId, width);
}

async function load(runId: string, width: LabPosterAskWidth, signal: AbortSignal): Promise<Entry> {
  const response = await fetch(labPosterUrl(runId, width), { signal });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    const words = typeof body?.error === "string" ? body.error : `The poster answered ${response.status}.`;
    return { src: null, state: response.status === 410 ? "gone" : "error", cells: 1, error: words };
  }
  const cells = Number(response.headers.get("x-lab-poster-cells")) || 1;
  const blob = await response.blob();
  return { src: URL.createObjectURL(blob), state: "ready", cells, error: null };
}

/** The poster of a finished take (enabled), or `idle` for one that has none to ask for. */
export function useLabPoster(runId: string | null, width: LabPosterAskWidth, enabled: boolean): LabPosterView {
  const key = runId ? `${runId}:${width}` : "";
  const [view, setView] = useState<Entry>({ src: null, state: enabled ? "loading" : "idle", cells: 1, error: null });
  useEffect(() => {
    const known = runId ? entries.get(key) : undefined;
    if (known) {
      /* Held already: shown, even while its asker is told to wait. */
      remember(key, known);
      setView(known);
      return;
    }
    if (!runId || !enabled) {
      setView({ src: null, state: "idle", cells: 1, error: null });
      return;
    }
    setView({ src: null, state: "loading", cells: 1, error: null });
    let job = pending.get(key);
    if (!job) {
      const controller = new AbortController();
      const promise = load(runId, width, controller.signal)
        .then((entry) => {
          /* A transient error is not remembered: the next mount asks again. */
          if (entry.state !== "error") remember(key, entry);
          return entry;
        })
        .finally(() => pending.delete(key));
      job = { promise, controller, askers: 0 };
      pending.set(key, job);
    }
    job.askers += 1;
    const mine = job;
    let live = true;
    mine.promise.then((entry) => { if (live) setView(entry); }).catch((error: unknown) => {
      if (live && !(error instanceof DOMException && error.name === "AbortError")) setView({ src: null, state: "error", cells: 1, error: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      live = false;
      mine.askers -= 1;
      /* The last asker has gone: stop the request (a queued poster is then dropped before it decodes). */
      if (mine.askers <= 0 && pending.get(key) === mine) {
        mine.controller.abort();
        pending.delete(key);
      }
    };
  }, [key, enabled]);
  return view;
}
