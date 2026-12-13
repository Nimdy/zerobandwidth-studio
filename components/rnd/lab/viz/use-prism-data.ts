"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchLabPrismDepiction, fetchLabPrismMap } from "@/lib/lab/viz/client";
import { parseColor } from "@/lib/lab/viz/gl";
import { createPrismLoader, type PrismDepictionAnswer, type PrismLoader, type PrismMapAnswer, type PrismRequest } from "@/lib/lab/viz/prism-loader";
import {
  paintPrismDepiction,
  paintPrismMap,
  paintPrismOverlay,
  prismMapScale,
  prismRamp,
  prismSteps,
  type PrismIndex,
  type PrismRamp,
  type PrismSelection,
  type Rgb,
} from "@/lib/lab/viz/prism-view";

/**
 * THE PRISM'S TENSORS FOR ONE SELECTION, AS PLANES THE STAGE DRAWS.
 *
 * For the chosen stage, step and arm it reads (GET, through one loader that
 * asks the route one thing at a time) the arm's token map and the two
 * depictions, real and arm, and paints the chosen latent frame of each. Then
 * it reads every other step of the same arm behind them, nearest first, so
 * a hard cut is drawn from memory. Until a step's own tensors are here the
 * stage shows nothing for it: never the previous step's picture under the
 * new step's name.
 *
 * A step already in memory is read DURING THE RENDER that shows it
 * (prismAnswersInMemory), so a cut to it paints its planes in the same commit.
 * Read only in an effect, the first render after every cut carried no planes
 * and the stage painted "reading…" into all four quadrants for a frame the
 * browser sometimes showed and a recording kept (review of b761dcea: 14 cuts,
 * 56 status draws, 4 of them painted, with every step already read).
 */

