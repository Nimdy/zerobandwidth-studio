import type { PlanningExecutionProgress, PlanningJobView } from "@/lib/api-client";

/**
 * WHAT THE DIRECTOR IS DOING, STEP BY STEP (owner, 2026-11-16: "we need to have more feedback so the User does just
 * see thinking... its okay to show if possible the aucal thoughts and processes firing off and anything else like
 * they see in current frontier lab chat prompts").
 *
 * A planning pass already publishes its live progress on `planning.execution` trace rows (`stage-kit.ts`): a phase,
 * the attempt, a repair flag, the checks' finding counts, the retake reason and, on the Film look, every pitch closed
 * so far. Read in order, those rows ARE the process; this turns them into steps in plain words with a start and an
 * end each: "Reading your story notes", "Thinking it through", "Writing look A", "Checking the draft (3 findings)",
 * "Retake 2 of 3: fixing ...", "Repairing the format", "Saving the draft", then "Done", "Failed" or "Stopped".
 *
 * Pure and client-importable. It reads only what the rows and the durable job already say, invents no phase, and
 * owns nothing: the job's own status settles the last step, never a trace row.
 */

export type ThinkingStepState = "done" | "current" | "failed" | "stopped";

export interface ThinkingStep {
  /** Unique within one timeline. */
  readonly id: string;
  readonly label: string;
  /** One more line in plain words (the look a writing step closed, a repair's reason), or null. */
  readonly detail: string | null;
  /** Epoch milliseconds. */
  readonly startedAt: number;
  /** When the next step began, or the job settled; null while this is the step in progress. */
  readonly endedAt: number | null;
  readonly state: ThinkingStepState;
}

export interface ThinkingTimeline {
  readonly steps: readonly ThinkingStep[];
  /** The execution's first steps are no longer among the rows read (the trace keeps the newest rows only). */
  readonly partial: boolean;
}

export interface PlanningTimelineRow {
  /** The trace row's own time. */
  readonly ts: string;
  readonly progress: PlanningExecutionProgress;
}

export type PlanningTimelineJob = Pick<PlanningJobView, "stage" | "status" | "createdAt" | "updatedAt" | "error">;

/** What the planner reads first, per stage, in the artist's words; a stage added later reads "what you gave it". */
const READING_WORDS: Readonly<Record<string, string>> = Object.freeze({
  "film-notes": "Reading your words",
  "song-notes": "Reading your words and the song",
  "film-look": "Reading your story notes",
  look: "Reading your notes",
  "film-design-style": "Reading the look you chose",
  "design-style": "Reading the look you chose",
  "film-design-presence": "Reading your cast",
  "design-presence": "Reading your cast",
  "film-design-place": "Reading your places",
  "design-place": "Reading your places",
  "film-design-props": "Reading your places and props",
  "film-design-angles": "Reading your places and their pictures",
  "design-props": "Reading your places and props",
  "film-scenes": "Reading your scenes",
  "film-blocking": "Reading your scenes and places",
  "film-shots": "Reading your scenes and their blocking",
  "section-plan": "Reading the song and your notes",
  shots: "Reading the section plan",
  "revise-panel": "Reading what the board checks found",
  "director-motion-draft": "Reading the shot",
});

const LOOK_LETTERS = ["A", "B", "C"] as const;

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/**
 * A refusal, a retake list or a failure in plain words: its first line, without the JSON path a finding names, the
 * code-like tokens and the parenthesised detail, cut to its first sentence; "and N more" when there were more lines.
 * Null when nothing readable is left. Never shows the planner's answer, only what the checks said about it.
 */
