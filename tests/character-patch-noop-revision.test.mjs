import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

/**
 * A CHARACTER PATCH THAT CHANGES NOTHING KEEPS THE REVISION (completion matrix P0 #12).
 *
 * `updatedAt` is the character's revision: a pending Director character-reference command and a candidate's proof
 * hold it as their compare-and-swap (`characterRevision`). Re-saving the same fields moved it anyway, so every one of
 * them went stale for an edit that never happened. Driven through the real route and store; the clock is given time
 * to move, so a bump would show.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const characters = await import("@/lib/projects/character-store");
const route = await import("@/app/api/characters/[id]/route");

const tick = () => new Promise((resolve) => setTimeout(resolve, 15));
async function patch(id, body) {
  const response = await route.PATCH(new Request(`http://sandbox/api/characters/${id}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
}

test("re-saving a character's own fields keeps its revision; a real change moves it", async () => {
  const created = await characters.createCharacter({
    name: `Wren ${randomUUID().slice(0, 8)}`, description: "A courier.", config: { hair: "black", eyes: "green" },
  });
  const castForm = { embodiment: "human", form: "a woman", pronoun: "she" };
  assert.equal((await patch(created.id, { castForm })).status, 200);
  const revision = (await characters.getCharacter(created.id)).updatedAt;

  await tick();
  const same = await patch(created.id, {
    name: `  ${created.name}  `, description: "A courier.", config: { eyes: "green", hair: "black" }, castForm: { ...castForm },
  });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(same.body.character.updatedAt, revision, "the answer reports the revision it kept");
  assert.equal((await characters.getCharacter(created.id)).updatedAt, revision,
    "a pending command holding this revision is still current");
  assert.equal((await patch(created.id, {})).body.character.updatedAt, revision, "an empty PATCH is no change either");
  assert.equal((await characters.getCharacter(created.id)).updatedAt, revision);

  await tick();
  const changed = await patch(created.id, { description: "A courier who never runs." });
  assert.equal(changed.status, 200);
  const after = await characters.getCharacter(created.id);
  assert.equal(after.description, "A courier who never runs.");
  assert.notEqual(after.updatedAt, revision, "a real change still moves the revision");

  await tick();
  assert.equal((await patch(created.id, { castForm: null })).status, 200);
  const cleared = await characters.getCharacter(created.id);
  assert.equal(cleared.castForm, undefined);
  assert.notEqual(cleared.updatedAt, after.updatedAt, "clearing a field is a change");
});
