"use client";

import { useEffect, useRef, useState } from "react";
import { JSON_HEADERS } from "@/components/rnd/lab/train/use-train-data";

/**
 * THE CAPTION WRITER, ONE PICTURE AT A TIME (owner 2026-11-12: "AI suggest auto populate or the user
 * can do it manually"). The sheet hands it the pictures whose box is still empty and untouched; it
 * asks `POST /api/training/sets/[setId]/caption-suggestion` for the first one whose request is ready,
 * hands the answer back by key, and moves on, so the CPU vision model is asked one picture at a time.
 *
 * The sheet decides what a returned caption may replace: a box the artist has typed in is never
 * written over. A writer that is not running (503) stops the round and says so once; any other
 * refusal is that picture's own, and the round carries on with the next.
 */

export interface CaptionWriterTarget {
  readonly key: string;
  /** The route's body; null while the picture is not known yet (its frame count still being read). */
  readonly body: Readonly<Record<string, unknown>> | null;
}

export type CaptionWriterResult = { readonly caption: string } | { readonly error: string };

export function useCaptionWriter(setId: string, targets: readonly CaptionWriterTarget[], apply: (key: string, result: CaptionWriterResult) => void, initiallyOn = true) {
  const [on, setOn] = useState(initiallyOn);
  const [busy, setBusy] = useState<string | null>(null);
  const [down, setDown] = useState<string | null>(null);
  const live = useRef(true);
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const next = on && !busy && !down ? targets.find((target) => target.body !== null) ?? null : null;
  useEffect(() => {
    if (!next) return;
    setBusy(next.key);
    void (async () => {
      let result: CaptionWriterResult;
      let stop: string | null = null;
      try {
        const response = await fetch(`/api/training/sets/${setId}/caption-suggestion`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(next.body) });
        const payload = await response.json().catch(() => ({})) as { suggestion?: { caption?: string }; error?: string };
        if (response.ok && typeof payload.suggestion?.caption === "string") result = { caption: payload.suggestion.caption };
        else {
          result = { error: payload.error ?? `The caption writer answered ${response.status}.` };
          if (response.status === 503) stop = result.error;
        }
      } catch (cause) {
        result = { error: cause instanceof Error ? cause.message : String(cause) };
      }
      if (!live.current) return;
      if (stop) setDown(stop);
      else applyRef.current(next.key, result);
      setBusy(null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one request per target chosen; the key names it
  }, [next?.key, setId]);
  return {
    on,
    busy,
    down,
    start: () => { setDown(null); setOn(true); },
    stop: () => setOn(false),
  };
}
