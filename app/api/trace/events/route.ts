import { type NextRequest } from "next/server";
import { recentTraceChangeIdentities } from "@/lib/trace/runtime";
import { buildTraceSnapshot } from "@/lib/trace/snapshot";
import { serverShutdownSignal } from "@/lib/server/shutdown";

export const dynamic = "force-dynamic";

/** Server-Sent Events stream for the Glass Box trace runtime. */
export async function GET(request: NextRequest) {
  const encoder = new TextEncoder();
  const params = new URL(request.url).searchParams;
  const scope = { projectId: params.get("projectId") || undefined, jobId: params.get("jobId") || undefined };
  // Unscoped/job-only trace readers retain their existing prompt-owner enrichment.
  const changes = params.get("view") === "changes" && scope.projectId
    ? { ...scope, projectId: scope.projectId } : null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  let sending = false;
  let cleanup = () => { stopped = true; if (timer) clearInterval(timer); };

  const stream = new ReadableStream({
    async start(controller) {
      const send = async () => {
        if (stopped || sending) return;
        sending = true;
        try {
          const snapshot = changes
            ? { receipts: recentTraceChangeIdentities(changes) }
            : await buildTraceSnapshot(scope);
          if (!stopped) controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`));
        } catch {
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ error: "trace snapshot failed" })}\n\n`),
            );
          } catch {
            /* stream closed */
          }
        } finally {
          sending = false;
        }
      };
      const shutdown = serverShutdownSignal();
      cleanup = () => {
        if (stopped) return;
        stopped = true;
        if (timer) clearInterval(timer);
        request.signal.removeEventListener("abort", cleanup);
        shutdown.removeEventListener("abort", cleanup);
        try {
          controller.close();
        } catch {
          /* noop */
        }
      };
      request.signal.addEventListener("abort", cleanup, { once: true });
      // A stream never finishes by itself, so it ends when the server stops or the
      // stop waits on it until systemd's kill. The page's EventSource reconnects.
      shutdown.addEventListener("abort", cleanup, { once: true });
      if (request.signal.aborted || shutdown.aborted) { cleanup(); return; }
      await send();
      if (!stopped) timer = setInterval(send, 1500);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
    },
  });
}
