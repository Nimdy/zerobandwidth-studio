/** Loopback HTTP client for the AI Studio agent API. No Comfy, no mode switch. */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

export function resolveStudioConfig(env = process.env) {
  const raw = typeof env.AI_STUDIO_URL === "string" ? env.AI_STUDIO_URL.trim() : "";
  if (!raw) {
    throw structured("UNAVAILABLE", "AI_STUDIO_URL is not set.");
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw structured("UNAVAILABLE", "AI_STUDIO_URL is not a valid URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !LOOPBACK.has(parsed.hostname)) {
    throw structured(
      "UNAVAILABLE",
      "AI_STUDIO_URL must be a loopback HTTP URL. Use an SSH tunnel for a remote Studio.",
    );
  }
  const token = typeof env.AI_STUDIO_AGENT_TOKEN === "string" ? env.AI_STUDIO_AGENT_TOKEN.trim() : "";
  return { baseUrl: `${parsed.protocol}//${parsed.host}`, token: token.length > 0 ? token : null };
}

function structured(code, error, extra = {}) {
  const err = new Error(error);
  err.code = code;
  err.retryable = extra.retryable === true;
  err.retryAfterMs = extra.retryAfterMs ?? null;
  return err;
}

function headers(config, json) {
  const out = { accept: "application/json", "x-zb-caller": "dsh" };
  if (config.token) out.authorization = `Bearer ${config.token}`;
  if (json) out["content-type"] = "application/json";
  return out;
}

export async function agentJson(config, method, path, body) {
  const response = await fetch(`${config.baseUrl}${path}`, {
    method,
    headers: headers(config, body !== undefined),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text, code: "UNAVAILABLE", retryable: false, retryAfterMs: null };
    }
  }
  if (!response.ok) {
    const code = typeof parsed?.code === "string" ? parsed.code : "UNAVAILABLE";
    throw structured(code, typeof parsed?.error === "string" ? parsed.error : `AI Studio HTTP ${response.status}`, {
      retryable: parsed?.retryable === true,
      retryAfterMs: typeof parsed?.retryAfterMs === "number" ? parsed.retryAfterMs : null,
    });
  }
  return parsed;
}

export function generateImageBody(args) {
  const body = { prompt: args.prompt };
  if (args.seed !== undefined) body.seed = args.seed;
  if (args.aspect !== undefined) body.aspect = args.aspect;
  return body;
}
