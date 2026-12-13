import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  adoptItemRender,
  claimItemRender,
  createItem,
  failItemRender,
  getItem,
  importItems,
  itemRenderSourceSha256,
  itemRenderSourceSnapshot,
  updateItem,
} from "@/lib/projects/item-store";

const priorImage = {
  filename: "prior.png",
  subfolder: "items/prior",
  type: "output",
};

test("item source evidence is exact and claim preserves the prior output", async () => {
  const evidenceInput = {
    id: "item-1",
    type: "prop",
    name: "Gold telephone",
    description: "A cracked gold telephone on black velvet.",
    image: priorImage,
    promptId: "ignored",
  };
  const snapshot = itemRenderSourceSnapshot(evidenceInput);
  assert.deepEqual(snapshot, {
    id: "item-1",
    type: "prop",
    name: "Gold telephone",
    description: "A cracked gold telephone on black velvet.",
  });
  assert.ok(Object.isFrozen(snapshot));
  assert.equal(
    itemRenderSourceSha256(snapshot),
    createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"),
  );

  const item = await createItem({
    type: "prop",
    name: "Gold telephone",
    description: "A cracked gold telephone on black velvet.",
  });
  await updateItem(item.id, { image: priorImage });
  const expectedSourceSha256 = itemRenderSourceSha256(
    itemRenderSourceSnapshot(await getItem(item.id)),
  );

  const claim = await claimItemRender(item.id, "run-a", expectedSourceSha256);
  assert.equal(claim.outcome, "claimed");
  assert.equal(claim.item.promptId, "run-a");
  assert.equal(claim.item.lastRenderRunId, "run-a");
  assert.equal(claim.item.renderError, null);
  assert.deepEqual(claim.item.image, priorImage);
  assert.equal(claim.item.imageRunId, null);

  const replay = await claimItemRender(item.id, "run-a", expectedSourceSha256);
  assert.equal(replay.outcome, "already-owned");
  assert.equal(replay.item.promptId, "run-a");
});

test("adoption is source-bound, provenance-bearing, and replay-safe", async () => {
  const item = await createItem({
    type: "wardrobe",
    name: "Silver jacket",
    description: "A reflective silver stage jacket.",
  });
  const sourceSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(item));
  const firstImage = {
    filename: "first.png",
    subfolder: "items/jacket",
    type: "output",
  };
  const secondImage = {
    filename: "second.png",
    subfolder: "items/jacket",
    type: "output",
  };

  assert.equal(
    (await claimItemRender(item.id, "run-first", sourceSha256)).outcome,
    "claimed",
  );
  const first = await adoptItemRender(
    item.id,
    "run-first",
    sourceSha256,
    firstImage,
  );
  assert.equal(first.outcome, "adopted");
  assert.deepEqual(first.item.image, firstImage);
  assert.equal(first.item.imageRunId, "run-first");
  assert.equal(first.item.promptId, null);
  assert.equal(first.item.renderError, null);

  const replay = await adoptItemRender(
    item.id,
    "run-first",
    sourceSha256,
    firstImage,
  );
  assert.equal(replay.outcome, "already-adopted");

  const nextClaim = await claimItemRender(item.id, "run-second", sourceSha256);
  assert.equal(nextClaim.outcome, "claimed");
  assert.deepEqual(nextClaim.item.image, firstImage);
  assert.equal(nextClaim.item.imageRunId, "run-first");

  const second = await adoptItemRender(
    item.id,
    "run-second",
    sourceSha256,
    secondImage,
  );
  assert.equal(second.outcome, "adopted");
  assert.deepEqual(second.item.image, secondImage);
  assert.equal(second.item.imageRunId, "run-second");
  assert.equal(second.item.lastRenderRunId, "run-second");
});

test("already-adopted replay still requires the frozen item source", async () => {
  const item = await createItem({
    type: "prop",
    name: "Neon crown",
    description: "A pink neon crown.",
  });
  const sourceSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(item));
  const image = {
    filename: "crown.png",
    subfolder: "items/crown",
    type: "output",
  };
  await claimItemRender(item.id, "run-crown", sourceSha256);
  await adoptItemRender(item.id, "run-crown", sourceSha256, image);
  await updateItem(item.id, { description: "A blue neon crown." });

  const replay = await adoptItemRender(
    item.id,
    "run-crown",
    sourceSha256,
    image,
  );
  assert.equal(replay.outcome, "diverged");
  assert.equal(replay.item.promptId, null);
  assert.equal(replay.item.imageRunId, "run-crown");
  assert.deepEqual(replay.item.image, image);
});

