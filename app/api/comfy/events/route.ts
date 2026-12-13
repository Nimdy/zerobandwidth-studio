import type { NextRequest } from "next/server";
import { subscribeComfyEvents } from "@/lib/comfy/events";
import { serverShutdownSignal } from "@/lib/server/shutdown";

export const dynamic = "force-dynamic";

/** Local SSE subscriptions share the one upstream socket for cockpit prompts. */
export async function GET(request: NextRequest) {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      let ping: ReturnType<typeof setInterval> | null = null;
      const shutdown = serverShutdownSignal();
      cleanup = () => {
        if (closed) return;
        closed = true;
        request.signal.removeEventListener("abort", cleanup);
        shutdown.removeEventListener("abort", cleanup);
        if (ping) clearInterval(ping);
        unsubscribe();
        try { controller.close(); } catch { /* Already cancelled. */ }
      };
      const send = (message: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`));
        } catch { cleanup(); }
      };
      if (request.signal.aborted || shutdown.aborted) { cleanup(); return; }
      request.signal.addEventListener("abort", cleanup);
      // Ends with the server, or a stop waits on this stream until systemd's kill (lib/server/shutdown.ts).
      shutdown.addEventListener("abort", cleanup, { once: true });
      const release = subscribeComfyEvents({
        onMessage: send,
        onOpen: () => send({ type: "cockpit_connected" }),
        onError: (message) => send({ type: "cockpit_error", message }),
        // Closing SSE lets EventSource retain its existing reconnect behavior.
        onClose: cleanup,
      });
      // A synchronous connection failure may have closed the stream already.
      if (closed) { release(); return; }
      unsubscribe = release;
      ping = setInterval(() => {
        try { controller.enqueue(encoder.encode(": ping\n\n")); } catch { cleanup(); }
      }, 15_000);
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
    },
  });
}
