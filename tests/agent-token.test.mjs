import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as capabilities from "@/app/api/agent/capabilities/route";
import * as generateImage from "@/app/api/agent/generate-image/route";

const TOKEN = "test-agent-token-not-a-secret-for-production";

describe("agent token gate", { concurrency: false }, () => {
  test("missing and invalid tokens are refused when AI_STUDIO_AGENT_TOKEN is set", async () => {
    const previous = process.env.AI_STUDIO_AGENT_TOKEN;
    process.env.AI_STUDIO_AGENT_TOKEN = TOKEN;
    try {
      const missing = await capabilities.GET(new Request("http://127.0.0.1/api/agent/capabilities"));
      assert.equal(missing.status, 401);
      assert.equal((await missing.json()).code, "UNAUTHORIZED");

      const invalid = await generateImage.POST(
        new Request("http://127.0.0.1/api/agent/generate-image", {
          method: "POST",
          headers: { authorization: "Bearer wrong", "content-type": "application/json" },
          body: JSON.stringify({ prompt: "A red cube on a black background." }),
        }),
      );
      assert.equal(invalid.status, 401);
      assert.equal((await invalid.json()).retryable, false);

      const valid = await capabilities.GET(
        new Request("http://127.0.0.1/api/agent/capabilities", {
          headers: { authorization: `Bearer ${TOKEN}` },
        }),
      );
      assert.equal(valid.status, 200);
      const body = await valid.json();
      assert.equal(body.generation.image, true);
      assert.doesNotMatch(JSON.stringify(body), new RegExp(TOKEN));
    } finally {
      if (previous === undefined) delete process.env.AI_STUDIO_AGENT_TOKEN;
      else process.env.AI_STUDIO_AGENT_TOKEN = previous;
    }
  });
});
