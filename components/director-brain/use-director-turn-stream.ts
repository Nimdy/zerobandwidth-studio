"use client";
import { useEffect, useRef, useState } from "react";
import type { DirectorBrainHello, DirectorBrainTraceMessage, DirectorBrainTurnMessage } from "@/lib/director/turn-trace-view";

/**
 * THE DIRECTOR BRAIN'S LIVE STREAM: one EventSource on `/api/director/turns/events` for the chosen scope, pushed by
 * the server as a turn's owners record it. No polling: the browser reconnects on its own and sends the last `id:` it
 * saw (Last-Event-ID), and the server says in its `hello` whether anything was lost in between. A manual reconnect
 * passes that id as `after`. Closing the page, pausing, or changing scope closes the EventSource and nothing else:
 * the Director's turn keeps running and is recorded as before.
 */
export type DirectorBrainConnection = "off" | "connecting" | "connected" | "reconnecting" | "disconnected";

export function useDirectorTurnStream({ enabled, projectId, origin, attempt, onTrace, onTurn, onHello }: {
  enabled: boolean;
  projectId: string | null;
  origin: string;
  /** Bumped by the page's Reconnect button: a fresh EventSource from the last id seen. */
  attempt: number;
  onTrace: (message: DirectorBrainTraceMessage) => void;
  onTurn: (message: DirectorBrainTurnMessage) => void;
  onHello: (hello: DirectorBrainHello) => void;
}): { readonly status: DirectorBrainConnection; readonly gap: boolean } {
  const [status, setStatus] = useState<DirectorBrainConnection>("off");
  const [gap, setGap] = useState(false);
  const handlers = useRef({ onTrace, onTurn, onHello });
  handlers.current = { onTrace, onTurn, onHello };
  const lastId = useRef<number | null>(null);
  const scopeKey = `${projectId ?? ""}|${origin}`;
  const lastScope = useRef(scopeKey);

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") { setStatus("off"); return; }
    /* A new scope starts from now; a reconnect within the same scope resumes after the last id seen. */
    if (lastScope.current !== scopeKey) { lastScope.current = scopeKey; lastId.current = null; }
    const params = new URLSearchParams({ origin });
    if (projectId) params.set("projectId", projectId);
    if (lastId.current !== null) params.set("after", String(lastId.current));
    setStatus("connecting");
    setGap(false);
    const source = new EventSource(`/api/director/turns/events?${params.toString()}`);
    const remember = (event: MessageEvent) => { const id = Number(event.lastEventId); if (Number.isFinite(id) && event.lastEventId !== "") lastId.current = id; };
    const read = <T,>(event: MessageEvent): T | null => { try { return JSON.parse(String(event.data)) as T; } catch { return null; } };
    source.onopen = () => setStatus("connected");
    source.onerror = () => setStatus(source.readyState === 2 ? "disconnected" : "reconnecting");
    source.addEventListener("hello", (event) => {
      const hello = read<DirectorBrainHello>(event as MessageEvent);
      if (!hello) return;
      setStatus("connected");
      setGap(hello.gap);
      handlers.current.onHello(hello);
    });
    source.addEventListener("trace", (event) => {
      remember(event as MessageEvent);
      const message = read<DirectorBrainTraceMessage>(event as MessageEvent);
      if (message?.type === "event") handlers.current.onTrace(message);
    });
    source.addEventListener("turn", (event) => {
      remember(event as MessageEvent);
      const message = read<DirectorBrainTurnMessage>(event as MessageEvent);
      if (message?.type === "turn") handlers.current.onTurn(message);
    });
    return () => { source.close(); };
  }, [enabled, scopeKey, projectId, origin, attempt]);

  return { status: enabled ? status : "off", gap };
}
