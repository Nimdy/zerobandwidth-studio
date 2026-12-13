import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

/* The routes import "next/server"; outside Next that resolves only as "next/server.js" (as tests/director-route-error-text.test.mjs does). */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

/**
 * THE UNPROXIED READS HOLD EVERY REQUEST TO THE HOST RULE (security A1/A2, integration review 2026-11-23).
 *
 * These routes sit outside proxy.ts (their uploads are too large for its body copy), so each GET handler applies the
 * browser-origin rule itself, with `everyRequest: true`. A DNS-rebound page's same-origin read carries no browser
 * headers at all on plain HTTP, so a request with only a rebound Host is what a real attack sends. Each case here
 * sends exactly that and must be refused 403 host-not-allowed before the handler reads anything. Remove
 * `everyRequest` from any one handler and its case fails: the unmarked request then passes as a local tool. The two
 * host-log reads are held the same way in tests/host-log-import.test.mjs.
 */
const { NextRequest } = await import("next/server.js");
const REBOUND = "rebind.invalid:3001";

const CASES = [
  ["GET /api/lab/inputs", () => import("@/app/api/lab/inputs/route"), "/api/lab/inputs", {}],
  ["GET /api/motions", () => import("@/app/api/motions/route"), "/api/motions", {}],
  ["GET /api/voices", () => import("@/app/api/voices/route"), "/api/voices", {}],
  ["GET /api/forensics/cases/[id]/evidence", () => import("@/app/api/forensics/cases/[id]/evidence/route"), "/api/forensics/cases/case-x/evidence",
    { params: Promise.resolve({ id: "case-x" }) }],
  ["GET /api/projects/[projectId]/scene-builder/studio", () => import("@/app/api/projects/[projectId]/scene-builder/studio/route"),
    "/api/projects/p-x/scene-builder/studio", { params: Promise.resolve({ projectId: "p-x" }) }],
];

for (const [name, load, path, context] of CASES) {
  test(`${name}: a rebound Host with no browser headers is refused before the handler reads anything`, async () => {
    const route = await load();
    const response = await route.GET(new NextRequest(`http://${REBOUND}${path}`), context);
    assert.equal(response.status, 403, name);
    assert.equal((await response.json()).code, "host-not-allowed", name);
  });
}
