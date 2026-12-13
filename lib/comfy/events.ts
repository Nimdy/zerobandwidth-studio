import "server-only";
import { COCKPIT_CLIENT_ID, COMFY_URL } from "@/lib/comfy/config";

const EVENT_TYPES = new Set([
  "status", "progress", "progress_state", "executing", "executed",
  "execution_start", "execution_cached", "execution_success",
  "execution_error", "execution_interrupted",
]);

export function isComfyEventType(type: unknown): type is string {
  return typeof type === "string" && EVENT_TYPES.has(type);
}

interface ComfyEvent {
  type: string;
  [key: string]: unknown;
}

interface Subscriber {
  onMessage?: (event: ComfyEvent) => void;
  onOpen?: () => void;
  onError?: (message: string) => void;
  onClose?: () => void;
  /** Trace retries only while work is active; browser streams manage reconnect. */
  shouldReconnect?: () => boolean;
}

interface Transport {
  /** Optional only for an inherited pre-versioned HMR singleton. */
  clientId?: string;
  subscribers: Map<string | symbol, Subscriber>;
  ws: WebSocket | null;
  retry: ReturnType<typeof setTimeout> | null;
  closing: boolean;
}

function transport(): Transport {
  const global = globalThis as typeof globalThis & { __zerobandwidthComfyEvents?: Transport };
  return global.__zerobandwidthComfyEvents ??= {
    clientId: COCKPIT_CLIENT_ID, subscribers: new Map(), ws: null, retry: null, closing: false,
  };
}

function notify(state: Transport, call: (subscriber: Subscriber) => void): void {
  for (const subscriber of [...state.subscribers.values()]) {
    try { call(subscriber); } catch { /* One closed stream cannot starve other listeners. */ }
  }
}

function scheduleReconnect(state: Transport, delay: number): void {
  if (state.retry || ![...state.subscribers.values()].some((s) => s.shouldReconnect?.() ?? true)) return;
  state.retry = setTimeout(() => {
    state.retry = null;
    if ([...state.subscribers.values()].some((s) => s.shouldReconnect?.() ?? true)) connect(state);
  }, delay);
}

function connect(state: Transport): void {
  if (state.ws || state.retry || state.subscribers.size === 0) return;
  let ws: WebSocket;
  try {
    ws = new WebSocket(`${COMFY_URL.replace(/^http/, "ws")}/ws?clientId=${COCKPIT_CLIENT_ID}`);
  } catch {
    notify(state, (s) => s.onError?.("Cannot reach ComfyUI."));
    notify(state, (s) => s.onClose?.());
    scheduleReconnect(state, 5000);
    return;
  }
  state.ws = ws;
  state.closing = false;
  ws.onopen = () => {
    if (state.ws === ws && !state.closing) notify(state, (s) => s.onOpen?.());
  };
  ws.onmessage = (event) => {
    if (state.ws !== ws || state.closing || typeof event.data !== "string") return;
    try {
      const message = JSON.parse(event.data);
      if (message && !Array.isArray(message) && isComfyEventType(message.type)) {
        notify(state, (s) => s.onMessage?.(message));
      }
    } catch { /* Comfy also emits binary previews and non-execution messages. */ }
  };
  ws.onerror = () => {
    if (state.ws === ws && !state.closing) notify(state, (s) => s.onError?.("ComfyUI socket error."));
  };
  ws.onclose = () => {
    if (state.ws !== ws) return;
    const intentional = state.closing;
    state.ws = null;
    state.closing = false;
    if (intentional) {
      // Comfy removes clientId unconditionally on close. Wait for this close
      // before opening a replacement, even if a new listener arrived meanwhile.
      connect(state);
    } else {
      notify(state, (s) => s.onClose?.());
      scheduleReconnect(state, 3000);
    }
  };
}

/**
 * One process-wide socket owns the submitting clientId. Each SSE request gets
 * a local subscription; trace uses a stable key so HMR replaces its callback.
 * Only new live messages fan out: completed progress is never replayed.
 */
export function subscribeComfyEvents(subscriber: Subscriber, key: string | symbol = Symbol()): () => void {
  const state = transport();
  if (state.clientId !== COCKPIT_CLIENT_ID) {
    state.clientId = COCKPIT_CLIENT_ID;
    if (state.retry) clearTimeout(state.retry);
    state.retry = null;
    if (state.ws) {
      const inherited = state.ws;
      state.closing = true;
      // The inherited close callback can capture an older config/module.
      // Drain it, then let this module connect using the current client id.
      inherited.onclose = () => {
        if (state.ws !== inherited) return;
        state.ws = null;
        state.closing = false;
        connect(state);
      };
      inherited.close();
    }
  }
  const previous = state.subscribers.get(key);
  state.subscribers.set(key, subscriber);
  if (!previous && state.ws?.readyState === WebSocket.OPEN && !state.closing) {
    try { subscriber.onOpen?.(); } catch { /* Isolate a joining listener too. */ }
  }
  connect(state);
  return () => {
    if (state.subscribers.get(key) !== subscriber) return;
    state.subscribers.delete(key);
    if (state.subscribers.size !== 0) return;
    if (state.retry) clearTimeout(state.retry);
    state.retry = null;
    if (state.ws && !state.closing) {
      state.closing = true;
      state.ws.close();
    }
  };
}
