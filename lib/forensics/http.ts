import "server-only";
import { judgeBrowserRequest, type BrowserRefusalCode } from "@/lib/server/browser-origin";

/** Forensic mutations accept bounded data, never executable or storage paths. */
export class ForensicHttpError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

/** The shared refusals in this boundary's own words, which are unchanged. */
const FORENSIC_ORIGIN_WORDS: Readonly<Record<Exclude<BrowserRefusalCode, "media-type">, string>> = {
  "cross-site": "Cross-site forensic mutations are refused.",
  "same-site": "Cross-site forensic mutations are refused.",
  "unknown-site": "Cross-site forensic mutations are refused.",
  "origin-null": "Invalid request origin.",
  "origin-invalid": "Invalid request origin.",
  "host-invalid": "Invalid request host.",
  "host-not-allowed": "Invalid request host.",
  "cross-origin": "Cross-origin forensic mutations are refused.",
};

/**
 * The shared browser-origin rule (lib/server/browser-origin.ts), applied as a
 * mutation whatever the method, so it is never weaker than it was: same-site
 * pages and DNS-rebound names are now refused too. Next constructs request.url
 * with its listening address while the SSH tunnel preserves the browser's Host
 * (3001), so Host is the browser's half of the comparison; X-Forwarded-* is
 * never trusted to broaden it. The body's type is left to each forensic route,
 * which requires its own type from every client, browser or not.
 */
export function assertForensicMutationOrigin(request: Request): void {
  const verdict = judgeBrowserRequest(request, { unsafe: true, bodyTypes: null });
  if (!verdict.ok) {
    throw new ForensicHttpError(verdict.code === "media-type" ? "Forensic request refused." : FORENSIC_ORIGIN_WORDS[verdict.code], 403);
  }
}

export async function readForensicJson(request: Request, maxBytes = 32 * 1024): Promise<Record<string, unknown>> {
  assertForensicMutationOrigin(request);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json") {
    throw new ForensicHttpError("Send application/json.", 415);
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    throw new ForensicHttpError("Request body exceeds the JSON limit.", 413);
  }
  if (!request.body) throw new ForensicHttpError("Request body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new ForensicHttpError("Request body exceeds the JSON limit.", 413);
      }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch { throw new ForensicHttpError("Request body is not valid UTF-8 JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ForensicHttpError("A JSON object is required.");
  }
  return value as Record<string, unknown>;
}

export function assertForensicKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new ForensicHttpError(`Unsupported fields: ${unknown.join(", ")}.`);
}

export function forensicText(value: unknown, name: string, max = 200, optional = false): string {
  if (optional && value === undefined) return "";
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0")) {
    throw new ForensicHttpError(`${name} must be nonempty text of at most ${max} characters.`);
  }
  return value;
}

export function forensicId(value: unknown): string {
  const id = forensicText(value, "Identifier", 80);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new ForensicHttpError("Invalid forensic identifier.");
  return id;
}

export function forensicJson(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

export function forensicError(error: unknown): Response {
  const typed = error as { status?: unknown; message?: unknown } | null;
  const status = typeof typed?.status === "number" && typed.status >= 400 && typed.status <= 599 ? typed.status : 500;
  // Internal diagnostics can contain private host paths; return only classified messages.
  return forensicJson({ error: status === 500 ? "The forensic operation failed. Inspect the recorded attempt or server log." :
    typeof typed?.message === "string" ? typed.message : "Forensic request refused." }, status);
}
