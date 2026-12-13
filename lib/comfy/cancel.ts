import "server-only";

export type ComfyCancelRequest = (
  path: string,
  init?: RequestInit,
  timeoutMs?: number,
) => Promise<Response>;

/**
 * Best-effort cancellation transport, dependency-injected so its request
 * ordering and ambiguity behavior can be verified without a live ComfyUI.
 */
export async function cancelPromptWithRequest(
  promptId: string,
  request: ComfyCancelRequest,
): Promise<void> {
  try {
    const targeted = await request(
      `/api/jobs/${encodeURIComponent(promptId)}/cancel`,
      { method: "POST" },
      5_000,
    );

    // Installed ComfyUI returns 200 {cancelled:false} for an unknown or already
    // terminal id. Therefore 404/405 means this server does not expose the
    // targeted cancellation command, rather than "that prompt was not found".
    // Any other response proves the command endpoint handled (or at least
    // received) this request, so a second cancellation action would be unsafe.
    if (targeted.status !== 404 && targeted.status !== 405) return;

    // Compatibility is deliberately pending-only. Deleting this exact id is
    // safe on old ComfyUI; a global /interrupt after a queue snapshot is not,
    // because the target can finish and a successor can start in between.
    await request(
      "/queue",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delete: [promptId] }),
      },
      5_000,
    );
  } catch {
    // Transport failure is ambiguous: the targeted POST may already have
    // crossed the boundary. Never follow it with another cancellation action.
    // Durable callers observe queue/history independently.
  }
}
