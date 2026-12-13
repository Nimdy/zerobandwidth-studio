import { test } from "node:test";
import assert from "node:assert/strict";

import { promoteToInput } from "@/lib/comfy/comfy-io";

test("promoteToInput preserves an existing input reference without copying or renaming it", async () => {
  assert.equal(
    await promoteToInput({ filename: "2.png", subfolder: "", type: "input" }),
    "2.png",
  );
  assert.equal(
    await promoteToInput({ filename: "face.png", subfolder: "uploads/canary", type: "input" }),
    "uploads/canary/face.png",
  );
});

test("promoteToInput sanitizes an input reference before returning its LoadImage name", async () => {
  assert.equal(
    await promoteToInput({
      filename: "nested/face.png",
      subfolder: "uploads/../canary",
      type: "input",
    }),
    "uploads/canary/face.png",
  );
});
