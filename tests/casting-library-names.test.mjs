/**
 * A LIBRARY NAME IS CAST (2026-09-14). The casting room tells the designer the
 * library's people are cast by the piece, then dropped any card that named
 * one, so CODING REALITY's proposal kept Zero and lost Bandwidth with nothing
 * on the board saying the piece needs her. A named library record now goes on
 * the board as its own official card, while the cast limit has room.
 */
import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const { createCharacter } = await import("@/lib/projects/character-store");
const { POST: casting } = await import("../app/api/projects/[projectId]/storyboard-board/casting/route.ts");

const person = (name) => ({
  name, role: `${name} is one of the two beings the piece holds together.`,
  description: "A standing figure made of suspended particles around a bright circular core in the chest, the particles thickening into shoulders and arms and thinning to nothing at the edges, drifting slowly as if underwater.",
  picture: "A full figure centred in the empty void, the core lit from within, particles trailing from the hands.",
});
const PLACE = {
  name: "The field",
  role: "Where every movement happens.",
  description: "A black-indigo void with no horizon, ground or direction, filled with suspended particles and fine filaments of signal light drifting in slow spirals.",
  picture: "An establishing view into the empty void, particles and filaments receding into darkness.",
};

function serveBrain(t, answer) {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions");
    JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
  });
}

async function piece(castPolicy) {
  const created = await store.createProject({ name: `Cast ${Math.random().toString(36).slice(2, 8)}`, castPolicy });
  await store.createStoryboardBoard(created.id, "A board");
  await store.updateProject(created.id, { treatment: "Zero and Bandwidth meet in the field." });
  const saved = await store.updateStoryboardBoardStyleContract(created.id, { world: "a black-indigo void", staging: "", light: "", filmLook: "cyan and violet signal light", tags: "void", styleTags: "" });
  assert.equal(saved.outcome, "saved");
  return created.id;
}

const call = (projectId) => casting(
  new Request(`http://sandbox/api/projects/${projectId}/storyboard-board/casting`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
  { params: Promise.resolve({ projectId }) },
);

test("a person the answer names from the library goes on the board as that record's official card, once", async (t) => {
  const bandwidth = await createCharacter({ name: `Bandwidth ${Math.random().toString(36).slice(2, 6)}`, description: "Violet-cyan flow." });
  serveBrain(t, { thinking: "Both beings.", people: [person("Zero"), person(bandwidth.name)], places: [PLACE] });
  const projectId = await piece("ensemble");

  const response = await call(projectId);
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json();
  assert.deepEqual(body.fromLibrary, [bandwidth.name]);
  const people = body.board.casting.filter((card) => card.kind === "character");
  assert.deepEqual(people.map((card) => [card.name, card.officialId]), [["Zero", null], [bandwidth.name, bandwidth.id]]);

  const again = await (await call(projectId)).json();
  assert.deepEqual(again.fromLibrary, [], "a second proposal does not place her twice");
  assert.equal(again.board.casting.filter((card) => card.officialId === bandwidth.id).length, 1);
});

test("the cast limit still holds: a single-person piece does not add a library person past its one", async (t) => {
  const bandwidth = await createCharacter({ name: `Bandwidth ${Math.random().toString(36).slice(2, 6)}`, description: "Violet-cyan flow." });
  /* The library name comes first, so the parser's own limit keeps Zero and the route's room check is what refuses her. */
  serveBrain(t, { thinking: "One being.", people: [person(bandwidth.name), person("Zero")], places: [PLACE] });
  const projectId = await piece("single");
  const body = await (await call(projectId)).json();
  assert.deepEqual(body.fromLibrary, []);
  assert.deepEqual(body.board.casting.filter((card) => card.kind === "character").map((card) => card.name), ["Zero"]);
});
