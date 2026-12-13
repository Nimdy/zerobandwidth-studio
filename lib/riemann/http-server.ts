import "server-only";
import { randomUUID } from "node:crypto";

import { JcsError, parseJcsText, type JcsObject } from "./jcs";
import {
  RIEMANN_API_VERSION,
  RiemannContractError,
  httpStatusFor,
  isIdempotencyKey,
  toRiemannError,
  type RiemannError,
} from "./contracts";
import { API_EVENT_PAGE_MAX, API_JSON_BODY_MAX, API_PAGE_MAX } from "./limits";

/**
 * Riemann HTTP conventions (docs/riemann/06-api-and-data-contracts.md §3): every JSON response carries
 * `apiVersion` and `requestId` and `Cache-Control: no-store`; an error is `{apiVersion, requestId, error}` with the
 * contract status; a mutation body is at most 64 KiB of strict JSON (duplicate keys, nonfinite numbers and unknown
 * fields refused) carrying `apiVersion`. Messages are fixed sentences; no host path, stderr or secret is echoed.
 */

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;

export function riemannJson(body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json({ apiVersion: RIEMANN_API_VERSION, requestId: randomUUID(), ...body }, { status, headers: { ...HEADERS, ...headers } });
}

export function riemannErrorResponse(error: unknown): Response {
  let body: RiemannError;
  if (error instanceof RiemannContractError) body = toRiemannError(error);
  else {
    // Never echo an unclassified exception: it may carry a path or a child's output.
    console.error("[riemann-api]", error);
    body = { code: "RESOURCE_UNAVAILABLE", message: "The Riemann service could not complete this request.", retryable: false, retryAfterMs: null, stage: null, details: {} };
  }
  const status = error instanceof RiemannContractError ? httpStatusFor(error.code) : 503;
  return riemannJson({ error: body }, status);
}

/** Read and strictly parse a bounded JSON mutation body. The declared length is checked before any byte is read. */
export async function readRiemannJson(request: Request, allowed: readonly string[]): Promise<JcsObject> {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new RiemannContractError("CONTENT_TYPE_UNSUPPORTED", "Send the request body as application/json.");
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > API_JSON_BODY_MAX)) {
    throw new RiemannContractError("BODY_LIMIT", `The JSON body exceeds ${API_JSON_BODY_MAX} bytes.`);
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > API_JSON_BODY_MAX) throw new RiemannContractError("BODY_LIMIT", `The JSON body exceeds ${API_JSON_BODY_MAX} bytes.`);
  let value: unknown;
  try {
    value = parseJcsText(text, { maxDepth: 8 });
  } catch (error) {
    throw new RiemannContractError("INVALID_JSON", error instanceof JcsError && error.reason === "duplicate_key"
      ? "The JSON body repeats a member name." : "The body is not strict JSON.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RiemannContractError("INVALID_JSON", "The body must be a JSON object.");
  const body = value as JcsObject;
  for (const key of Object.keys(body)) {
    if (key !== "apiVersion" && !allowed.includes(key)) throw new RiemannContractError("UNKNOWN_FIELD", `Unknown field "${key.slice(0, 64)}".`, { field: key.slice(0, 64) });
  }
  if (body.apiVersion !== RIEMANN_API_VERSION) throw new RiemannContractError("SPEC_INVALID", `apiVersion must be "${RIEMANN_API_VERSION}".`);
  return body;
}

export function requireIdempotencyKey(request: Request): string {
  const key = request.headers.get("idempotency-key");
  if (!isIdempotencyKey(key)) throw new RiemannContractError("SPEC_INVALID", "An Idempotency-Key header of 16 to 128 printable ASCII characters is required.");
  return key;
}

/** Reject members of a nested object that are not allowed. */
export function assertOnlyFields(value: unknown, allowed: readonly string[], label: string): JcsObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RiemannContractError("SPEC_INVALID", `${label} must be an object.`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new RiemannContractError("UNKNOWN_FIELD", `Unknown field "${label}.${key.slice(0, 64)}".`, { field: `${label}.${key.slice(0, 64)}` });
  }
  return value as JcsObject;
}

/** An Idempotency-Key the route honours when sent: null when absent, refused when malformed. */
export function optionalIdempotencyKey(request: Request): string | null {
  if (!request.headers.has("idempotency-key")) return null;
  return requireIdempotencyKey(request);
}

/** `?limit=` as 1..100 (`API_PAGE_MAX`), or undefined for the default page. Above the maximum is refused, never clamped. */
export function pageLimit(url: URL): number | undefined {
  const limit = url.searchParams.get("limit");
  if (limit === null) return undefined;
  if (!/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > API_PAGE_MAX) throw new RiemannContractError("SPEC_INVALID", `limit must be 1 to ${API_PAGE_MAX}.`);
  return Number(limit);
}

/**
 * A run's event or trial page size, `?limit=` as 1..200 (`API_EVENT_PAGE_MAX`; the Lab reads 200 at a time), or the
 * maximum when absent. Above the maximum is refused, never clamped (2026-12-02: these routes and runs/provenance used
 * to accept up to 999 and cap it silently downstream).
 */
export function eventPageLimit(url: URL): number {
  const limit = url.searchParams.get("limit");
  if (limit === null) return API_EVENT_PAGE_MAX;
  if (!/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > API_EVENT_PAGE_MAX) throw new RiemannContractError("SPEC_INVALID", `limit must be 1 to ${API_EVENT_PAGE_MAX}.`);
  return Number(limit);
}
