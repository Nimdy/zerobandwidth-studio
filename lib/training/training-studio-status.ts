/**
 * THE TRAIN TAB'S STATUS LINE (Training Studio §5.4, M2; issue #181).
 * Client-safe and pure.
 *
 * One line, always the same height, saying what the run is doing now, and
 * the ONLY buttons on the page that act on the GPU (Start lives in the Train
 * sheet, behind its confirm). Every button says what pressing it costs, from
 * the live read's own numbers: Stop after N names the checkpoint and the
 * estimate to it and its previews; Stop now names the steps it throws away
 * (ai-toolkit saves nothing on interrupt). A refusal is shown in the words
 * the Cockpit recorded, and nothing re-admits it on its own: after a guardian
 * refusal the artist decides (AGENTS.md). A refused START offers no button
 * (Start again is the ordinary Start, in the Train sheet). A refused RESUME
 * names the ordinary action, Resume, and offers it as the artist's own
 * labelled press behind its confirm: the run's kept checkpoints are still
 * there, and a new Start would begin again from step 0 in a new folder.
 */

import type { TrainingEstimate } from "@/lib/training/training-eta";
import type { TrainingNow } from "@/lib/training/training-narration";

export type TrainStatusButton = "cancel" | "stop-checkpoint" | "stop-now" | "resume";

export interface TrainStatusInput {
  readonly now: TrainingNow;
  readonly maxSteps: number;
  readonly eta: TrainingEstimate | null;
  readonly stops: {
    readonly atCheckpoint: { readonly step: number; readonly estimate: TrainingEstimate } | null;
    readonly now: { readonly lastCheckpoint: number | null; readonly fromStep: number; readonly toStep: number; readonly steps: number; readonly seconds: number } | null;
  };
  /** Work ahead of a queued run: how many, and the seconds their Lab medians add up to (null when none is known). */
  readonly ahead: { readonly count: number; readonly seconds: number | null };
  /** The newest checkpoint the run kept (a Resume trains on from it), or null. */
  readonly lastCheckpoint: number | null;
  /** The furthest step any launch reached. */
  readonly reached: number | null;
  /** A settled run's wall time from its first launch to its end, in seconds, or null. */
  readonly wallS: number | null;
  readonly checkpoints: number;
  readonly nowMs: number;
  /** A resume's estimate (reload plus the steps left), or null. */
  readonly resumeEstimate: TrainingEstimate | null;
  /** The refused attempt was a Resume (its run keeps what it trained), so the ordinary action is Resume, not Start. */
  readonly refusedResume?: boolean;
}

export interface TrainStatus {
  readonly tone: "accent" | "warm" | "danger" | "good" | "muted";
  /** The capitalised state word(s): WAITING FOR THE GPU, TRAINING, STOPPED... */
  readonly state: string;
  /** The rest of the one line. */
  readonly detail: string;
  /** 0-1, or null where a bar means nothing. */
  readonly progress: number | null;
  readonly buttons: readonly TrainStatusButton[];
  /** Each button's words, with its cost. */
  readonly labels: Partial<Record<TrainStatusButton, string>>;
  /** The confirm's sentence for Stop now: what it loses. */
  readonly stopNowCost: string | null;
}

export function fmtDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "–";
  const s = Math.max(0, Math.round(seconds));
  if (s < 90) return `${s} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} m`;
  const h = Math.floor(minutes / 60);
  const m = minutes - h * 60;
  return m ? `${h} h ${String(m).padStart(2, "0")} m` : `${h} h`;
}

