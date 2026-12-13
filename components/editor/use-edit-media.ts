"use client";

import { useEffect, useState } from "react";
import { decodeEditPeaks, editMediaUrl, type EditPeaks } from "@/lib/projects/edit-media";
import type { EditSource } from "@/lib/projects/edit-sequence";

/**
 * THE WAVEFORMS' PEAKS, READ FROM THE SERVER (P6, spec §4.5): computed there from the exact bytes the cut froze, once per
 * SHA-256, and cached here for the visit. The browser no longer downloads and decodes whole takes to draw a line.
 *
 * A take no cut has frozen yet is asked by its digest AND its shot (`{ sha256, shotId }`, the Film editor's A1 · Clip
 * sound): the server then answers only for the digest that shot's clip Run recorded. The peaks are the bytes', so one
 * cache serves both; a refusal is the request's, so it is kept per digest and shot.
 */
export interface EditSourcePeaks { readonly bins: Uint8Array; readonly perSecond: number }
/** A take's sound asked before any cut froze it: the digest its clip Run recorded, and its shot. */
export interface EditTakePeaksWanted { readonly sha256: string; readonly shotId: string }
/** The server's refusal in its own words: 404 is "no sound to draw" for a recorded take. */
export interface EditPeaksRefusal { readonly status: number; readonly error: string }
export interface EditPeaksReading {
  readonly peaks: Record<string, EditSourcePeaks>;
  /** By digest: what the server answered instead of peaks. */
  readonly refused: Record<string, EditPeaksRefusal>;
}
const cache = new Map<string, EditSourcePeaks>();
const failed = new Map<string, EditPeaksRefusal>();

type Wanted = { readonly sha256: string; readonly shotId: string | null };
const isTake = (row: EditSource | EditTakePeaksWanted): row is EditTakePeaksWanted => !("kind" in row);
const failedKey = (row: Wanted) => `${row.sha256}:${row.shotId ?? ""}`;

/** The peaks and refusals of every source with sound and every take named, read one at a time. */
export function useEditPeaksReading(projectId: string | undefined, sources: readonly (EditSource | EditTakePeaksWanted)[]): EditPeaksReading {
  const [reading, setReading] = useState<EditPeaksReading>({ peaks: {}, refused: {} });
  const wanted: Wanted[] = sources.flatMap((row): Wanted[] => isTake(row) ? [{ sha256: row.sha256, shotId: row.shotId }]
    : row.kind === "audio" || row.hasAudio ? [{ sha256: row.sha256, shotId: null }] : []);
  const key = [...new Set(wanted.map(row => `${row.sha256}${row.shotId ? `@${row.shotId}` : ""}`))].join(":");
  useEffect(() => {
    if (!projectId || !key || typeof fetch !== "function") return;
    const abort = new AbortController();
    let alive = true;
    void (async () => {
      for (const part of key.split(":")) {
        if (!alive) break;
        const at = part.indexOf("@"), row: Wanted = at < 0 ? { sha256: part, shotId: null } : { sha256: part.slice(0, at), shotId: part.slice(at + 1) };
        let value = cache.get(row.sha256), refusal = failed.get(failedKey(row));
        if (!value && !refusal) {
          try {
            const response = await fetch(editMediaUrl(projectId, row.sha256, "peaks", row.shotId), { method: "GET", signal: abort.signal });
            if (!response.ok) {
              const body = await response.json().catch(() => null) as { error?: unknown } | null;
              refusal = { status: response.status, error: typeof body?.error === "string" ? body.error : `The server answered ${response.status}.` };
              failed.set(failedKey(row), refusal);
            } else {
              const body = await response.json() as EditPeaks;
              value = { bins: decodeEditPeaks(body), perSecond: body.perSecond };
              cache.set(row.sha256, value);
            }
          } catch { /* A waveform that cannot be read leaves the clip editable. */ continue; }
        }
        if (!alive) break;
        if (value) setReading(current => current.peaks[row.sha256] === value ? current : { ...current, peaks: { ...current.peaks, [row.sha256]: value! } });
        else if (refusal) setReading(current => current.refused[row.sha256] === refusal ? current : { ...current, refused: { ...current.refused, [row.sha256]: refusal! } });
      }
    })();
    return () => { alive = false; abort.abort(); };
  }, [projectId, key]);
  return reading;
}

/** The peaks alone, by digest: what the Edit lens's waveforms draw. */
export function useEditPeaks(projectId: string | undefined, sources: readonly (EditSource | EditTakePeaksWanted)[]): Record<string, EditSourcePeaks> {
  return useEditPeaksReading(projectId, sources).peaks;
}
