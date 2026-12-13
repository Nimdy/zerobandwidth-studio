/** Client-safe migration version: changing it refreshes every mounted consumer. */
export const COMFY_EVENTS_TRANSPORT_VERSION = "2";
export const COMFY_EVENTS_URL = `/api/comfy/events?transport=${COMFY_EVENTS_TRANSPORT_VERSION}`;
