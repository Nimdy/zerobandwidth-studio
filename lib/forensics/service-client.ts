import "server-only";
import { createHmac } from "node:crypto";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { lstat } from "node:fs/promises";
import { ForensicError, forensicRecord } from "./contracts";
import { canonicalForensicJson } from "./canonical";

export const FORENSIC_SERVICE_REQUEST_BYTES = 256 * 1024;
export const FORENSIC_SERVICE_RESPONSE_BYTES = 8 * 1024 * 1024;
export function forensicSocketPath(): string {
  const state = process.env.FORENSICS_STATE_DIR || path.join(os.homedir(), ".local", "state", "zerobandwidth", "forensics");
  const socket = process.env.FORENSICS_SOCKET || path.join(state, "service.sock");
  if (!path.isAbsolute(socket) || socket.includes("\0") || Buffer.byteLength(socket) > 103) {
    throw new ForensicError("Forensic socket configuration is invalid.", 503, "forensic-service-unavailable");
  }
  return socket;
}
/** The isolated F15 evaluation instance runs in a fence that denies every
 * AF_UNIX socket, so it reaches its own native instance through the loopback
 * bridge of the development evaluation harness, which verifies the native
 * peer. Accepted only with the evaluation marker, on loopback and on the
 * fence's fixed ports, never alongside a socket path, and only with the
 * session key that answers the bridge's per-connection challenge. */
export function forensicServiceBridge(): { readonly host: "127.0.0.1"; readonly port: number; readonly key: Buffer } | null {
  const configured = process.env.FORENSICS_SERVICE_BRIDGE;
  if (!configured) return null;
  const match = /^127\.0\.0\.1:(3719[1-4])$/.exec(configured);
  const key = process.env.FORENSICS_SERVICE_BRIDGE_KEY ?? "";
  if (!match || process.env.ZB_FORENSICS_EVALUATION !== "1" || process.env.FORENSICS_SOCKET || !/^[0-9a-f]{64}$/.test(key)) {
    throw new ForensicError("Forensic service bridge configuration is invalid.", 503, "forensic-service-unavailable");
  }
  return { host: "127.0.0.1", port: Number(match[1]), key: Buffer.from(key, "hex") };
}
/** Native codes that answer after the service may already have acted on the request: an unclassified service
 * exception and an oversized reply. Every other code is the service's own Refusal, raised before it takes the request. */
const UNCERTAIN_SERVICE_CODES: ReadonlySet<string> = new Set(["service-error", "response-limit"]);
/** The service answered this request with its own refusal (ok:false). Unlike a timeout, a lost socket or a malformed
 * reply, the request was received and answered. Its text is kept only when it is a short plain sentence that cannot
 * carry a path; the API-facing message stays generic. */
