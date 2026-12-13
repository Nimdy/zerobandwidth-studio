import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildLtxReference } from "@/lib/comfy/ltx-reference-lane";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { verifyAcceptedLtxI2vHistoryParity } from "@/lib/comfy/ltx-i2v-accepted-history-parity";

/**
 * Fixture is the LTX 2.5 lane, because that is what settlement actually verifies.
 *
 * It used to compile templates/ltx25-i2v.json with the four 2.3 bindings — so this
 * test stayed green while the production path rejected every real 2.5 receipt
 * with "source-mismatch" and sealed successful clips as execution failures. A
 * verifier fixture built from the package that is no longer rendered proves
 * nothing about the package that is.
 */
const rawSource = readFileSync(new URL("../templates/ltx25-i2v.json", import.meta.url), "utf8");
const source = JSON.parse(rawSource);
const promptId = "accepted-history-parity";
const compilation = buildLtxReference(
  source,
  sha256Hex(rawSource),
  {
    prompt: "The exact accepted prompt.",
    negativePrompt: "",
    referenceImageName: "reference/source.png",
    seed: 42,
    outputPrefix: "video/reference/accepted",
  },
  { width: 960, height: 512, fps: 24, durationSeconds: 6 },
);

function historyFor(workflow) {
  return {
    [promptId]: {
      prompt: [1, promptId, workflow, { client_id: "cockpit" }, ["1001"]],
      outputs: {},
      status: { status_str: "success", completed: true, messages: [] },
    },
  };
}

test("terminal parity verifies the executed graph from accepted evidence without current source bytes", () => {
  const result = verifyAcceptedLtxI2vHistoryParity({
    preparedReceipt: compilation.receipt,
    acceptedWorkflow: compilation.workflow,
    durableCandidate: compilation.workflow,
    history: historyFor(compilation.workflow),
    promptId,
    checkedAt: "2026-07-13T22:00:00.000Z",
    packageId: "ltx25-i2v",
  });

  assert.equal(result.status, "verified");
  assert.equal(result.ok, true);
  assert.deepEqual(result.executedWorkflow, compilation.workflow);
  assert.equal(result.hashes.currentSourceSha256, null);
  assert.equal(result.hashes.preparedSourceSha256, compilation.receipt.sourceSha256);
  assert.equal(result.hashes.executedGraphSha256, compilation.receipt.submittedGraphSha256);
});

/**
 * The fifth handshake.
 *
 * This verifier pinned the i2v raw SHA and a fixed 9+2 slot table, so an
 * `ltx25-ingredients` Run that ComfyUI executed PERFECTLY parsed as null and
 * settled as "source-mismatch" — a status deliberately outside the retryable
 * hold set, which sealed the clip as an immutable execution failure. The other
 * four instances of the same class are in `1861e7a`.
 */
const ingredientsRaw = readFileSync(
  new URL("../templates/ltx25-ingredients.json", import.meta.url),
  "utf8",
);
const ingredientsCompilation = buildLtxReference(
  JSON.parse(ingredientsRaw),
  sha256Hex(ingredientsRaw),
  {
    prompt: "Reference sheet: one panel. Generated video: she turns.",
    negativePrompt: "worst quality",
    referenceImageName: "reference/start.png",
    referenceSheetName: "reference/sheet.png",
    seed: 7,
    outputPrefix: "video/reference/ingredients",
  },
  { width: 768, height: 448, fps: 24, durationSeconds: 5 },
  undefined,
  "ltx25-ingredients",
);

test("terminal parity verifies an ltx25-ingredients Run against ITS package, not the sovereign one", () => {
  const result = verifyAcceptedLtxI2vHistoryParity({
    preparedReceipt: ingredientsCompilation.receipt,
    acceptedWorkflow: ingredientsCompilation.workflow,
    durableCandidate: ingredientsCompilation.workflow,
    history: historyFor(ingredientsCompilation.workflow),
    promptId,
    checkedAt: "2026-08-16T22:00:00.000Z",
    packageId: "ltx25-ingredients",
  });

  assert.equal(result.status, "verified", result.message);
  assert.equal(result.ok, true);
  // The sheet is a real bound slot on this package and must survive the round
  // trip — it is the input that carries identity.
  assert.ok(
    ingredientsCompilation.receipt.slots.some((slot) => slot.name === "referenceSheet"),
    "the ingredients receipt must bind referenceSheet",
  );
});

test("an ingredients receipt checked against the sovereign package is still rejected", () => {
  // Parameterising must not become "accept anything". Admitted intent decides,
  // and a receipt from a different package must not verify against this one.
  const result = verifyAcceptedLtxI2vHistoryParity({
    preparedReceipt: ingredientsCompilation.receipt,
    acceptedWorkflow: ingredientsCompilation.workflow,
    history: historyFor(ingredientsCompilation.workflow),
    promptId,
    checkedAt: "2026-08-16T22:00:00.000Z",
    packageId: "ltx25-i2v",
  });
  assert.equal(result.status, "source-mismatch");
  assert.equal(result.ok, false);
});
