import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activeClipPatch } from "@/lib/projects/clip-provenance";
import { ref } from "./helpers.mjs";

test("batch rollback restores the clip, its Run provenance, and output together", () => {
  const originalClip = ref("original.mp4", "video/original");
  const batchServer = readFileSync(
    new URL("../lib/projects/render-batch-server.ts", import.meta.url),
    "utf8",
  );

  assert.match(
    batchServer,
    /activeClipPatch\(originalClip, originalClipRunId\)/,
    "the regression rollback must use the tested atomic active-clip patch",
  );

  assert.deepEqual(activeClipPatch(originalClip, "original-run"), {
    clip: originalClip,
    clipRunId: "original-run",
    output: originalClip,
  });
});

test("an unreceipted active take explicitly clears clip Run provenance", () => {
  const effectClip = ref("effect.mp4", "video/effects");

  assert.deepEqual(activeClipPatch(effectClip, undefined), {
    clip: effectClip,
    clipRunId: null,
    output: effectClip,
  });
});
