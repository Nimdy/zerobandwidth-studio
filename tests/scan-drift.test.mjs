import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as S from "../scripts/scan-ui-controls.mjs";

test("every non-Signal component is discovered for the control registry", () => {
  const all = S.allComponentFiles();
  assert.ok(all.length > 50, "the walk must actually inspect the component tree");
  const expected = all.filter(file => !file.startsWith("components/signal/"));
  const scanned = S.discoverControlFiles().filter(file => file.startsWith("components/"));
  assert.deepEqual(scanned, expected);
});

test("inline app-page controls join the same inventory and Signal pages remain explicitly excluded", () => {
  const scanned = S.discoverControlFiles();
  assert.ok(scanned.includes("app/system/page.tsx"));
  assert.ok(scanned.includes("app/layout.tsx"));
  assert.ok(!scanned.some(file => file.startsWith("app/signal/")));
  assert.equal(new Set(scanned).size, scanned.length);
  assert.ok(scanned.every(file => existsSync(file)), "discovery cannot retain deleted files");
});
