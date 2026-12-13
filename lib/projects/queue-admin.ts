import "server-only";
import { cancelPrompt, queueEntries, type PromptStopObservation } from "@/lib/comfy/client";
import { observePromptForTerminalSettlement } from "@/lib/projects/prompt-terminal-observation";
import {
  getJob,
  latestRenderBatch,
  updateRenderBatchPhase,
  listActiveGpuJobs,
  requestStopJob,
  requestStopRenderBatch,
  updateJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { settleSceneBuilderAnalysisDiagnostic } from "@/lib/projects/scene-builder-files";
import { markRenderFailedServer } from "@/lib/projects/render-poll-server";
import { logActivity } from "@/lib/projects/activity";
import { cancelPlanningJob, getPlanningJob, listActivePlanningJobs } from "@/lib/projects/planning/job-store";
import { abortRunningPlanningJob, kickFilmLookContinuations } from "@/lib/projects/planning/runner";
import { readPlannerResidencyNotes } from "@/lib/projects/planner-residency";
import {
  commitOwnerlessRenderFailure,
  listProjects,
} from "@/lib/projects/store";
import { listActiveLabLadders, readLabLadderForRunner } from "@/lib/lab/lab-ladder-store";
import { requestLabLadderStop } from "@/lib/lab/lab-ladder-server";
import { labChainHasGpuWorkAhead, listRunningLabChains, readLabChainForWorker } from "@/lib/lab/lab-chain-store";
import { stopLabChain } from "@/lib/lab/lab-chain-server";
import { inFlightComfyPolicySwitches } from "@/lib/lab/comfy-runtime-policy-server";
import { stopTrainingRun, trainingQueueFacts, trainingQueueLabel } from "@/lib/training/training-job-server";
import { riemannQueueKind, riemannQueueLabel } from "@/lib/riemann/store-server";

/**
 * The queue panel's backend: one composed view of every guarded CPU/GPU task
 * (ledger jobs + raw ComfyUI queue entries — variations and reference
 * renders queue outside the ledger), a kill switch for any of it, and a sweep
 * that releases shots stuck in "rendering" with nothing actually running.
 */

export interface QueueItem {
  /** Ledger job id (kill via stop) — absent for out-of-ledger prompts. */
  jobId?: string;
  /** ComfyUI prompt id (kill via cancel) — absent for cpu/batch jobs. */
  promptId?: string;
  kind: string;
  status: string;
  /**
   * A stop has been asked for and the worker has not settled it yet. The
   * popover used to drop a killed row from its list and the next 4 s poll put
   * it back as "running"; the producer read that as the button doing nothing
   * (2026-09-05). The row now says "stopping" until the ledger says otherwise.
   */
  stopRequested?: boolean;
  projectId?: string;
  resourceType?: string;
  resourceId?: string;
  shotLabel?: string;
  createdAt?: string;
  jobClass?: "gpu" | "cpu";
  /** A planning pass's stage (design §3.1). Only on "planning pass" rows. */
  stage?: string;
  /**
   * Why this row is waiting on the planner brain (D6), in plain words: a
   * still or a clip waiting for a planning pass to finish before the planner
   * is released, or a queued pass held while renders have the GPU.
   */
  waiting?: string;
  /** False for a row nothing can stop half way (a ComfyUI restart); absent means it has a stop switch. */
  stoppable?: false;
  /** A training row's run, subject, phase and step (Training Studio B17); only on "training" rows. */
  training?: ReturnType<typeof trainingQueueFacts>;
}

const SWITCH_REASON_LABELS: Readonly<Record<string, string>> = {
  "bf16-ltx": "for a BF16 Run",
  "dev-ltx": "for a dev (guided) Run",
  "return-to-studio": "back to studio for the next Run",
  "idle-return": "back to studio while idle",
  "node-pack-reload": "restarted in place to load its node packs",
  "external-trainer": "restarted empty for a training run",
  "planner-start": "restarted empty so the planner brain can start",
  "idle-reclaim": "restarted empty: the idle pool was at the OOM edge",
  "load-reclaim": "restarted empty: a Run's load was short of memory ComfyUI still held",
  "system-page": "restarted in place from the System page",
  "system-page-start": "started from the System page",
  "system-page-stop": "stopped from the System page",
};

/** The queue row's kind: every switch and restart as it always read, the System page's start and stop by name. */
function switchRowKind(entry: { readonly reason: string; readonly to: string }): string {
  if (entry.reason === "system-page-stop" || entry.to === "stopped") return "ComfyUI stop";
  if (entry.reason === "system-page-start") return "ComfyUI start";
  return "ComfyUI memory-mode switch";
}

export async function renderQueueSnapshot(): Promise<{
  items: QueueItem[];
  /**
   * False when the ComfyUI queue could not be read.
   *
   * The panel says "empty; no guarded work, GPU is free" when `items` is empty,
   * and that sentence is an ASSERTION ABOUT THE GPU. The raw-queue probe used to
   * `.catch(() => [])`, so a ComfyUI that was unreachable, slow or restarting
   * produced an empty list indistinguishable from a genuinely idle one -- and the
   * panel a producer reads before starting a heavy render confidently said the
   * card was free. "I could not ask" is not "nothing is running".
   */
  comfyReachable: boolean;
}> {
  const items: QueueItem[] = [];
  const jobs = listActiveGpuJobs();
  const knownPromptIds = new Set<string>();
  const plannerNotes = readPlannerResidencyNotes();

  // Shot labels for ledger jobs, one db read.
  const projects = await listProjects().catch(() => []);
  const labelFor = (job: JobRecord): string | undefined => {
    const p = projects.find((x) => x.id === job.projectId);
    const s = p?.shots.find((x) => x.id === job.shotId);
    return s ? `${p?.name} · ${s.label}` : p?.name;
  };
  const characterNameFor = (job: JobRecord): string | undefined => {
    const value = job.payload.characterName;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };

  for (const job of jobs) {
    if (job.promptId) knownPromptIds.add(job.promptId);
    items.push({
      jobId: job.id,
      promptId: job.promptId ?? undefined,
      kind:
        job.kind === "forensic-analysis"
          ? job.resourceType === "research-scene-view" ? "LEGO research scene view" : "Forensics CPU analysis"
          : job.kind === "riemann-task"
          ? riemannQueueKind(job)
          : job.kind === "workflow-package"
          ? "workflow package"
          : job.kind === "render-chain"
          ? "chained take"
          : job.kind === "render-batch"
            ? "render batch"
            : job.kind === "audio-separation"
              ? "stem separation"
              : job.kind === "character-description"
                ? "character description"
                : job.kind === "scene-builder-analysis"
                  ? "Scene Builder analysis"
                  : job.kind === "training"
                    ? "training"
                    : `render ${job.stage ?? ""}`.trim(),
      status: job.status,
      stopRequested: job.stopRequested || undefined,
      projectId: job.projectId,
      resourceType: job.resourceType ?? undefined,
      resourceId: job.resourceId ?? undefined,
      shotLabel:
        job.kind === "character-description"
          ? characterNameFor(job) ?? job.resourceId ?? undefined
          : job.kind === "training"
            ? trainingQueueLabel(job)
          : job.kind === "riemann-task"
            ? riemannQueueLabel(job)
          : job.kind === "scene-builder-analysis"
            ? labelFor(job)
            : job.resourceType && job.resourceId
              ? `${job.resourceType} · ${job.resourceId}`
              : labelFor(job),
      createdAt: job.createdAt,
      jobClass: job.jobClass,
      ...(job.kind === "training" ? { training: trainingQueueFacts(job) } : {}),
      ...(plannerNotes.renderWait && plannerNotes.renderWait.runId === job.id
        ? { waiting: plannerNotes.renderWait.message }
        : {}),
    });
  }

  /*
   * R&D LAB LADDERS (2026-09-26). A running ladder admits one Lab Run at a
   * time, so between two cells it holds nothing in the GPU ledger, and a
   * sync or a restart in that gap would cut the ladder off exactly the way a
   * batch's worker dies mid-run. It is listed as a GPU row for as long as it
   * runs, so "never --sync while a batch is running" and any runner waiting
   * for the card see it. Its current cell's Run is listed as its own row too.
   * `jobId` is the ladder id, so the row's stop switch stops the ladder.
   */
  for (const ladder of listActiveLabLadders()) {
    items.push({
      jobId: ladder.ladderId,
      kind: "lab ladder",
      status: "running",
      stopRequested: ladder.state === "stopping" || undefined,
      projectId: "__library__",
      resourceType: "lab-ladder",
      resourceId: ladder.ladderId,
      shotLabel: `${ladder.name} · cell ${Math.min(ladder.cursor + 1, ladder.cellCount)} of ${ladder.cellCount}`,
      createdAt: ladder.createdAt,
      jobClass: "gpu",
      ...(ladder.waiting ? { waiting: ladder.waiting } : {}),
    });
  }

  /*
   * R&D LAB CHAINS (2026-09-26): an Upscale or Video → Video job. Each window
   * is an ordinary lab-run Run while it renders, but the cut before it, the
   * gap between windows, the join and the master (a slow-preset 10-bit CPU
   * encode that can run for hours) are in the Next process with nothing in
   * the ledger, and a sync there restarts Next under it. So a running chain
   * is a row for as long as it runs: `jobClass` "gpu" while windows are
   * ahead of it (a runner waiting for the card must wait), "cpu" once only
   * its join and master remain (the card is free; a sync still costs the
   * encode, which the server restarts on its next start). `jobId` is the
   * chain id, so the row's stop switch stops the chain.
   */
  for (const chain of listRunningLabChains()) {
    const label = typeof (chain.spec as { label?: unknown }).label === "string" ? (chain.spec as { label: string }).label : `Lab ${chain.tool}`;
    const done = chain.windows.filter((window) => window.status === "completed").length;
    const where = chain.windows.length > 0 && (chain.step === "windows" || chain.step === "prepare")
      ? `window ${Math.min(done + 1, chain.windows.length)} of ${chain.windows.length}`
      : chain.step === "prepare" ? "preparing (CPU)"
      : chain.step === "join" ? "joining its windows (CPU)" : chain.step === "master" ? "writing its master (CPU)" : chain.step;
    items.push({
      jobId: chain.chainId,
      kind: "lab chain",
      status: "running",
      stopRequested: chain.stopRequested || undefined,
      projectId: "__library__",
      resourceType: "lab-chain",
      resourceId: chain.chainId,
      shotLabel: `${label} · ${where}`,
      createdAt: chain.createdAt,
      jobClass: labChainHasGpuWorkAhead(chain) ? "gpu" : "cpu",
    });
  }

  /*
   * A COMFYUI MEMORY-MODE SWITCH IN FLIGHT (DGX Spark, 2026-09-26). Returning
   * ComfyUI to studio while the GPU worker is idle restarts it with no row on
   * the ledger, and a switch can take four minutes and more (the restart, its
   * verification and one rollback). A sync in the middle of one kills Next
   * half way through it, so it is listed as a GPU row for as long as its
   * journal entry is in flight, and "check /api/queue before syncing" and any
   * runner waiting for the card see it. A switch made for a Run is listed
   * too, beside that Run's own row. It has no stop switch: a restart is not
   * stopped half way, and it ends on its own. The System page's start and
   * stop of the unit (2026-11-23) are listed the same way, under their names.
   */
  for (const entry of inFlightComfyPolicySwitches()) {
    items.push({
      kind: switchRowKind(entry),
      status: "running",
      resourceType: "comfy-policy-switch",
      resourceId: entry.id,
      shotLabel: `${entry.from} to ${entry.to} · ${SWITCH_REASON_LABELS[entry.reason] ?? entry.reason}`,
      createdAt: entry.issuedAt,
      jobClass: "gpu",
      stoppable: false,
    });
  }

  /*
   * Director planning passes (design §3.1, D13). They live in planning_jobs,
   * outside the GPU ledger, and use no GPU; they are listed so a person sees
   * one before a sync. A sync costs the pass in flight, which the planning
   * runner re-queues on the next start; it does not wedge the way a batch does.
   * `jobId` is the planning job id, so the row's stop switch cancels it.
   */
  for (const job of listActivePlanningJobs()) {
    const project = projects.find((x) => x.id === job.projectId);
    items.push({
      jobId: job.id,
      kind: "planning pass",
      status: job.status,
      projectId: job.projectId,
      shotLabel: `${project?.name ?? job.projectId} · ${job.stage}${job.key ? ` · ${job.key}` : ""}`,
      createdAt: job.createdAt,
      jobClass: "cpu",
      stage: job.stage,
      ...(plannerNotes.passHold && job.status === "queued" ? { waiting: plannerNotes.passHold.message } : {}),
    });
  }

  // Raw ComfyUI queue — anything the ledger doesn't know about (variations,
  // character/location renders, hand-queued workflows).
  let comfyReachable = true;
  const rawEntries = await queueEntries().catch(() => {
    comfyReachable = false;
    return [];
  });
  for (const e of rawEntries) {
    if (knownPromptIds.has(e.promptId)) continue;
    items.push({
      promptId: e.promptId,
      kind: e.guess,
      status: e.running ? "running" : "pending",
      jobClass: "gpu",
    });
  }

  return { items, comfyReachable };
}

/** Stop one queue item — ledger job and/or raw ComfyUI prompt. */
export async function killQueueItem(input: {
  jobId?: string;
  promptId?: string;
}): Promise<{ killed: boolean }> {
  let killed = false;
  if (input.jobId) {
    const job = getJob(input.jobId);
    if (job) {
      if (job.kind === "render-batch") {
        requestStopRenderBatch(job.projectId);
      } else if (job.kind === "training" && job.resourceId) {
        // Stop at the next checkpoint: the queue's switch keeps the work (a queued attempt stops at once).
        try {
          stopTrainingRun(job.resourceId, "checkpoint");
        } catch {
          requestStopJob(job.id);
        }
      } else {
        requestStopJob(job.id);
      }
      if (job.kind === "scene-builder-analysis") {
        /*
         * This used to try an in-process abort first and fall back to this
         * reconciliation. The abort could never fire: nothing has registered
         * into `scene-builder-analysis-jobs` since the analysis moved out of the
         * route and into the durable worker, so `cancelSceneBuilderAnalysisTask`
         * returned false every time and this "fallback" was the only path.
         *
         * `requestStopJob` above IS the cancellation. The worker polls
         * `getJob(id)?.stopRequested` in `assertLive` and on its heartbeat, and
         * aborts its own AbortController
         * (lib/projects/scene-builder-analysis-worker.ts:135-155).
         */
        updateJob(job.id, {
          status: "stopped",
          result: { adoption: "not-applied", cancelled: true, reconciliation: "orphaned-inline-run" },
          finishedAt: new Date().toISOString(),
        });
        await settleSceneBuilderAnalysisDiagnostic(
          job.projectId,
          job.id,
          "stopped",
          "Cancelled from the guarded work queue after the route process ended.",
        ).catch(() => undefined);
      }
      if (job.promptId) await cancelPrompt(job.promptId);
      await logActivity(job.projectId, "render", `Queue kill · ${job.kind}`, "warn").catch(
        () => undefined,
      );
      killed = true;
    }
  }
  if (!killed && input.jobId) {
    // Not a ledger job: it may be a Lab ladder. Its stop asks the cell
    // rendering now to stop too, and its runner writes the terminal state.
    const ladder = readLabLadderForRunner(input.jobId);
    if (ladder && (ladder.state === "running" || ladder.state === "stopping")) {
      requestLabLadderStop(ladder.ladderId);
      killed = true;
    }
  }
  if (!killed && input.jobId) {
    // Not a ledger job: it may be a Lab chain. Its stop asks the window
    // rendering now to stop and aborts a CPU step; its loop writes the state.
    const chain = readLabChainForWorker(input.jobId);
    if (chain && chain.status === "running") {
      stopLabChain(chain.chainId);
      killed = true;
    }
  }
  if (!killed && input.jobId) {
    // Not a ledger job: it may be a planning pass. Cancelling marks the row at
    // once; the runner's fenced write then discards whatever the pass returns.
    const planning = getPlanningJob(input.jobId);
    if (planning && (planning.status === "queued" || planning.status === "running")) {
      cancelPlanningJob(planning.id);
      abortRunningPlanningJob(planning.id);
      /* A stopped pass never settles through the runner: a chosen look waiting on it is told here. */
      kickFilmLookContinuations();
      await logActivity(planning.projectId, "planning", `Queue kill · planning pass · ${planning.stage}`, "warn").catch(
        () => undefined,
      );
      killed = true;
    }
  }
  if (!killed && input.jobId?.startsWith("quality-review:")) {
    // A Director quality review has no job row: it stops after the part it is reading, and can be finished later.
    killed = (await import("@/lib/director/quality-review-server")).stopDirectorQualityReview(input.jobId);
  }
  if (!killed && input.promptId) {
    await cancelPrompt(input.promptId);
    killed = true;
  }
  return { killed };
}

/**
 * How long a ledger row may claim to be live while ComfyUI does not have its
 * prompt, before the sweep stops believing it.
 *
 * Twelve minutes, chosen against the two intervals it sits between: the settle
 * window after a prompt finishes is seconds, and a genuinely running job is in
 * ComfyUI's queue however long it takes, so length of render is not the risk.
 * The number only has to exceed any moment where the prompt is legitimately
 * absent from the queue while the row still reads live.
 */
export const STALE_LEDGER_MS = 12 * 60 * 1000;

/**
 * Release shots wedged in queued/rendering with no live work behind them
 * (crashed pollers, killed dev server, ComfyUI restarts). promptId-guarded via
 * markRenderFailedServer, so a genuinely active render can never be clobbered.
 */
export async function releaseStuckShots(
  dependencies: {
    readQueue?: typeof queueEntries;
    /** Injected so the stale-ledger window can be tested without waiting it out. */
    now?: () => number;
    /** Injected in tests; ComfyUI's queue and history, read twice, otherwise. */
    observe?: (promptId: string) => Promise<PromptStopObservation>;
  } = {},
): Promise<{
  released: string[];
  skipped?: string;
}> {
  const projects = await listProjects().catch(() => []);
  let entries: Awaited<ReturnType<typeof queueEntries>>;
  try {
    entries = await (dependencies.readQueue ?? queueEntries)();
  } catch {
    // An unreadable queue is UNKNOWN, never proof that nothing is rendering.
    return {
      released: [],
      skipped: "ComfyUI queue state could not be verified; no shots were changed.",
    };
  }
  const live = new Set(entries.map((entry) => entry.promptId));
  const released: string[] = [];

  for (const project of projects) {
    for (const shot of project.shots) {
      if (shot.status !== "queued" && shot.status !== "rendering") continue;
      const tracking = shot.promptId;
      if (tracking) {
        const job = getJob(tracking);
        const jobActive =
          job && (
            job.status === "admitting"
            || job.status === "queued"
            || job.status === "claimed"
            || job.status === "running"
          );
        /*
         * A LEDGER THAT SAYS "RUNNING" IS NOT PROOF THAT ANYTHING IS.
         *
         * Measured 2026-09-17: a job sat at `running` for 34 minutes after its
         * ComfyUI prompt had died, and the sweep skipped it every pass because
         * `jobActive` was true. Nothing else releases it, so the shot and the
         * heavy-work lock behind it stay held until someone notices by hand --
         * which on an unattended overnight run is the whole run.
         *
         * The narrow, safe case is all four together:
         *   - the ledger says the job is live, AND
         *   - ComfyUI's queue does not have the prompt, AND
         *   - the ledger row has not moved in a long time, AND
         *   - ComfyUI, asked queue AND history twice, holds neither.
         *
         * WHAT "STALE" MEANS (corrected 2026-09-26). This used to say a running
         * row "may not move throughout" a 21-minute clip. It does move: while a
         * worker holds a Run, its heartbeat writes `updated_at` every five
         * seconds, and every hold and re-claim writes it too. So a stale row is
         * one NO WORKER has touched for twelve minutes: a Next that died and
         * did not come back, or a worker that cannot claim while
         * `vramClaimable()` is false. It is not a ComfyUI that died under a live
         * worker; that case (2026-09-17's 34-minute wedge, and the shot clip
         * lane's until 2026-09-26) belongs to the worker that owns the row,
         * which settles a prompt ComfyUI lost through its absence count
         * (`lib/projects/accepted-prompt-absence.ts`). This sweep must not grow
         * a second absence clock racing that worker; it only frees the SHOT of
         * a row nothing is driving.
         *
         * AND THE QUEUE IS NOT ENOUGH (2026-09-26). A prompt that FINISHED
         * while no worker ran has left the queue and sits in ComfyUI's history.
         * Releasing its shot as "nothing was actually rendering" made the
         * returning worker verify the finished clip and then discard it,
         * because the Run no longer owned the shot. So a stale candidate is
         * released only when the four-state observer reads it absent from a
         * readable ComfyUI, twice (`observePromptForTerminalSettlement`); an
         * active, finished or unreadable prompt is left for its worker.
         *
         * The prompt ComfyUI knows is `job.promptId`, which is the Run id on
         * the reference lane and may be an id ComfyUI minted on the ordinary
         * lane; both are checked against the queue, and the ComfyUI one is
         * what is observed.
         */
        const stale = job
          ? (dependencies.now ?? Date.now)() - Date.parse(job.updatedAt) > STALE_LEDGER_MS
          : false;
        const comfyPromptId = job?.promptId ?? tracking;
        const inQueue = live.has(tracking) || live.has(comfyPromptId);
        /*
         * A JOB WAITING ITS TURN IS LIVE WORK (2026-09-25). A job still queued
         * in the Cockpit's own ledger has not reached ComfyUI yet, so "ComfyUI
         * does not have the prompt" is expected, and behind a long clip queue
         * its row sits unmoved for far longer than twelve minutes. A sweep run
         * to clear ONE dead clip released 39 queued shots at once; each of
         * their jobs then rendered in full and was discarded ("this job no
         * longer owns the shot's clip stage"). Only a job past admission can
         * be a dead one.
         */
        const waitingTurn = job?.status === "queued";
        if (jobActive && !waitingTurn && !inQueue && stale) {
          const observed = await (dependencies.observe ?? observePromptForTerminalSettlement)(comfyPromptId)
            .catch((): PromptStopObservation => ({ state: "indeterminate", error: "observation threw" }));
          // Absent from a readable ComfyUI: the ledger is describing a prompt that died. Anything else is left.
          if (observed.state !== "absent") continue;
        } else if (jobActive || inQueue) {
          continue; // genuinely rendering
        }
      }
      const note = "Released by the queue sweep; nothing was actually rendering.";
      if (tracking) {
        // promptId-guarded: a newer, genuinely active render can't be clobbered.
        const applied = await markRenderFailedServer(
          project.id,
          shot.id,
          tracking,
          note,
        ).catch(() => false);
        if (!applied) continue;
      } else {
        const commit = await commitOwnerlessRenderFailure(
          project.id,
          shot.id,
          shot.status,
          shot.stage,
          note,
        ).catch(() => null);
        if (commit?.outcome !== "applied") continue;
      }
      released.push(`${project.name} · ${shot.label}`);
    }
  }
  return { released };
}

export interface StuckBatchRelease {
  readonly batchId: string;
  readonly projectId: string;
  readonly phase: string;
}

/**
 * SETTLE A RENDER BATCH WHOSE WORKER IS GONE.
 *
 * Measured 2026-09-18. A batch's worker process died -- the studio was rebuilt
 * under it -- and its ledger row stayed `running` forever: no GPU job beneath it,
 * `busy: null`, the card idle, `done: 0`. Killing it moved the row to `stopping`,
 * which is worse, because the worker that would have settled that request was the
 * thing that had died. `releaseStuckShots` could not help: it releases SHOTS that
 * hold a prompt, and this row holds none. Nothing else in the product clears it,
 * and `activeRenderBatch` then refuses every new batch for the project.
 *
 * On an unattended overnight run that is the whole run, silently, with an idle
 * GPU. This is the sibling of the stale-shot rule and needs the same care.
 *
 * ALL FOUR conditions, because any one alone is normal:
 *   - the row claims to be live (`running`, or `stopping` and nothing is coming
 *     to finish the stop),
 *   - it holds NO prompt id -- a batch that is actually rendering always names
 *     the prompt it is waiting on,
 *   - no GPU job exists for its project -- the work it claims to be doing is not
 *     on the card,
 *   - and the row has not moved in `STALE_LEDGER_MS`.
 *
 * A batch mid-clip is protected by the second and third conditions however long
 * that clip takes: a 20-second take runs ~21 minutes with an unmoving row, and it
 * has a prompt id and a live GPU job throughout.
 */
export async function releaseStuckBatches(
  dependencies: { now?: () => number } = {},
): Promise<{ released: StuckBatchRelease[] }> {
  const now = (dependencies.now ?? Date.now)();
  const released: StuckBatchRelease[] = [];
  const liveGpuProjects = new Set(
    listActiveGpuJobs().filter((job) => job.jobClass === "gpu").map((job) => job.projectId),
  );

  for (const project of await listProjects().catch(() => [])) {
    const batch = latestRenderBatch(project.id);
    if (!batch) continue;
    const claimsLive = batch.phase === "running" || batch.phase === "stopping";
    if (!claimsLive) continue;
    if (batch.currentPromptId) continue;              // it names work it is waiting on
    if (liveGpuProjects.has(project.id)) continue;    // that work is on the card
    if (now - Date.parse(batch.updatedAt) <= STALE_LEDGER_MS) continue;

    const settled = updateRenderBatchPhase(batch.id, "failed", {
      currentShotId: null,
      currentStage: null,
      currentPromptId: null,
      error:
        "The batch worker stopped without settling this run (the studio was restarted under it, or the process died). Nothing was rendering; start it again.",
      finishedAt: new Date(now).toISOString(),
    });
    if (!settled) continue;
    released.push({ batchId: batch.id, projectId: project.id, phase: batch.phase });
    await logActivity(
      project.id,
      "render",
      "Batch released by the queue sweep · its worker was gone and nothing was rendering.",
      "warn",
    ).catch(() => undefined);
  }
  return { released };
}
