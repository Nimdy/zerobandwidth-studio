import "server-only";

import { ensureGpuJobWorker } from "./lib/projects/render-job-server";
import { ensureLtxReferenceSemanticMeasurementWorker } from "./lib/receipts/ltx-reference-measurement-server";
import { ensureFilmPlaceReadingWatch } from "./lib/projects/planning/film-place-reading-worker-server";
import { ensureFilmStillPeopleWatch } from "./lib/projects/film-still-people-server";
import { ensureDirectorHeartbeat } from "./lib/director/heartbeat";
import { ensurePlanningRunner } from "./lib/projects/planning/runner";
import { ensureLabLadderRunners } from "./lib/lab/lab-ladder-server";
import { ensureLabChainWorkers } from "./lib/lab/lab-chain-server";
import { installServerShutdownSignal } from "./lib/server/shutdown";

/** Start durable recovery only inside Next's Node.js instrumentation bundle. */
export function registerNodeInstrumentation(): void {
  // First, so a stop that arrives while the workers start is already observed:
  // event streams end and the queues claim nothing new (lib/server/shutdown.ts).
  installServerShutdownSignal();
  ensureGpuJobWorker();
  ensureLtxReferenceSemanticMeasurementWorker();
  // The Film places' pictures, read for where things stand (film-blocking@2): a minute's watch queues the readings and
  // wakes the QA worker above, which reads them one at a time under the shared reservation. Never started by a GET.
  ensureFilmPlaceReadingWatch();
  // Each drawn Film still's people, counted by the same reader in the same QA worker (2026-12-07): a minute's watch.
  ensureFilmStillPeopleWatch();
  // Automatic monitoring. This belongs at server start and NOWHERE else: the
  // Director's GET projections are explicitly forbidden from starting a durable
  // writer, because a panel that begins writing when you look at it makes the
  // act of observing indistinguishable from the thing observed. Starting here
  // means the loop runs whether or not the glass box is open — which is the
  // point of monitoring.
  ensureDirectorHeartbeat();
  // The Director's planning passes (design §3.1). A CPU queue outside
  // cockpit_jobs; starting it here re-queues a pass the last process died in.
  ensurePlanningRunner();
  // The R&D Lab's ladders (lab plan step 7): a ladder a restart interrupted
  // resumes at its durable cursor, waiting on the Run it had admitted rather
  // than admitting that cell again.
  ensureLabLadderRunners();
  // And its Upscale and Video → Video chains: a chain a restart interrupted
  // (between windows, or in its CPU join or master) carries on at its cursor.
  ensureLabChainWorkers();
}
