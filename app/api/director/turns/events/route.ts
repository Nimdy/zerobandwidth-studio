import { type NextRequest } from "next/server";
import { subscribeDirectorTrace, type DirectorTraceBusMessage } from "@/lib/director/turn-trace-server";
import { serverShutdownSignal } from "@/lib/server/shutdown";

export const dynamic = "force-dynamic";

/**
 * The Director Brain's live stream (Server-Sent Events): each observed event of a Director turn as the owner records
 * it (`event: trace`), and each finished turn's row (`event: turn`), in the order the recorder appended them. Filter by
 * `?projectId=` and `?origin=` (production by default, `any`). Every message carries an `id:`; a reconnect sends it
 * back as `Last-Event-ID` and receives what the server's ring (the last 600 messages) still holds after it, and a
 * `hello` that says whether a gap was lost. Push, not polling; a heartbeat comment every 20 s. Closing the stream only
 * unsubscribes the viewer: the Director's turn keeps running and is recorded as before.
 */
export async function GET(request: NextRequest) {
  const search = new URL(request.url).searchParams;
  const projectId = search.get("projectId"), origin = search.get("origin") ?? "production";
  if (!["production", "evaluation", "experiment", "any"].includes(origin)) return new Response(JSON.stringify({ error: "origin must be production, evaluation, experiment or any." }), { status: 400 });
  const lastHeader = request.headers.get("last-event-id") ?? search.get("after");
  const after = lastHeader !== null && /^\d{1,15}$/.test(lastHeader) ? Number(lastHeader) : null;
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (text: string) => { if (closed) return; try { controller.enqueue(encoder.encode(text)); } catch { cleanup(); } };
      const wanted = (message: DirectorTraceBusMessage) => (!projectId || message.projectId === projectId) && (origin === "any" || message.origin === origin);
      /* The hello goes first; what the ring replays (and anything arriving meanwhile) follows it in id order. */
      let ready = false;
      const held: DirectorTraceBusMessage[] = [];
      const deliver = (message: DirectorTraceBusMessage) => send(`id: ${message.id}\nevent: ${message.type === "event" ? "trace" : "turn"}\ndata: ${JSON.stringify(message)}\n\n`);
      const subscription = subscribeDirectorTrace(message => {
        if (!wanted(message)) return;
        if (ready) deliver(message); else held.push(message);
      }, after);
      send(`event: hello\ndata: ${JSON.stringify({ schema: "director-turn-trace-v1", latest: subscription.latest, gap: subscription.gap, after })}\n\n`);
      for (const message of held) deliver(message);
      ready = true;
      const heartbeat = setInterval(() => send(`: heartbeat\n\n`), 20_000);
      const shutdown = serverShutdownSignal();
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        subscription.unsubscribe();
        request.signal.removeEventListener("abort", cleanup);
        shutdown.removeEventListener("abort", cleanup);
        try { controller.close(); } catch { /* already closed */ }
      };
      request.signal.addEventListener("abort", cleanup, { once: true });
      shutdown.addEventListener("abort", cleanup, { once: true });
      if (request.signal.aborted || shutdown.aborted) cleanup();
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", Connection: "keep-alive" } });
}
