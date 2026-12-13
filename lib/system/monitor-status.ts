/** Header monitor queue/status. Null queue used to render "unknown" until a Comfy WS status frame. */

/**
 * A ComfyUI restart, start or stop the guardian has in flight, as /api/queue lists it (a `comfy-policy-switch` row):
 * the Spark's memory-mode switches, restarts in place, and since 2026-11-23 the System page's start and stop.
 */
export type ComfySwitchWord = "restarting" | "starting" | "stopping";

/** The word for a queue row, or null for a row that is not a ComfyUI switch. */
export function comfySwitchWord(item: unknown): ComfySwitchWord | null {
  const row = item as { resourceType?: unknown; kind?: unknown } | null;
  if (row?.resourceType !== "comfy-policy-switch") return null;
  return row.kind === "ComfyUI stop" ? "stopping" : row.kind === "ComfyUI start" ? "starting" : "restarting";
}

export function comfyMonitorLabels(input: {
  queue: number | null;
  rendering: boolean;
  comfyReachable: boolean | null;
  /**
   * The guardian is restarting, starting or stopping ComfyUI (2026-11-23): what the monitor says instead of
   * "unreachable" while ComfyUI is down on purpose. Read from a queue that was read, so it claims nothing.
   */
  switching?: ComfySwitchWord | null;
}): { queue: string; status: string } {
  if (input.switching && !input.rendering) {
    return { queue: input.comfyReachable === true && input.queue != null ? String(input.queue) : "…", status: input.switching };
  }
  if (input.comfyReachable === false) {
    return { queue: "unreachable", status: "unreachable" };
  }
  if (input.queue == null && input.comfyReachable !== true) {
    return { queue: "…", status: "connecting" };
  }
  const queue = input.queue == null ? "…" : String(input.queue);
  if (input.rendering) return { queue, status: "rendering" };
  return { queue: input.queue == null ? "0" : String(input.queue), status: "idle" };
}
