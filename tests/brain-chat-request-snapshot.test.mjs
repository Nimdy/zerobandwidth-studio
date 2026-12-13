/**
 * THE 4B RECEIVES EXACTLY WHAT IT RECEIVED BEFORE THE ROLES (2026-09-24). The
 * brain client gained a planner, a reader and a critic role (design §3.6), and
 * the chat path -- the Advisor, suggestions, every writers'-room pass on the
 * 4B -- was required to stay byte-identical. These bodies were captured from
 * the client at 29633597, before the roles existed, and are pinned here whole:
 * the requests in order, each path, method and body, for a JSON call, a plain
 * call and the piped stream. A `chat_template_kwargs`, a renamed `model` or a
 * reordered key is a different request to the 4B and fails this.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://chat.test";
const seen = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  seen.push(`${init.method ?? "GET"} ${u.origin}${u.pathname} ${init.body ?? ""}`);
  if (u.pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 }, total_slots: 4, model_path: "/m/Qwen3-4B-Instruct-2507-Q4_K_M.gguf" });
  if (u.pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
  if (u.pathname === "/v1/chat/completions") {
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  }
  throw new Error(`unexpected fetch ${u}`);
};

const { brainChat, brainChatStream } = await import("@/lib/brain/client");
const messages = [{ role: "system", content: "You are the DP" }, { role: "user", content: "scene 1" }];

test("the chat path sends the same requests, in the same order, with the same bytes", async () => {
  assert.equal(await brainChat(messages, { json: true, maxTokens: 50, temperature: 0.4, timeoutMs: 1_000 }), "ok");
  assert.equal(await brainChat(messages), "ok");
  await (await brainChatStream(messages, { maxTokens: 70 })).text();
  assert.deepEqual(seen, [
    "GET http://chat.test/props ",
    "POST http://chat.test/tokenize {\"content\":\"You are the DP\\nscene 1\"}",
    "POST http://chat.test/v1/chat/completions {\"model\":\"cockpit-brain\",\"messages\":[{\"role\":\"system\",\"content\":\"You are the DP\"},{\"role\":\"user\",\"content\":\"scene 1\"}],\"max_tokens\":50,\"temperature\":0.4,\"stream\":true,\"response_format\":{\"type\":\"json_object\"}}",
    "POST http://chat.test/tokenize {\"content\":\"You are the DP\\nscene 1\"}",
    "POST http://chat.test/v1/chat/completions {\"model\":\"cockpit-brain\",\"messages\":[{\"role\":\"system\",\"content\":\"You are the DP\"},{\"role\":\"user\",\"content\":\"scene 1\"}],\"max_tokens\":600,\"temperature\":0.7,\"stream\":true}",
    "POST http://chat.test/tokenize {\"content\":\"You are the DP\\nscene 1\"}",
    "POST http://chat.test/v1/chat/completions {\"model\":\"cockpit-brain\",\"messages\":[{\"role\":\"system\",\"content\":\"You are the DP\"},{\"role\":\"user\",\"content\":\"scene 1\"}],\"max_tokens\":70,\"temperature\":0.7,\"stream\":true}",
  ]);
});

test("a chat caller that asks for thinking still sends the 4B nothing new", async () => {
  seen.length = 0;
  /* `thinking` is a planner switch; the 4B instruct model has no thinking mode and is never sent one. */
  await brainChat(messages, { maxTokens: 50, thinking: false });
  assert.deepEqual(seen.filter((line) => line.includes("/v1/chat/completions")), [
    "POST http://chat.test/v1/chat/completions {\"model\":\"cockpit-brain\",\"messages\":[{\"role\":\"system\",\"content\":\"You are the DP\"},{\"role\":\"user\",\"content\":\"scene 1\"}],\"max_tokens\":50,\"temperature\":0.7,\"stream\":true}",
  ]);
});

test("timing observations add no request fields and leave both chat and piped-stream bytes pinned", async () => {
  seen.length = 0;
  const heard = [];
  const onTiming = (timing) => { heard.push(timing); throw new Error("an observer cannot break the answer"); };
  assert.equal(await brainChat(messages, { maxTokens: 50, onTiming }), "ok");
  await (await brainChatStream(messages, { maxTokens: 70, onTiming })).text();
  assert.deepEqual(seen, [
    "POST http://chat.test/tokenize {\"content\":\"You are the DP\\nscene 1\"}",
    "POST http://chat.test/v1/chat/completions {\"model\":\"cockpit-brain\",\"messages\":[{\"role\":\"system\",\"content\":\"You are the DP\"},{\"role\":\"user\",\"content\":\"scene 1\"}],\"max_tokens\":50,\"temperature\":0.7,\"stream\":true}",
    "POST http://chat.test/tokenize {\"content\":\"You are the DP\\nscene 1\"}",
    "POST http://chat.test/v1/chat/completions {\"model\":\"cockpit-brain\",\"messages\":[{\"role\":\"system\",\"content\":\"You are the DP\"},{\"role\":\"user\",\"content\":\"scene 1\"}],\"max_tokens\":70,\"temperature\":0.7,\"stream\":true}",
  ]);
  assert.equal(heard.length, 8, "four timing phases on each existing client entry point");
  for (const timing of heard) {
    assert.equal(Object.keys(timing).length, 1);
    assert.ok(Number.isFinite(Object.values(timing)[0]) && Object.values(timing)[0] >= 0);
  }
});

test("an explicit JSON schema reaches the existing streamed completion without requiring plain JSON mode", async () => {
  const schema = {
    type: "object",
    properties: {
      characters: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 },
      locations: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 },
    },
    required: ["characters", "locations"],
    additionalProperties: false,
  };
  const originalSchema = structuredClone(schema);
  seen.length = 0;
  for (const options of [{}, { json: true }, { json: false }]) {
    assert.equal(await brainChat(messages, { ...options, jsonSchema: schema, maxTokens: 50, temperature: 0.4 }), "ok");
  }
  const bodies = seen.filter(line => line.includes("/v1/chat/completions "))
    .map(line => JSON.parse(line.slice(line.indexOf(" {") + 1)));
  assert.equal(bodies.length, 3);
  for (const body of bodies) {
    assert.deepEqual(body, {
      model: "cockpit-brain", messages, max_tokens: 50, temperature: 0.4, stream: true,
      response_format: { type: "json_object", schema: originalSchema },
    });
  }
  assert.deepEqual(schema, originalSchema, "sending a schema preserves the caller's exact constraints");
});
