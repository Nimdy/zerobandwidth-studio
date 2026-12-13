import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { renderItem } from "@/lib/api-client";
import { itemRenderEvidence } from "@/lib/projects/item-render-evidence";

const ITEM = {
  id: "item-1",
  type: "prop",
  name: "Silver orb",
  description: "a weathered silver orb",
  image: null,
  promptId: "run-1",
  lastRenderRunId: "run-1",
  imageRunId: null,
  renderError: null,
  createdAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
};

const RUN = {
  id: "run-1",
  status: "queued",
  promptId: "run-1",
  packageId: "z-image-turbo",
  revisionId: "sha256:exact",
  recipeId: "item-reference",
  recipeVersion: "1",
  bindings: [{ slotId: "prompt", value: ITEM.description }],
  error: null,
  createdAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  receiptPath: "/runs/run-1",
};

test("renderItem preserves the exact item Workflow Package projection", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(input, "/api/items/item-1/render");
    assert.equal(init?.method, "POST");
    return Response.json(
      {
        phase: "queued",
        item: ITEM,
        run: RUN,
        runId: RUN.id,
        error: null,
      },
      { status: 202 },
    );
  };

  try {
    const projection = await renderItem(ITEM.id);
    assert.equal(projection.item?.id, ITEM.id);
    assert.equal(projection.runId, RUN.id);
    assert.equal(projection.run?.receiptPath, RUN.receiptPath);
    assert.deepEqual(projection.run?.bindings, RUN.bindings);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("item image provenance stays distinct from the most recent Run", () => {
  const generated = itemRenderEvidence(
    {
      ...ITEM,
      image: { filename: "orb.png", subfolder: "item-library/item-1", type: "output" },
      promptId: null,
      imageRunId: "run-that-made-current-image",
      lastRenderRunId: "run-latest-attempt",
    },
    { id: "run-latest-attempt", receiptPath: "/runs/run-latest-attempt" },
  );
  assert.deepEqual(generated, {
    provenance: "generated",
    provenanceLabel: "Generated reference",
    imageRunId: "run-that-made-current-image",
    lastRunId: "run-latest-attempt",
    receiptPath: "/runs/run-latest-attempt",
  });

  const uploaded = itemRenderEvidence(
    {
      ...ITEM,
      image: { filename: "upload.png", subfolder: "item-library/item-1", type: "output" },
      promptId: null,
      imageRunId: null,
      lastRenderRunId: null,
    },
    RUN,
  );
  assert.deepEqual(uploaded, {
    provenance: "uploaded-or-legacy",
    provenanceLabel: "Uploaded / legacy reference",
    imageRunId: null,
    lastRunId: null,
    receiptPath: null,
  });
});

test("Item Studio exposes image provenance and the exact latest Run receipt", () => {
  const source = readFileSync(
    new URL("../components/item-library.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /itemRenderEvidence/);
  assert.match(source, /projection\.run/);
  assert.match(source, /evidence\.provenanceLabel/);
  assert.match(source, /evidence\.imageRunId/);
  assert.match(source, /evidence\.lastRunId/);
  assert.match(source, /href=\{evidence\.receiptPath\}/);
  assert.match(source, /Open receipt/);
  assert.match(source, /Last Run declared settings/);
  assert.match(source, /exactRun\.bindings\.map/);
  assert.match(source, /formatItemBindingValue\(binding\.value\)/);
  assert.match(source, /Render preview/);
  assert.doesNotMatch(source, /multi-panel MOOD BOARD|Render ref/);
});
