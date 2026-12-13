/**
 * THE BROWSER PROBE'S WRITE GUARD (editor acceptance, zs#2, 2026-11-23).
 *
 * An automated browser on the artist's live app must never write, and nothing automated may ever press a master's
 * Approve/Reject: the edit-sequence route records any `export-verdict` body as the human's own verdict (its actor is
 * fixed as "human" there), so an agent's click would be filed as the artist's.
 *
 * One decision for every request the probe can intercept:
 * - GET, HEAD and OPTIONS continue (OPTIONS is a CORS preflight; it carries no body and changes nothing);
 * - a body that names `export-verdict` is refused in EVERY mode, sandbox included;
 * - any other method is refused unless the caller is a sandbox run that explicitly allows writes, and a sandbox run
 *   may not point at the owner's live ports (3000, or 3001 through the studio:dgx tunnel).
 */
export const LIVE_PORTS = Object.freeze(["3000", "3001"]);
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Whether a probe configuration may allow writes at all: only a sandbox, never the live app's ports. */
export function writesPermitted({ mode, base, allowWrites }) {
  if (!allowWrites) return false;
  if (mode !== "sandbox") return false;
  let port;
  try { port = new URL(base).port || "80"; } catch { return false; }
  return !LIVE_PORTS.includes(port);
}

/**
 * `{ action: "continue" }` or `{ action: "abort", reason }` for one request.
 * `options.writes` is the result of `writesPermitted` for the run.
 */
export function guardDecision(request, options = {}) {
  const method = String(request?.method ?? "GET").toUpperCase();
  const body = typeof request?.postData === "string" ? request.postData : "";
  if (/export-verdict/i.test(body) || /export-verdict/i.test(String(request?.url ?? "")))
    return { action: "abort", reason: "an export verdict is the artist's own press; no automated run may send one" };
  if (READS.has(method)) return { action: "continue" };
  if (options.writes === true) return { action: "continue" };
  return { action: "abort", reason: `${method} is a write; this run is read-only` };
}

/** CDP Fetch patterns: every resource type that can carry a write. Media, images, fonts, scripts and styles are always GET. */
export const GUARDED_RESOURCE_TYPES = Object.freeze(["Document", "XHR", "Fetch", "Ping", "EventSource", "Other", "Manifest", "Prefetch", "CSPViolationReport", "SignedExchange", "Preflight", "TextTrack"]);
