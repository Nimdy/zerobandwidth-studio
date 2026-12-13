import { COMFY_EVENTS_TRANSPORT_VERSION } from "@/lib/comfy/events-url";

export const COMFY_URL = (
  process.env.COMFY_URL ?? "http://127.0.0.1:8188"
).replace(/\/$/, "");

/**
 * Fixed client id for all cockpit prompts. ComfyUI routes execution/progress
 * websocket events to the submitting client_id. One shared upstream connection
 * owns this id; cockpit listeners subscribe locally through comfy/events.
 */
// Migration occurs with the ledger idle. Untracked pre-fanout browser sockets
// retain the old id, so their delayed close cannot remove this registration.
export const COCKPIT_CLIENT_ID = `zerobandwidth-cockpit-events-v${COMFY_EVENTS_TRANSPORT_VERSION}`;
