import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fixture, projectAll, board } from "./film-projection-writer-fixture.mjs";

/**
 * A FILM PANEL'S SHOT IS BUILT FROM ITS BOARD, AND ASKING FOR ONE DIRECTLY IS A PLAIN 409 (completion matrix P0 #12).
 *
 * `POST /api/projects/[id]/shots` naming a Film board panel used to reach the client as a bare 500: `addShot` refused
 * it with an untyped error the route did not map. Driven through the real route and store, on a real projected Film
 * board from the shared isolated fixture.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const route = await import("@/app/api/projects/[projectId]/shots/route");
const store = await import("@/lib/projects/store");

test("a shot asked for on a Film board panel is refused with a plain 409, and no shot is written", async () => {
  const f = await fixture();
  await projectAll(f);
  const panel = (await board(f)).panels.find((row) => row.film !== undefined);
  assert.ok(panel, "the fixture projects a Film board");
  const response = await route.POST(new Request(`http://sandbox/api/projects/${f.project.id}/shots`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ label: "By hand", prompt: "A man stands beside the steel door.", storyboardPanelId: panel.id }),
  }), { params: Promise.resolve({ projectId: f.project.id }) });
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.match(body.error, /Film board/);
  assert.match(body.error, /Build the shots/, "the answer names what to do instead");
  assert.deepEqual((await store.getProject(f.project.id)).shots, []);
});
