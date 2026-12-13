import { test } from "node:test";
import assert from "node:assert/strict";

import { cancelPromptWithRequest } from "@/lib/comfy/cancel";

const PROMPT_ID = "177caad1-c545-4488-91ac-93be0eb30580";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("cancelPrompt uses ComfyUI's atomic targeted job cancellation", async (t) => {
  const calls = [];
  const request = t.mock.fn(async (path, init) => {
    calls.push({ path, init });
    return jsonResponse({ cancelled: true });
  });

  await cancelPromptWithRequest(PROMPT_ID, request);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/jobs/${PROMPT_ID}/cancel`);
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.body, undefined);
  assert.doesNotMatch(calls[0].path, /\/queue$|\/interrupt$/);
});

test("cancelPrompt treats an unknown or terminal job as a handled targeted no-op", async (t) => {
  const calls = [];
  const request = t.mock.fn(async (path, init) => {
    calls.push({ path, init });
    return jsonResponse({ cancelled: false });
  });

  await cancelPromptWithRequest(PROMPT_ID, request);

  assert.deepEqual(calls.map((call) => call.path), [
    `/api/jobs/${PROMPT_ID}/cancel`,
  ]);
});

for (const unavailableStatus of [404, 405]) {
  test(`cancelPrompt falls back to targeted pending dequeue when job cancellation returns ${unavailableStatus}`, async (t) => {
    const calls = [];
    const request = t.mock.fn(async (path, init) => {
      const call = { path, init };
      calls.push(call);
      if (calls.length === 1) {
        return jsonResponse({ error: "route unavailable" }, unavailableStatus);
      }
      return new Response(null, { status: 200 });
    });

    await cancelPromptWithRequest(PROMPT_ID, request);

    assert.equal(calls.length, 2);
    assert.equal(calls[0].path, `/api/jobs/${PROMPT_ID}/cancel`);
    assert.equal(calls[0].init?.method, "POST");
    assert.equal(calls[1].path, "/queue");
    assert.equal(calls[1].init?.method, "POST");
    assert.deepEqual(JSON.parse(calls[1].init?.body), { delete: [PROMPT_ID] });
    assert.equal(
      calls.some((call) => /\/interrupt$/.test(call.path)),
      false,
      "the compatibility path must never globally interrupt a successor prompt",
    );
  });
}

test("cancelPrompt does not issue a second request after ambiguous targeted transport", async (t) => {
  const calls = [];
  const request = t.mock.fn(async (path, init) => {
    calls.push({ path, init });
    throw new TypeError("response socket closed after request acceptance");
  });

  await cancelPromptWithRequest(PROMPT_ID, request);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/jobs/${PROMPT_ID}/cancel`);
  assert.equal(
    calls.some((call) => /\/queue$|\/interrupt$/.test(call.path)),
    false,
    "an ambiguous targeted request may already have cancelled; do not follow it with another action",
  );
});
