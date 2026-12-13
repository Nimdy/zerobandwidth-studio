import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const repoSource = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("Generation Receipt route is a pure Run-keyed read projection", async () => {
  const route = await repoSource("app/api/receipts/[runId]/route.ts");
  assert.match(route, /readGenerationReceipt\(runId\)/);
  assert.match(route, /export async function GET/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/);
  assert.doesNotMatch(
    route,
    /cockpitDb\(|queuePrompt|prepareEngine|ensureGpuJobWorker|updateShot|writeFile|appendGeneration/,
  );
  assert.match(route, /canonicalReceiptJson\(receipt/);
  assert.doesNotMatch(route, /Response\.json\(receipt/);
});

test("Generation Receipt UI fetches only the receipt read route", async () => {
  const view = await repoSource("components/receipts/generation-receipt-view.tsx");
  assert.match(view, /fetch\(`\/api\/receipts\/\$\{encodeURIComponent\(runId\)\}`/);
  assert.doesNotMatch(view, /method:\s*["'](POST|PUT|PATCH|DELETE)["']/);
  assert.doesNotMatch(view, /\/api\/comfy\/status|\/api\/comfy\/render|\/api\/director/);
  assert.match(
    view,
    /useEffect\(\(\) => \{\s+setReceipt\(null\);\s+setError\(null\);\s+setCopied\(false\);/,
  );
});

test("Generation Receipt UI renders validated artifacts through the media proxy", async () => {
  const view = await repoSource("components/receipts/generation-receipt-view.tsx");
  const media = await repoSource("lib/receipts/media.ts");

  assert.match(view, /receipt\.artifacts\.inputs/);
  assert.match(view, /receipt\.artifacts\.outputs/);
  assert.match(view, /<video/);
  assert.match(view, /<audio/);
  assert.match(view, /<img/);
  assert.match(media, /\/api\/comfy\/view\?/);
  assert.doesNotMatch(media, /from\s+["']node:|server-only/);
  assert.doesNotMatch(view, /<iframe|<object|dangerouslySetInnerHTML/);
});
