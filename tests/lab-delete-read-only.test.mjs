/**
 * THE DELETE MANIFEST IS A READ: with no database file it answers that no id
 * is a take and creates none (AGENTS invariant 6, "read routes are durable
 * reads"). Its own process, so nothing else has opened the database first.
 *
 * Break-tested 2026-09-28: reading through the writable cockpitDb() in
 * labDeleteManifest instead of readExistingCockpitDbAsync creates the file,
 * and this test goes red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const dir = mkdtempSync(path.join(os.tmpdir(), "lab-delete-read-only-"));
process.env.COCKPIT_DB_PATH = path.join(dir, "cockpit.db");
process.env.LAB_EVIDENCE_ROOT = dir;

const manifestRoute = await import("@/app/api/lab/runs/delete-manifest/route");

test("a manifest read with no database file says no id is a take, and creates no file", async () => {
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false);
  const id = "0000abcd-0000-4000-8000-000000000001";
  const response = await manifestRoute.GET({ nextUrl: new URL(`http://localhost/api/lab/runs/delete-manifest?ids=${id}`) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.takes[0].refusal.code, "missing");
  const trash = await manifestRoute.GET({ nextUrl: new URL("http://localhost/api/lab/runs/delete-manifest?trash=1") });
  assert.equal(trash.status, 200);
  assert.deepEqual((await trash.json()).takes, []);
  assert.equal((await manifestRoute.GET({ nextUrl: new URL("http://localhost/api/lab/runs/delete-manifest?ids=nope") })).status, 400);
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false, "no file was created by a read");
});
