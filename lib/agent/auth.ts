import { AgentError } from "./errors";

export const AGENT_CALLERS = ["dsh", "ui", "jarvis", "cli"] as const;
export type AgentCaller = (typeof AGENT_CALLERS)[number];

export function agentTokenFromEnv(): string | null {
  const token = process.env.AI_STUDIO_AGENT_TOKEN;
  if (typeof token !== "string") return null;
  const trimmed = token.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * When AI_STUDIO_AGENT_TOKEN is set, every /api/agent request must present it.
 * When unset, same-host proof is allowed. Caller provenance is not authorization.
 */
export function assertAgentAuthorized(request: Request): void {
  const expected = agentTokenFromEnv();
  if (!expected) return;
  const presented = bearerToken(request);
  if (!presented) {
    throw new AgentError("UNAUTHORIZED", "Missing agent token.", { status: 401 });
  }
  if (presented !== expected) {
    throw new AgentError("UNAUTHORIZED", "Invalid agent token.", { status: 401 });
  }
}

export function agentCallerFromRequest(request: Request): AgentCaller {
  const raw = request.headers.get("x-zb-caller");
  if (raw && (AGENT_CALLERS as readonly string[]).includes(raw)) {
    return raw as AgentCaller;
  }
  return "dsh";
}