export interface PrismPlane {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface PrismPlanes {
  readonly real: PrismPlane | null;
  readonly arm: PrismPlane | null;
  readonly map: PrismPlane | null;
  readonly overlay: PrismPlane | null;
}

export interface PrismData {
  readonly planes: PrismPlanes | null;
  /** The arm's map scale across the whole take (the top of the ramp). */
  readonly scale: number;
  readonly ramp: PrismRamp;
  readonly error: string | null;
}

interface Answers {
  readonly key: string;
  readonly map: PrismMapAnswer;
  readonly real: PrismDepictionAnswer;
  readonly arm: PrismDepictionAnswer;
}

const toBytes = (rgb: readonly [number, number, number]): Rgb => [Math.round(rgb[0] * 255), Math.round(rgb[1] * 255), Math.round(rgb[2] * 255)];

function readRamp(): PrismRamp {
  let style: CSSStyleDeclaration | null = null;
  try { style = getComputedStyle(document.documentElement); } catch { style = null; }
  const token = (name: string) => style?.getPropertyValue(name) ?? null;
  return prismRamp(
    toBytes(parseColor(token("--color-bg"), [0.02, 0.03, 0.13])),
    toBytes(parseColor(token("--color-accent"), [0.13, 0.8, 1])),
    toBytes(parseColor(token("--color-fg"), [0.96, 0.97, 1])),
  );
}

const selectionKey = (selection: Pick<PrismSelection, "stage" | "step" | "arm">) => `${selection.stage}:${selection.step}:${selection.arm}`;

function requestsFor(selection: Pick<PrismSelection, "stage" | "step" | "arm">): { map: PrismRequest; real: PrismRequest; arm: PrismRequest } {
  return {
    map: { kind: "map", stage: selection.stage, step: selection.step, arm: selection.arm },
    real: { kind: "depiction", stage: selection.stage, step: selection.step, of: "real" },
    arm: { kind: "depiction", stage: selection.stage, step: selection.step, of: selection.arm },
  };
}

/** The take's one loader: made once per take by the tab, so a view switched away and back keeps what it read. */
export function createLabPrismLoader(runId: string): PrismLoader {
  return createPrismLoader({
    map: (stage, step, arm, signal) => fetchLabPrismMap(runId, stage, step, arm, signal),
    depiction: (stage, step, of, signal) => fetchLabPrismDepiction(runId, stage, step, of, signal),
  });
}

/** A selection's map and both depictions when all three are already in the loader's memory (it asks nothing); otherwise null. */
export function prismAnswersInMemory(loader: PrismLoader, selection: Pick<PrismSelection, "stage" | "step" | "arm">): Answers | null {
  const wanted = requestsFor(selection);
  const map = loader.peek<PrismMapAnswer>(wanted.map);
  const real = loader.peek<PrismDepictionAnswer>(wanted.real);
  const arm = loader.peek<PrismDepictionAnswer>(wanted.arm);
  return map && real && arm ? { key: selectionKey(selection), map, real, arm } : null;
}

/** Whether a selection's map and both depictions are already in the loader's memory (it asks nothing). */
export function prismSelectionReady(loader: PrismLoader, selection: Pick<PrismSelection, "stage" | "step" | "arm">): boolean {
  return prismAnswersInMemory(loader, selection) !== null;
}

export function usePrismData(index: PrismIndex, selection: PrismSelection, loader: PrismLoader): PrismData {
  /* Answers that arrived for a step that was not in memory when it was chosen; a step in memory needs none. */
  const [arrived, setArrived] = useState<Answers | null>(null);
  const [failed, setFailed] = useState<{ readonly key: string; readonly message: string } | null>(null);
  const [ramp, setRamp] = useState<PrismRamp>(() => prismRamp([5, 8, 33], [34, 204, 255], [245, 247, 255]));
  const key = selectionKey(selection);
  const current = useRef(key);
  current.current = key;

  /* The ramp is a function: handed to setState as one, React would call it as an updater. */
  useEffect(() => { const next = readRamp(); setRamp(() => next); }, []);

  /* In this render: the step's answers from memory, or the ones that arrived for it. Never another step's. */
  const answers = prismAnswersInMemory(loader, selection) ?? (arrived?.key === key ? arrived : null);
  const error = !answers && failed?.key === key ? failed.message : null;

  /* Only what memory does not hold is asked for, at the front of the loader's queue. */
  useEffect(() => {
    if (prismAnswersInMemory(loader, selection)) return;
    /* Asking again after a refusal: the old refusal is not this answer's. */
    setFailed((previous) => (previous?.key === key ? null : previous));
    const wanted = requestsFor(selection);
    Promise.all([
      loader.now<PrismMapAnswer>(wanted.map),
      loader.now<PrismDepictionAnswer>(wanted.real),
      loader.now<PrismDepictionAnswer>(wanted.arm),
    ]).then(
      ([map, real, arm]) => { if (current.current === key) setArrived({ key, map, real, arm }); },
      (cause) => { if (current.current === key) setFailed({ key, message: cause instanceof Error ? cause.message : String(cause) }); },
    );
  }, [loader, key]);

  /* Behind: the chosen arm's other steps, nearest first. A new arm drops the old arm's queue. */
  useEffect(() => {
    loader.dropLater();
    const steps = prismSteps(index);
    const here = Math.max(0, steps.findIndex((entry) => entry.stage === selection.stage && entry.step === selection.step));
    const order = steps.map((entry, position) => ({ entry, distance: Math.abs(position - here) + (position < here ? 0.5 : 0) }))
      .sort((a, b) => a.distance - b.distance)
      .map(({ entry }) => entry)
      .filter((entry) => !(entry.stage === selection.stage && entry.step === selection.step));
    const behind: PrismRequest[] = [];
    for (const entry of order) {
      const wanted = requestsFor({ stage: entry.stage, step: entry.step, arm: selection.arm });
      behind.push(wanted.map, wanted.arm, wanted.real);
    }
    loader.later(behind);
  }, [loader, index, selection.arm]);

  const scale = useMemo(() => prismMapScale(index, selection.arm), [index, selection.arm]);

  /* Keyed by the answers' own objects (the loader keeps one per question), so a render that changes nothing paints nothing. */
  const map = answers?.map ?? null;
  const real = answers?.real ?? null;
  const arm = answers?.arm ?? null;
  const painted = useMemo<{ planes: PrismPlanes | null; error: string | null }>(() => {
    if (!map || !real || !arm) return { planes: null, error: null };
    const frame = Math.min(selection.latentFrame, map.shape.frames - 1);
    const plane = (data: Uint8ClampedArray, shape: { width: number; height: number }): PrismPlane => ({ data, width: shape.width, height: shape.height });
    try {
      return {
        planes: {
          real: plane(paintPrismDepiction(real.rgb, real.shape, frame), real.shape),
          arm: plane(paintPrismDepiction(arm.rgb, arm.shape, frame), arm.shape),
          map: plane(paintPrismMap(map.values, map.shape, frame, scale, ramp), map.shape),
          overlay: plane(paintPrismOverlay(real.rgb, map.values, map.shape, frame, scale, ramp), map.shape),
        },
        error: null,
      };
    } catch (cause) {
      /* A depiction and a map of different grids, or a frame the answer does not hold: said, never drawn as a picture. */
      return { planes: null, error: cause instanceof Error ? cause.message : String(cause) };
    }
  }, [map, real, arm, selection.latentFrame, scale, ramp]);

  return { planes: painted.planes, scale, ramp, error: error ?? painted.error };
}