export function plainReason(text: string | null | undefined, max = 90): string | null {
  if (!text) return null;
  const lines = text.split("\n").map((line) => line.trim().replace(/^[-•*]\s*/, "")).filter(Boolean);
  if (lines.length === 0) return null;
  const say = (line: string): string | null => {
    if (/length limit|ran out of its|token budget|was cut off/i.test(line)) return "an answer that ran too long";
    if (/broke off|without \[DONE\]/i.test(line)) return "an answer that broke off";
    if (/holds no JSON object|JSON object does not parse|JSON object never closes/i.test(line)) return "an answer that could not be read";
    const words = line
      .replace(/^The last answer could not be used:\s*/i, "")
      /* A finding's line opens with the JSON path it is about: "pitches[1].palette: ...". */
      .replace(/^[A-Za-z_$][\w$]*(?:\[\d+\]|\.[A-Za-z_$][\w$]*)*:\s+/, "")
      .replace(/\s*\([^()]*\)/g, "")
      .replace(/\b[A-Za-z_$][\w$]*(?:\[\d+\])+(?:\.[A-Za-z_$][\w$]*(?:\[\d+\])*)*/g, "")
      .replace(/\b[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+\b/g, "")
      .replace(/\s+([,.;:!?])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
    const stop = words.search(/[.!?](\s|$)/);
    const sentence = (stop >= 0 ? words.slice(0, stop) : words).replace(/[.!?:;,]+$/, "").trim();
    if (!/[A-Za-z]/.test(sentence)) return null;
    return `“${sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence}”`;
  };
  const first = say(lines[0]);
  if (!first) return null;
  return lines.length > 1 ? `${first} and ${lines.length - 1} more` : first;
}

interface Classified {
  /** Rows with the same key in a row are one step. */
  readonly key: string;
  readonly label: string;
  readonly detail?: string | null;
  /** A later row of the same step may rename it (the checks' finding count arrives at the end of checking). */
  readonly relabel?: boolean;
}

function closedLooks(progress: PlanningExecutionProgress): number {
  const letters = new Set((progress.provisionalPitches ?? []).map((pitch) => pitch?.letter).filter((letter) => LOOK_LETTERS.includes(letter)));
  return letters.size;
}

function classify(progress: PlanningExecutionProgress, last: string | null, stage: string): Classified | null {
  const part = progress.pageCount !== null && progress.pageCount > 1 && progress.page !== null ? ` · part ${progress.page + 1} of ${progress.pageCount}` : "";
  const most = progress.maxAttempts ?? 3;
  const repair: Classified = { key: "repair", label: "Repairing the format" };
  /* The runner's row, before the pass has a room: what it gathers, and the planner starting when it is down. */
  if (progress.phase === "preparing" && progress.roomPassId === null && progress.calls === 0) return { key: "prepare", label: "Getting the planner ready" };
  switch (progress.phase) {
    /* The pass's own preparing row is its first call's reading. */
    case "preparing":
    case "reading":
      if (progress.repair && progress.calls > 0) return repair;
      if ((progress.attempt ?? 1) > 1) {
        /* A retake reads its prompt again: the same step as the retake that asked for it. */
        return last?.startsWith("retake") ? { key: last, label: "" } : { key: `retake:${progress.attempt}`, label: `Retake ${progress.attempt} of ${most}` };
      }
      return { key: `read${part}`, label: `${READING_WORDS[stage] ?? "Reading what you gave it"}${part}` };
    case "thinking":
      return progress.repair ? repair : { key: `think${part}`, label: `Thinking it through${part}` };
    case "writing": {
      if (progress.repair) return repair;
      if (Array.isArray(progress.provisionalPitches)) {
        const closed = closedLooks(progress);
        return closed >= LOOK_LETTERS.length ? { key: "write:finish", label: "Finishing the looks" } : { key: `write:look${LOOK_LETTERS[closed]}`, label: `Writing look ${LOOK_LETTERS[closed]}` };
      }
      return { key: `write${part}`, label: `Writing a draft${part}` };
    }
    case "validating": {
      const found = progress.findings ? progress.findings.block + progress.findings.gate + progress.findings.report : 0;
      return { key: "check", label: found ? `Checking the draft (${plural(found, "finding")})` : "Checking the draft", relabel: true };
    }
    case "retrying": {
      if (progress.repair) return { ...repair, detail: plainReason(progress.retryReason) };
      /* The retake's announcement and its first row (attempt already counted up) are one step. */
      if (last?.startsWith("retake")) return { key: last, label: "" };
      const take = (progress.attempt ?? 1) + 1;
      return { key: `retake:${take}`, label: `Retake ${take} of ${most}: fixing ${plainReason(progress.retryReason) ?? "what the checks found"}` };
    }
    case "settling":
      return { key: "save", label: "Saving the draft" };
    case "complete":
      return { key: "end", label: "Done" };
    case "failed":
      return { key: "end", label: "Failed", detail: plainReason(progress.validationError) };
    case "cancelled":
      return { key: "end", label: "Stopped" };
    default:
      return null;
  }
}

interface Building {
  id: string;
  key: string;
  label: string;
  detail: string | null;
  startedAt: number;
  endedAt: number | null;
  state: ThinkingStepState;
}

/**
 * The steps of ONE execution of a planning job, from its own trace rows (already matched to the job and its
 * recovery attempt by the reader). Rows in any order; malformed times are skipped. The durable job settles the end:
 * a finished job's last step is "Done", "Failed" or "Stopped" whatever the newest row says, and while it is queued or
 * running the last step is the one in progress.
 */
export function planningTimeline(rows: readonly PlanningTimelineRow[], job: PlanningTimelineJob): ThinkingTimeline {
  const ordered = rows.map((row) => ({ at: Date.parse(row.ts), progress: row.progress }))
    .filter((row) => Number.isFinite(row.at))
    .sort((a, b) => a.at - b.at);
  const steps: Building[] = [];
  const created = Date.parse(job.createdAt);
  const partial = ordered.length > 0 && ordered[0].progress.calls > 0;
  const open = (key: string, label: string, detail: string | null, at: number) => {
    const last = steps.at(-1);
    if (last) last.endedAt = Math.max(last.startedAt, at);
    steps.push({ id: `${steps.length}:${key}`, key, label, detail, startedAt: at, endedAt: null, state: "current" });
  };
  /* The queue: from the press to the runner picking it up, when that took a moment. */
  if (!partial && ordered.length > 0 && Number.isFinite(created) && ordered[0].at - created >= 1_000) open("queue", "Waiting for the planner", null, created);
  for (const { at, progress } of ordered) {
    const last = steps.at(-1);
    const next = classify(progress, last?.key ?? null, job.stage);
    if (!next) continue;
    if (last && last.key === next.key) {
      if (next.relabel) last.label = next.label;
      if (next.detail) last.detail = next.detail;
      continue;
    }
    /* A look that just closed is named on the step that wrote it. */
    if (last?.key.startsWith("write:look") && Array.isArray(progress.provisionalPitches)) {
      const letter = last.key.slice("write:look".length);
      const title = progress.provisionalPitches.find((pitch) => pitch?.letter === letter)?.title;
      if (typeof title === "string" && title.trim()) last.detail = `“${title.trim()}”`;
    }
    open(next.key, next.label, next.detail ?? null, at);
  }
  const settledAt = Date.parse(job.updatedAt);
  const end = job.status === "done" ? { label: "Done", state: "done" as const, detail: null }
    : job.status === "failed" ? { label: "Failed", state: "failed" as const, detail: plainReason(job.error) }
      : job.status === "cancelled" ? { label: "Stopped", state: "stopped" as const, detail: null } : null;
  if (end) {
    if (steps.length === 0) return { steps: [], partial };
    const last = steps.at(-1)!;
    const at = Number.isFinite(settledAt) ? Math.max(settledAt, last.startedAt) : last.startedAt;
    if (last.key === "end") {
      last.label = end.label;
      last.detail = end.detail ?? last.detail;
    } else open("end", end.label, end.detail, at);
    const final = steps.at(-1)!;
    final.endedAt = final.startedAt;
    for (const step of steps) step.state = "done";
    final.state = end.state;
  } else {
    if (steps.length === 0 && Number.isFinite(created)) open("queue", job.status === "queued" ? "Waiting for the planner" : "Getting the planner ready", null, created);
    for (const step of steps) step.state = "done";
    const last = steps.at(-1);
    if (last) { last.state = "current"; last.endedAt = null; }
  }
  return { steps: steps.map(({ key: _key, ...step }) => step), partial };
}

/** One observed state of a request that reports only where it is now (a Director reply): what it was doing, and since when. */
export interface ThinkingObservation {
  readonly key: string;
  readonly label: string;
  readonly at: number;
}

/**
 * Steps from observations recorded as the state changed (the chat's execution reports only its current phase, so its
 * reader keeps what it saw). The same key in a row is one step. `settled` closes the last step at that time with its
 * state; without it the last step is in progress.
 */
export function observedTimeline(observations: readonly ThinkingObservation[], settled: { readonly at: number; readonly state: "done" | "failed" } | null): readonly ThinkingStep[] {
  const steps: Building[] = [];
  for (const observation of observations) {
    const last = steps.at(-1);
    if (last?.key === observation.key) { last.label = observation.label; continue; }
    if (last) last.endedAt = Math.max(last.startedAt, observation.at);
    steps.push({ id: `${steps.length}:${observation.key}`, key: observation.key, label: observation.label, detail: null, startedAt: observation.at, endedAt: null, state: "done" });
  }
  const last = steps.at(-1);
  if (last) {
    if (settled) { last.endedAt = Math.max(last.startedAt, settled.at); last.state = settled.state; } else last.state = "current";
  }
  return steps.map(({ key: _key, ...step }) => step);
}

/** A step's time so far ("0:42", "12:05"): to its end, or to `now` while it is in progress. */
export function stepClock(step: Pick<ThinkingStep, "startedAt" | "endedAt">, now: number): string {
  const seconds = Math.max(0, Math.floor(((step.endedAt ?? now) - step.startedAt) / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
