import { assertAgentAuthorized } from "./auth";
import { AgentError, agentErrorBody } from "./errors";

export async function handleAgentRequest(
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  try {
    assertAgentAuthorized(request);
    return await run();
  } catch (error) {
    if (error instanceof AgentError) {
      return Response.json(agentErrorBody(error), { status: error.status });
    }
    return Response.json(
      agentErrorBody(new AgentError("UNAVAILABLE", "The agent request could not be completed.")),
      { status: 503 },
    );
  }
}

export function jsonOk(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export async function readAgentJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) {
    throw new AgentError("INVALID_REQUEST", "Request must be a JSON object.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AgentError("INVALID_REQUEST", "Request must be JSON.");
  }
}
