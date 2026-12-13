"use client";

import { useCallback, useRef, useState } from "react";
import { directorConversationRequestId as cutRequestId } from "@/components/director/use-director-conversation";
import type { EditSequencePostInput, EditSequenceReading } from "@/lib/projects/edit-sequence-state";
import type { Project } from "@/lib/projects/types";

type WithoutPrecondition<T> = T extends unknown ? Omit<T, "expected" | "requestId"> : never;
/** A request to the cut, without the compare-and-swap identity and request id this hook adds. */
export type CutPostBody = WithoutPrecondition<EditSequencePostInput>;
export type CutPostAnswer = { readonly ok: true; readonly reading: EditSequenceReading } | { readonly ok: false; readonly error: string };

/**
 * ONE CHANGE TO THE CUT FROM OUTSIDE ITS EDITOR (P9): Editor mode's Compare ("Use in the cut"), its new-take popover and
 * its Start the cut. The cut's own route stays the one owner: this reads the cut as it is saved now (its compare-and-swap
 * identity and its source bin), builds the exact request from that reading, and sends it once; a cut changed elsewhere in
 * between is refused by the route (409) and said in its words, never merged. The answered project replaces the page's.
 */
export function useCutPost(projectId: string, onProjectUpdated: (project: Project) => void) {
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);
  const send = useCallback(async (build: (reading: EditSequenceReading) => CutPostBody | { readonly refusal: string }): Promise<CutPostAnswer> => {
    if (flight.current) return { ok: false, error: "Another change to the cut is being saved." };
    flight.current = true; setBusy(true);
    const endpoint = `/api/projects/${encodeURIComponent(projectId)}/edit-sequence`;
    try {
      const read = await fetch(endpoint, { cache: "no-store" });
      const reading = await read.json() as EditSequenceReading & { error?: string };
      if (!read.ok) return { ok: false, error: reading.error ?? "The cut could not be read." };
      const body = build(reading);
      if ("refusal" in body) return { ok: false, error: body.refusal };
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, expected: reading.expected, requestId: cutRequestId() }) });
      const result = await response.json() as EditSequenceReading & { error?: string };
      if (!response.ok) return { ok: false, error: result.error ?? "The cut refused the change." };
      if (result.project) onProjectUpdated(result.project);
      return { ok: true, reading: result };
    } catch (failure) {
      return { ok: false, error: failure instanceof Error ? failure.message : "The cut could not be reached." };
    } finally { flight.current = false; setBusy(false); }
  }, [projectId, onProjectUpdated]);
  return { busy, send };
}
