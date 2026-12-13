/**
 * ONE REQUEST AT A TIME TO THE VISION MODEL (2026-11-20). The Spark's VLM (Qwen3-VL-8B on llama-server :8091, CPU) is
 * shared by the Director's quality reviews, the Film place reading, the Lab's prompt tab and the old keyframe critic.
 * On 2026-11-19 an image request arrived while another held the server's KV cache; it failed with "failed to find a
 * memory slot for batch of size 1008" and the llama-server process then died, mid-review, until it was restarted by
 * hand. The quality reviews already queue behind each other through the shared heavy-work reservation; the Lab and the
 * critic did not. Every image request in this process now passes through this gate, so the server only ever holds one.
 *
 * In-process: every caller runs inside the Next server. The gate covers the request AND reading its whole body, so a
 * streamed answer still being written holds it; the caller gets an ordinary Response over the bytes already read. A
 * caller's own timeout keeps running while it waits, so a long queue ends as that caller's timeout, never as a second
 * request on the server. Nothing nests inside it, so it cannot deadlock.
 */
const GATE_KEY = "__zerobandwidthVlmGate";

type GateGlobal = typeof globalThis & { [GATE_KEY]?: Promise<void> };

/** Run `work` once every earlier holder of the gate has finished, success or failure. */
export async function withVlmGate<T>(work: () => Promise<T>): Promise<T> {
  const g = globalThis as GateGlobal;
  const before = g[GATE_KEY] ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  g[GATE_KEY] = before.then(() => mine);
  await before;
  try {
    return await work();
  } finally {
    release();
  }
}

/**
 * `fetch` to the vision model through the gate: the response body is read whole before the next request may start.
 * `admitted` is called when the request leaves the line and is sent, so a caller whose own wait runs out can say how
 * much of it was spent queued behind other vision requests (lib/lab/lab-prompt-server.ts, 2026-11-22).
 */
export async function vlmFetch(input: string, init?: RequestInit, hooks: { readonly admitted?: () => void } = {}): Promise<Response> {
  return withVlmGate(async () => {
    hooks.admitted?.();
    const response = await fetch(input, init);
    const body = await response.arrayBuffer();
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  });
}