export class ForensicServiceRefusal extends ForensicError {
  readonly serviceCode: string;
  readonly serviceText: string | null;
  constructor(serviceCode: string, serviceMessage: string) {
    super("The forensic service refused this request.", 502, `forensic-service-${serviceCode.slice(0, 80)}`);
    this.name = "ForensicServiceRefusal";
    this.serviceCode = serviceCode.slice(0, 80);
    this.serviceText = /^[A-Za-z0-9 ,.;:()'_+=<>–—-]{1,300}$/.test(serviceMessage) ? serviceMessage : null;
  }
  /** A refusal the service raised before taking ownership of the request (a closed protocol code). */
  get definite(): boolean { return /^[a-z0-9-]{1,80}$/.test(this.serviceCode) && !UNCERTAIN_SERVICE_CODES.has(this.serviceCode); }
}
/** One bounded exchange over the private UDS (or the evaluation bridge). No HTTP fallback, retries, executable or path in
 * the protocol. Lost execute acknowledgement is reconciled using status only. */
export async function callForensicService(
  request: Readonly<Record<string, unknown>>,
  options: { readonly socketPath?: string; readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
): Promise<unknown> {
  const encoded = Buffer.from(`${canonicalForensicJson(request)}\n`, "utf8");
  if (encoded.byteLength > FORENSIC_SERVICE_REQUEST_BYTES) throw new ForensicError("Forensic service request exceeds its limit.");
  const bridge = options.socketPath ? null : forensicServiceBridge();
  const socketPath = bridge ? null : options.socketPath ?? forensicSocketPath();
  const timeoutMs = options.timeoutMs ?? 5000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new ForensicError("Invalid service request deadline.");
  if (socketPath) {
    const stat = await lstat(socketPath).catch(() => null);
    if (!stat?.isSocket() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
      throw new ForensicError("The private forensic service socket is unavailable or has unsafe ownership.", 503, "forensic-service-unavailable");
    }
  }
  return await new Promise<unknown>((resolve, reject) => {
    const socket = socketPath ? net.createConnection({ path: socketPath }) : net.createConnection({ host: bridge!.host, port: bridge!.port });
    const chunks: Buffer[] = [];
    // Bridge only: its one-line challenge precedes the reply and is answered before the request is sent.
    let challenge: Buffer | null = bridge ? Buffer.alloc(0) : null;
    let total = 0;
    let settled = false;
    const done = (error?: Error, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", aborted);
      socket.destroy();
      if (error) reject(error); else resolve(value);
    };
    const aborted = () => done(new ForensicError("Forensic service observation was cancelled.", 409, "forensic-request-aborted"));
    const timer = setTimeout(() => done(new ForensicError("Forensic service response timed out; its execution state is unknown.", 503, "forensic-service-timeout")), timeoutMs);
    timer.unref?.();
    socket.on("error", () => done(new ForensicError("Forensic service connection failed; its execution state is unknown.", 503, "forensic-service-unavailable")));
    socket.on("connect", () => {
      if (options.signal?.aborted) return aborted();
      if (!bridge) socket.end(encoded);
    });
    socket.on("data", (chunk: Buffer) => {
      if (challenge) {
        challenge = Buffer.concat([challenge, chunk]);
        const end = challenge.indexOf(10);
        if (end < 0) {
          if (challenge.byteLength > 128) done(new ForensicError("Forensic service bridge handshake failed.", 502, "forensic-service-protocol"));
          return;
        }
        const nonce = /^zb-bridge\/v1 ([0-9a-f]{64})$/.exec(challenge.subarray(0, end).toString("latin1"))?.[1];
        const rest = challenge.subarray(end + 1);
        challenge = null;
        if (!nonce || rest.byteLength) return done(new ForensicError("Forensic service bridge handshake failed.", 502, "forensic-service-protocol"));
        const mac = createHmac("sha256", bridge!.key).update(Buffer.from(nonce, "hex")).update(encoded).digest("hex");
        socket.end(Buffer.concat([Buffer.from(`${mac}\n`), encoded]));
        return;
      }
      total += chunk.byteLength;
      if (total > FORENSIC_SERVICE_RESPONSE_BYTES) {
        done(new ForensicError("Forensic service response exceeded its limit.", 502, "forensic-service-protocol"));
      } else chunks.push(chunk);
    });
    socket.on("end", () => {
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
        if (!text.endsWith("\n") || text.slice(0, -1).includes("\n")) throw new Error("Expected exactly one protocol line.");
        const value: unknown = JSON.parse(text);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid response.");
        const envelope = value as Record<string, unknown>;
        if (envelope.version !== 1 || typeof envelope.ok !== "boolean") throw new Error("Unsupported service protocol.");
        if (envelope.ok) {
          forensicRecord(envelope, ["version", "ok", "result"], "Service response");
          done(undefined, envelope.result);
        } else {
          forensicRecord(envelope, ["version", "ok", "error"], "Service error response");
          const error = forensicRecord(envelope.error, ["code", "message"], "Service error");
          if (typeof error.code !== "string" || typeof error.message !== "string" || error.message.length > 2000) throw new Error("Invalid service error.");
          // Do not expose parser stderr or filesystem paths to API callers (ForensicServiceRefusal keeps its message generic).
          done(new ForensicServiceRefusal(error.code, error.message));
        }
      } catch (error) { done(error instanceof ForensicError ? error : new ForensicError("Invalid forensic service response.", 502, "forensic-service-protocol")); }
    });
    socket.on("close", () => { if (!settled) done(new ForensicError("Forensic service closed without a complete response.", 503, "forensic-service-unavailable")); });
    options.signal?.addEventListener("abort", aborted, { once: true });
    if (options.signal?.aborted) aborted();
  });
}

export async function forensicServiceHealthy(): Promise<boolean> {
  try {
    const value = await callForensicService({ version: 1, action: "registry" }, { timeoutMs: 1500 });
    return !!value && typeof value === "object" && !Array.isArray(value)
      && (value as Record<string, unknown>).protocol === "forensics-service/v1";
  } catch { return false; }
}
