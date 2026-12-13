import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import { readFile } from "node:fs/promises";

const source = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("both Ingredients record DELETE routes surface busy and missing outcomes", async () => {
  const [gallery, take] = await Promise.all([
    source("app/api/canvas/ingredients/route.ts"),
    source("app/api/projects/[projectId]/shots/[shotId]/take/route.ts"),
  ]);

  for (const route of [gallery, take]) {
    const deletion = sectionFrom(route, "export async function DELETE");
    assert.match(deletion, /deletion\.outcome === "busy"[\s\S]+?status: 409/);
    assert.match(deletion, /deletion\.outcome === "not-found"[\s\S]+?status: 404/);
  }
});
