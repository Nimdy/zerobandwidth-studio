"use client";

import { useSyncExternalStore } from "react";
import { filmStepWords, type FilmNextStepView } from "@/lib/director/film-next-step";

/*
 * THE FILM CARD'S STEP, PUBLISHED FOR THE GLASS BOX (wave 2, FR6, 2026-11-23). The Operations Glass Box's NEXT MOVE read
 * the music-video pipeline ("Build the board: scenes, shots, prompts, beat-sync.") while the page said "Step 2 of 7 ·
 * Look". Its overview must stay a byte-for-byte read-only database read (tests/director-read-only.test.mjs), so it cannot
 * compute the card's step itself; the Director panel's header already reads it (`filmCardStep`) on every tab, and
 * publishes it here for the badge to show. Per browser tab; nothing is stored or sent.
 */
export interface PublishedFilmStep {
  readonly projectId: string;
  /** "Step 2 of 7 · Look", the card's own words (`filmStepWords`). */
  readonly words: string;
  readonly number: number;
  readonly of: number;
  readonly title: string;
  /** The card's press on its own tab, when it has one. */
  readonly press: string | null;
}

const steps = new Map<string, PublishedFilmStep>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, PublishedFilmStep> = new Map();

function changed() {
  snapshot = new Map(steps);
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Publish (or, with null, withdraw) the card's step for one project. */
export function publishFilmCardStep(projectId: string, step: FilmNextStepView | null): void {
  const before = steps.get(projectId);
  if (!step) {
    if (!before) return;
    steps.delete(projectId);
    return changed();
  }
  const next: PublishedFilmStep = { projectId, words: filmStepWords(step), number: step.step.number, of: step.step.of, title: step.title, press: step.primary?.label ?? null };
  if (before && before.words === next.words && before.title === next.title && before.press === next.press) return;
  steps.set(projectId, next);
  changed();
}

/** The step the project's Director panel last published, or null when none is (another page, or not a Film). */
export function useFilmCardStep(projectId: string | null | undefined): PublishedFilmStep | null {
  const all = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  return projectId ? all.get(projectId) ?? null : null;
}