/** A clock time, HH:MM in the viewer's zone (hydration-safe callers render it only after mount). */
export function fmtClock(iso: string | number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function fmtSteps(n: number): string {
  return n.toLocaleString("en-US");
}

function etaWords(eta: TrainingEstimate | null): string {
  if (!eta) return "";
  return `done ≈${fmtClock(eta.finishAt)} (${fmtClock(eta.lowAt)}–${fmtClock(eta.highAt)}) estimate`;
}

/** "Stop after 500 · ≈67 m (58 m to the save + ≈9 m of its previews) · loses nothing" */
export function stopAtCheckpointWords(atCheckpoint: TrainStatusInput["stops"]["atCheckpoint"]): string | null {
  if (!atCheckpoint) return null;
  const parts = atCheckpoint.estimate.parts;
  const toSave = parts.steps.pointS + parts.saves.pointS + parts.load.pointS;
  const previews = parts.previews.pointS;
  const detail = previews > 0 ? ` (${fmtDuration(toSave)} to the save + ≈${fmtDuration(previews)} of its previews)` : "";
  return `Stop after ${fmtSteps(atCheckpoint.step)} · ≈${fmtDuration(atCheckpoint.estimate.pointS)}${detail} · loses nothing`;
}

/** "Stop now… · loses steps 401–412" and the confirm's sentence. */
export function stopNowWords(stop: TrainStatusInput["stops"]["now"]): { readonly label: string; readonly cost: string } {
  if (!stop) return { label: "Stop now… · nothing to lose yet", cost: "Nothing has trained since the last checkpoint (or since the start), so stopping now loses no step. ai-toolkit saves nothing on interrupt." };
  const range = stop.fromStep === stop.toStep ? `step ${fmtSteps(stop.fromStep)}` : `steps ${fmtSteps(stop.fromStep)}–${fmtSteps(stop.toStep)}`;
  return {
    label: `Stop now… · loses ${range}`,
    cost: `Loses ${range} (${stop.steps} step${stop.steps === 1 ? "" : "s"}, ≈${fmtDuration(stop.seconds)} of GPU). ai-toolkit saves nothing on interrupt; ${stop.lastCheckpoint === null ? "no checkpoint is kept yet, so a resume starts from step 0" : `checkpoint ${fmtSteps(stop.lastCheckpoint)} is kept and a resume trains on from it`}.`,
  };
}

export function trainStatus(input: TrainStatusInput): TrainStatus {
  const { now } = input;
  const step = now.step ?? 0;
  const progress = input.maxSteps > 0 ? Math.min(1, Math.max(0, step / input.maxSteps)) : null;
  const stopNow = stopNowWords(input.stops.now);
  const atCheckpoint = stopAtCheckpointWords(input.stops.atCheckpoint);
  const trainingButtons = (): Pick<TrainStatus, "buttons" | "labels" | "stopNowCost"> => ({
    buttons: atCheckpoint ? ["stop-checkpoint", "stop-now"] : ["stop-now"],
    labels: { ...(atCheckpoint ? { "stop-checkpoint": atCheckpoint } : {}), "stop-now": stopNow.label },
    stopNowCost: stopNow.cost,
  });
  const resumeLabel = input.lastCheckpoint === null
    ? "Resume · no checkpoint kept: starts again from step 0"
    : `Resume from ${fmtSteps(input.lastCheckpoint)}${input.resumeEstimate ? ` · ≈${fmtDuration(input.resumeEstimate.pointS)} (estimate)` : ""}`;
  const resumable = (): Pick<TrainStatus, "buttons" | "labels" | "stopNowCost"> => ({ buttons: ["resume"], labels: { resume: resumeLabel }, stopNowCost: null });
  const nothing = { buttons: [] as TrainStatusButton[], labels: {}, stopNowCost: null };
  switch (now.kind) {
    case "queued": {
      const ahead = input.ahead.count === 0
        ? "next in line"
        : `${input.ahead.count} ahead${input.ahead.seconds !== null ? ` (≈${fmtDuration(input.ahead.seconds)}, Lab medians)` : ""}`;
      return { tone: "muted", state: "WAITING FOR THE GPU", detail: `${ahead}${input.eta ? ` · then ≈${fmtDuration(input.eta.pointS)} (estimate)` : ""}`, progress: null, buttons: ["cancel"], labels: { cancel: "Cancel · nothing has started" }, stopNowCost: null };
    }
    case "admitting":
      return { tone: "muted", state: "MAKING ROOM", detail: `the guardian is making room: ComfyUI restarts empty, the planner is released${now.sub ? ` · ${now.sub}` : ""}`, progress: null, buttons: ["cancel"], labels: { cancel: "Cancel · nothing has started" }, stopNowCost: null };
    case "refused": {
      const said = `${now.sentence ?? "The run was refused."}${/nothing was started/i.test(now.sentence ?? "") ? "" : " Nothing started."}`;
      return input.refusedResume
        ? { tone: "danger", state: "REFUSED", detail: `${said} Nothing re-admits it on its own; the ordinary action is Resume, pressed by you${input.lastCheckpoint !== null ? `, from checkpoint ${fmtSteps(input.lastCheckpoint)}` : ""}.`, progress: null, ...resumable() }
        : { tone: "danger", state: "REFUSED", detail: `${said} Start again is the ordinary Start, pressed by you.`, progress: null, ...nothing };
    }
    case "loading":
      return { tone: "accent", state: "LOADING", detail: `LTX 2.5 dev INT8${now.sub ? ` · ${now.sub.replace(/-/g, " ")}` : ""}`, progress: null, buttons: ["stop-now"], labels: { "stop-now": "Stop now… · nothing trained yet" }, stopNowCost: "Nothing has trained yet: the model is loading, and stopping loses only the load." };
    case "caching":
      return { tone: "accent", state: "CACHING THE SET", detail: now.k !== null && now.n !== null ? `latents ${now.k} of ${now.n}` : (now.sub ?? "").replace(/-/g, " "), progress: null, buttons: ["stop-now"], labels: { "stop-now": "Stop now… · nothing trained yet" }, stopNowCost: "Nothing has trained yet: the set is being encoded, and stopping loses only the load and the cache." };
    case "previewing":
      if ((now.step ?? 0) === 0) {
        return { tone: "accent", state: "PREVIEW · STEP 0", detail: `${now.k ?? 0} of ${now.n ?? "?"} · the untrained model, drawn first so every column compares to it`, progress: 0, buttons: ["stop-now"], labels: { "stop-now": "Stop now… · nothing trained yet" }, stopNowCost: "Nothing has trained yet; the untrained model's previews are being drawn." };
      }
      return { tone: "accent", state: `PREVIEW · CKPT ${fmtSteps(now.step ?? 0)}`, detail: `${now.k ?? 0} of ${now.n ?? "?"} · not training during this${input.eta ? ` · ${etaWords(input.eta)}` : ""}`, progress, ...trainingButtons() };
    case "saving":
      return { tone: "accent", state: `SAVING CKPT ${fmtSteps(now.step ?? 0)}`, detail: "the adapter and the optimizer's state", progress, ...trainingButtons() };
    case "training": {
      const next = input.stops.atCheckpoint;
      const pct = progress !== null ? `${Math.round(progress * 100)}%` : "";
      const nextWords = next ? ` · ckpt ${fmtSteps(next.step)} in ${fmtDuration(next.estimate.parts.steps.pointS + next.estimate.parts.saves.pointS)}` : "";
      return { tone: "accent", state: "TRAINING", detail: `step ${fmtSteps(step)} of ${fmtSteps(input.maxSteps)} · ${pct}${input.eta ? ` · ${etaWords(input.eta)}` : ""}${nextWords}`, progress, ...trainingButtons() };
    }
    case "stopping":
      return now.stopMode === "now"
        ? { tone: "warm", state: "STOPPING NOW", detail: "the trainer is being stopped; the steps since the last checkpoint are lost", progress, ...nothing }
        : {
          tone: "warm",
          state: "STOPPING",
          detail: `after checkpoint ${input.stops.atCheckpoint ? fmtSteps(input.stops.atCheckpoint.step) : "the next checkpoint"} and its previews${input.stops.atCheckpoint ? ` (≈${fmtDuration(input.stops.atCheckpoint.estimate.pointS)})` : ""}. Nothing will be lost.`,
          progress,
          buttons: ["stop-now"],
          labels: { "stop-now": `Stop now instead… · ${stopNow.label.replace(/^Stop now… · /, "")}` },
          stopNowCost: stopNow.cost,
        };
    case "stopped":
      return { tone: "muted", state: `STOPPED${input.lastCheckpoint !== null ? ` AT ${fmtSteps(input.lastCheckpoint)}` : ""}`, detail: `${fmtSteps(input.reached ?? 0)} of ${fmtSteps(input.maxSteps)} reached${now.sentence ? ` · ${now.sentence}` : ""}`, progress: input.maxSteps ? (input.lastCheckpoint ?? 0) / input.maxSteps : null, ...resumable() };
    case "done":
      return { tone: "good", state: "FINISHED", detail: `${fmtSteps(input.maxSteps)} steps${input.wallS !== null ? ` · ${fmtDuration(input.wallS)}` : ""} · ${input.checkpoints} checkpoint${input.checkpoints === 1 ? "" : "s"} kept`, progress: 1, ...nothing };
    case "failed-memory":
      return { tone: "danger", state: "STOPPED BY THE MEMORY WATCHDOG", detail: `${now.sentence ?? ""}${input.lastCheckpoint !== null ? ` Checkpoint ${fmtSteps(input.lastCheckpoint)} kept.` : ""}`.trim(), progress, ...resumable() };
    case "orphaned":
      return { tone: "danger", state: "NO TRAINER ALIVE", detail: `${now.sentence ?? "The row says running, but no trainer is alive."}${input.lastCheckpoint !== null ? ` Last checkpoint ${fmtSteps(input.lastCheckpoint)}.` : ""}`, progress, ...resumable() };
    default:
      return { tone: "danger", state: "FAILED", detail: now.sentence ?? "The trainer exited without finishing; the log holds its last lines.", progress, ...resumable() };
  }
}
