import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const { planWorkflowPackageRunInputLocator } = await import(
  "@/lib/comfy/workflow-package-run-input-plan"
);
const { workflowPackageInputSelector } = await import(
  "@/lib/receipts/workflow-package-input-ref"
);

const RUN_ID = "12345678-1234-4abc-8def-1234567890ab";
const SHA256 = "a".repeat(64);

test("the pure planner derives one exact canonical Run-input locator", () => {
  const expected = {
    runId: RUN_ID,
    role: "source-image",
    ordinal: 2,
    sha256: SHA256,
    extension: "png",
    bindingId: "input:source-image:2",
    filename: `source-image-2-${SHA256}.png`,
    subfolder: `zerobandwidth-runs/${RUN_ID}`,
    relativePath: `zerobandwidth-runs/${RUN_ID}/source-image-2-${SHA256}.png`,
    locator: {
      filename: `source-image-2-${SHA256}.png`,
      subfolder: `zerobandwidth-runs/${RUN_ID}`,
      type: "input",
    },
    selector: `zerobandwidth-runs/${RUN_ID}/source-image-2-${SHA256}.png`,
  };

  const planned = planWorkflowPackageRunInputLocator({
    runId: RUN_ID,
    role: "source-image",
    ordinal: 2,
    sha256: SHA256,
    extension: ".png",
  });
  assert.deepEqual(planned, expected);
  assert.equal(planned.selector, workflowPackageInputSelector(planned.locator));
  assert.equal(planned.relativePath, planned.selector);
  assert.deepEqual(
    planWorkflowPackageRunInputLocator({
      runId: RUN_ID,
      role: "source-image",
      ordinal: 2,
      sha256: SHA256,
      extension: "png",
    }),
    expected,
  );
});

test("the planner rejects noncanonical identity and path components", () => {
  const valid = {
    runId: RUN_ID,
    role: "source-image",
    ordinal: 0,
    sha256: SHA256,
    extension: "png",
  };
  const cases = [
    ["runId", "12345678-1234-1abc-8def-1234567890ab", /canonical lowercase UUID v4/i],
    ["runId", "12345678-1234-4abc-1def-1234567890ab", /canonical lowercase UUID v4/i],
    ["runId", RUN_ID.toUpperCase(), /canonical lowercase UUID v4/i],
    ["runId", "../safe-but-not-a-run", /canonical lowercase UUID v4/i],
    ["role", "source--image", /lowercase kebab-case/i],
    ["role", "source/image", /lowercase kebab-case/i],
    ["role", "Source-Image", /lowercase kebab-case/i],
    ["ordinal", -1, /non-negative safe integer/i],
    ["ordinal", 0.5, /non-negative safe integer/i],
    ["ordinal", Number.MAX_SAFE_INTEGER + 1, /non-negative safe integer/i],
    ["sha256", "A".repeat(64), /lowercase and complete/i],
    ["sha256", "a".repeat(63), /lowercase and complete/i],
    ["extension", ".PNG", /lowercase alphanumeric/i],
    ["extension", "..png", /lowercase alphanumeric/i],
    ["extension", "tar.gz", /lowercase alphanumeric/i],
    ["extension", "abcdefghijklmn", /lowercase alphanumeric/i],
  ];

  for (const [field, value, expected] of cases) {
    assert.throws(
      () => planWorkflowPackageRunInputLocator({ ...valid, [field]: value }),
      expected,
      `${field}=${JSON.stringify(value)}`,
    );
  }
});

test("the planner has no server, Node, filesystem, database, clock, or random dependency", async () => {
  const implementation = await fs.readFile(
    new URL("../lib/comfy/workflow-package-run-input-plan.ts", import.meta.url),
    "utf8",
  );
  assert.deepEqual(
    implementation.match(/^import .*;$/gm),
    [
      'import { workflowPackageInputSelector } from "@/lib/receipts/workflow-package-input-ref";',
    ],
  );
  assert.doesNotMatch(
    implementation,
    /server-only|node:|\b(?:process|Buffer|Date|performance|randomUUID|cockpitDb)\b|Math\.random|\bfs\./,
  );
});
