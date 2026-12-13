import "server-only";

/**
 * ONE SHUTDOWN SIGNAL FOR THE WHOLE SERVER (2026-11-07).
 *
 * On SIGTERM, Next's own handler stops listening and then waits for every open
 * request to finish before it exits (143). Measured on a private instance: idle,
 * it exits within a millisecond; with ONE open Glass Box event stream it never
 * exits, because an event stream never finishes, and systemd kills it at
 * TimeoutStopSec. Every Studio stop on 2026-11-07 ended that way.
 *
 * This signal is the server's notice that it is going down. It does not exit and
 * does not replace Next's handler, which still runs and still lets every finite
 * request (an upload, a save) finish. It lets the never-ending responses end, and
 * lets the job queues stop claiming work the server would not live to run.
 * Queued work stays queued for the next server.
 *
 * Held on globalThis because Next evaluates this module once per bundle (the
 * instrumentation entry and each route): one process, one signal.
 */
const STATE_KEY = Symbol.for("zerobandwidth.serverShutdown");

interface ShutdownState {
  readonly controller: AbortController;
  installed: boolean;
}

function shutdownState(): ShutdownState {
  const holder = globalThis as typeof globalThis & { [STATE_KEY]?: ShutdownState };
  holder[STATE_KEY] ??= { controller: new AbortController(), installed: false };
  return holder[STATE_KEY];
}

/** Aborts once, when the process receives SIGTERM or SIGINT. */
export function serverShutdownSignal(): AbortSignal {
  return shutdownState().controller.signal;
}

/** True from the moment the server was told to stop. */
export function serverShuttingDown(): boolean {
  return serverShutdownSignal().aborted;
}

/**
 * Observe SIGTERM and SIGINT. Called once at server start; further calls are no-ops.
 * Only observes: Next's own listeners still close the server and exit.
 */
export function installServerShutdownSignal(): void {
  const state = shutdownState();
  if (state.installed) return;
  state.installed = true;
  const stop = (signal: NodeJS.Signals) => {
    if (!state.controller.signal.aborted) state.controller.abort(new Error(`server received ${signal}`));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
