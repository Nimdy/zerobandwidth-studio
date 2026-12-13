"use client";

import { useRef } from "react";
import { usePlanningExecution } from "@/components/director/use-planning-execution";
import type { PlanningExecutionTraceReceipt, PlanningJobView, PlanningStageRow } from "@/lib/api-client";

export type LookLetter = "A" | "B" | "C";
export const LOOK_LETTERS: readonly LookLetter[] = Object.freeze(["A", "B", "C"]);

/** One look as the planner has written it so far: its JSON has closed, nothing has checked it yet. */
export interface ProvisionalPitch {
  readonly letter: LookLetter;
  readonly title: string;
  readonly logline: string;
  readonly medium: string;
  readonly palette: readonly { readonly name: string; readonly hex: string; readonly role: string }[];
  readonly places: readonly { readonly name: string; readonly locationId: string | null }[];
  readonly keyFrameTitles: readonly string[];
}

/** The film-look pass that is queued or running now, newest first; null when none is. */
export function lookPassJob(stages: readonly PlanningStageRow[] | null): PlanningJobView | null {
  const row = stages?.find((entry) => entry.stage === "film-look" && entry.applicable !== false);
  const jobs = (row?.keys ?? []).filter((key) => !key.orphaned).flatMap((key) => key.jobs ?? [])
    .filter((job) => job.status === "running" || job.status === "queued");
  return [...jobs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
}

const text = (value: unknown, max = 600) => (typeof value === "string" && value.trim() && value.length <= max ? value : null);

function pitch(value: unknown): ProvisionalPitch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const letter = LOOK_LETTERS.find((entry) => entry === row.letter);
  const title = text(row.title, 200);
  if (!letter || !title) return null;
  const medium = row.medium && typeof row.medium === "object" ? text((row.medium as Record<string, unknown>).phrase) : text(row.medium);
  const list = <T,>(raw: unknown, each: (entry: Record<string, unknown>) => T | null): T[] =>
    Array.isArray(raw) ? raw.flatMap((entry) => (entry && typeof entry === "object" && !Array.isArray(entry) ? [each(entry as Record<string, unknown>)] : [])).filter((entry): entry is T => entry !== null).slice(0, 16) : [];
  return {
    letter, title, logline: text(row.logline, 1200) ?? "", medium: medium ?? "",
    palette: list(row.palette, (entry) => {
      const name = text(entry.name, 80), hex = typeof entry.hex === "string" && /^#[0-9a-f]{3,8}$/i.test(entry.hex) ? entry.hex : null;
      return name && hex ? { name, hex, role: text(entry.role, 200) ?? "" } : null;
    }),
    places: list(row.places, (entry) => {
      const name = text(entry.name, 120);
      return name ? { name, locationId: text(entry.locationId, 200) } : null;
    }),
    keyFrameTitles: Array.isArray(row.keyFrameTitles) ? row.keyFrameTitles.flatMap((entry) => (text(entry, 200) ? [entry as string] : [])).slice(0, 12) : [],
  };
}

/**
 * WHAT THE LOOK PASS HAS WRITTEN SO FAR, from this job's own newest trace row (the same rows the Director's live
 * panel reads, matched to this job's stage, key and recovery attempt so an older run cannot show through). `pitches`
 * is null when the planner does not report written looks at all, so the screen shows its placeholders alone; an
 * empty list means it reports them and none has closed yet. Nothing here is checked: it is shown as being written.
 */
export function readProvisionalLook(receipts: readonly PlanningExecutionTraceReceipt[], job: PlanningJobView): { readonly attempt: number | null; readonly pitches: readonly ProvisionalPitch[] | null } {
  const meta = receipts.map((receipt) => receipt.meta).find((value) => value && value.version === 1 && value.provisional === true
    && value.stage === job.stage && value.key === job.key
    && (value.jobAttempt === job.attempts || (value.jobAttempt === undefined && job.attempts <= 1)));
  if (!meta) return { attempt: null, pitches: null };
  const attempt = typeof meta.attempt === "number" && Number.isSafeInteger(meta.attempt) && meta.attempt > 0 ? meta.attempt : null;
  if (!Array.isArray(meta.provisionalPitches)) return { attempt, pitches: null };
  const seen = new Set<LookLetter>();
  const pitches = meta.provisionalPitches.map(pitch).filter((entry): entry is ProvisionalPitch => {
    if (!entry || seen.has(entry.letter)) return false;
    seen.add(entry.letter);
    return true;
  });
  return { attempt, pitches };
}

/** Where the pass is, and why it is writing again, in the artist's words. */
export interface LookProgress { readonly stage: "starting" | "writing" | "checking"; readonly again: string | null }
export function readLookProgress(receipts: readonly PlanningExecutionTraceReceipt[], job: PlanningJobView): LookProgress {
  const meta = receipts.map((receipt) => receipt.meta).find((value) => value && value.version === 1 && value.stage === job.stage && value.key === job.key) as { phase?: unknown; repair?: unknown; attempt?: unknown; retryReason?: unknown } | undefined;
  const phase = typeof meta?.phase === "string" ? meta.phase : "", reason = typeof meta?.retryReason === "string" ? meta.retryReason : "";
  const again = phase === "retrying" || meta?.repair === true || typeof meta?.attempt === "number" && meta.attempt > 1;
  return { stage: ["validating", "retrying", "settling"].includes(phase) ? "checking" : phase === "writing" ? "writing" : "starting",
    again: !again ? null : /read as one look/.test(reason) ? "The three looked too much alike."
      : /own characters/.test(reason) ? "One of them left out your character." : "The checks found something to correct." };
}

/**
 * The look pass in flight and what it has written so far. Read-only: the planning table owns the job. `earlier` is the set the
 * pass finished before it started writing again (owner, 2026-12-04: "they all went away... nothing informing the user"): it
 * stays on the screen until the new one replaces it.
 */
export function useLookLive(projectId: string, stages: readonly PlanningStageRow[] | null) {
  const job = lookPassJob(stages);
  const live = usePlanningExecution(projectId, job);
  const receipts = live.receipts ?? [], reading = job ? readProvisionalLook(receipts, job) : { attempt: null, pitches: null };
  const kept = useRef<{ jobId: string; pitches: readonly ProvisionalPitch[] } | null>(null);
  if (job) {
    /* This page's own memory, else the fullest set the job's recent rows still hold (a reload mid-rewrite). */
    const fullest = [reading.pitches ?? [], ...receipts.map((receipt) => readProvisionalLook([receipt], job).pitches ?? [])].reduce((best, next) => (next.length > best.length ? next : best), [] as readonly ProvisionalPitch[]);
    const before = kept.current?.jobId === job.id ? kept.current.pitches : [];
    if (fullest.length > before.length || fullest.length === LOOK_LETTERS.length && reading.pitches?.length === LOOK_LETTERS.length) kept.current = { jobId: job.id, pitches: fullest.length > before.length ? fullest : reading.pitches! };
  }
  return { job, since: job?.createdAt ?? null, attempt: reading.attempt, pitches: reading.pitches, earlier: job && kept.current?.jobId === job.id ? kept.current.pitches : [],
    progress: job ? readLookProgress(receipts, job) : null, connection: live.connection };
}