test("failure clears only its matching owner and never destroys the prior output", async () => {
  const item = await createItem({
    type: "motif",
    name: "Glass moth",
    description: "A translucent moth lit from within.",
  });
  const sourceSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(item));
  const adoptedImage = {
    filename: "moth.png",
    subfolder: "items/moth",
    type: "output",
  };
  await claimItemRender(item.id, "run-baseline", sourceSha256);
  await adoptItemRender(
    item.id,
    "run-baseline",
    sourceSha256,
    adoptedImage,
  );
  await claimItemRender(item.id, "run-failing", sourceSha256);

  const failed = await failItemRender(item.id, "run-failing", "Sampler failed.");
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.item.promptId, null);
  assert.equal(failed.item.lastRenderRunId, "run-failing");
  assert.equal(failed.item.renderError, "Sampler failed.");
  assert.deepEqual(failed.item.image, adoptedImage);
  assert.equal(failed.item.imageRunId, "run-baseline");

  const replay = await failItemRender(item.id, "run-failing", "Sampler failed.");
  assert.equal(replay.outcome, "already-failed");

  const successor = await claimItemRender(item.id, "run-successor", sourceSha256);
  assert.equal(successor.outcome, "claimed");
  assert.equal(successor.item.renderError, null);
  const staleFailure = await failItemRender(
    item.id,
    "run-failing",
    "Late stale failure.",
  );
  assert.equal(staleFailure.outcome, "stale");
  assert.equal(staleFailure.item.promptId, "run-successor");
  assert.equal(staleFailure.item.renderError, null);
  assert.deepEqual(staleFailure.item.image, adoptedImage);

  const staleAdoption = await adoptItemRender(
    item.id,
    "run-failing",
    sourceSha256,
    {
      filename: "stale.png",
      subfolder: "items/moth",
      type: "output",
    },
  );
  assert.equal(staleAdoption.outcome, "stale");
  assert.equal(staleAdoption.item.promptId, "run-successor");
  assert.deepEqual(staleAdoption.item.image, adoptedImage);
});

test("concurrent claims admit exactly one item render owner", async () => {
  const item = await createItem({
    type: "style",
    name: "Prismatic fog",
    description: "Low rainbow fog over a black floor.",
  });
  const sourceSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(item));

  const claims = await Promise.all([
    claimItemRender(item.id, "run-left", sourceSha256),
    claimItemRender(item.id, "run-right", sourceSha256),
  ]);
  assert.deepEqual(
    claims.map((claim) => claim.outcome).sort(),
    ["busy", "claimed"],
  );
  const winner = claims.find((claim) => claim.outcome === "claimed");
  const observed = await getItem(item.id);
  assert.equal(observed.promptId, winner.item.promptId);
  assert.equal(observed.lastRenderRunId, winner.item.promptId);
});

test("source divergence blocks both admission and adoption without clearing ownership", async () => {
  const item = await createItem({
    type: "prop",
    name: "Paper moon",
    description: "A hand-painted paper moon.",
  });
  const originalSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(item));
  await updateItem(item.id, { description: "A torn hand-painted paper moon." });

  const staleClaim = await claimItemRender(item.id, "run-stale", originalSha256);
  assert.equal(staleClaim.outcome, "diverged");
  assert.equal(staleClaim.item.promptId, null);
  assert.equal(staleClaim.item.lastRenderRunId, null);

  const edited = await getItem(item.id);
  const editedSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(edited));
  assert.equal(
    (await claimItemRender(item.id, "run-current", editedSha256)).outcome,
    "claimed",
  );
  await updateItem(item.id, { name: "Paper moon — revised" });
  const divergedAdoption = await adoptItemRender(
    item.id,
    "run-current",
    editedSha256,
    {
      filename: "moon.png",
      subfolder: "items/moon",
      type: "output",
    },
  );
  assert.equal(divergedAdoption.outcome, "diverged");
  assert.equal(divergedAdoption.item.promptId, "run-current");
  assert.equal(divergedAdoption.item.image, null);
  assert.equal(divergedAdoption.item.imageRunId, null);

  const failed = await failItemRender(
    item.id,
    "run-current",
    "Item source changed during generation.",
  );
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.item.promptId, null);
  assert.equal(failed.item.renderError, "Item source changed during generation.");
});

test("legacy item records normalize durable render provenance to null", async () => {
  const id = `legacy-${Date.now()}-${Math.random()}`;
  await importItems([
    {
      id,
      type: "prop",
      name: "Legacy prop",
      description: "Imported before durable item Runs.",
      image: priorImage,
      promptId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ]);

  const item = await getItem(id);
  assert.equal(item.lastRenderRunId, null);
  assert.equal(item.imageRunId, null);
  assert.equal(item.renderError, null);
  assert.deepEqual(item.image, priorImage);
});

test("replacing image bytes through compatibility writes clears stale generated provenance", async () => {
  const item = await createItem({
    type: "prop",
    name: "Mirrored mask",
    description: "A mirrored stage mask.",
  });
  const sourceSha256 = itemRenderSourceSha256(itemRenderSourceSnapshot(item));
  const generated = {
    filename: "generated.png",
    subfolder: "items/mask",
    type: "output",
  };
  await claimItemRender(item.id, "run-mask", sourceSha256);
  await adoptItemRender(item.id, "run-mask", sourceSha256, generated);

  const uploaded = {
    filename: "uploaded.png",
    subfolder: "uploads/items",
    type: "input",
  };
  const replaced = await updateItem(item.id, {
    image: uploaded,
    promptId: null,
    lastRenderRunId: null,
    imageRunId: null,
    renderError: null,
  });
  assert.deepEqual(replaced.image, uploaded);
  assert.equal(replaced.lastRenderRunId, null);
  assert.equal(replaced.imageRunId, null);
  assert.equal(replaced.renderError, null);
});
