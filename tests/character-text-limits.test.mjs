/**
 * A CHARACTER'S WORDS ARE REFUSED PAST THEIR LIMIT, NEVER SAVED CUT (#151).
 *
 * The character and look routes sliced a description to 2,000 characters and
 * a name to 80, and answered 200, so a producer's longer paste was saved as its
 * start with nothing said -- and the create route had no limit at all, so the
 * first edit of a long description quietly cut it. Driven through the actual
 * routes against the sandboxed library.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { getCharacter } = await import("@/lib/projects/character-store");
const { CHARACTER_DESCRIPTION_MAX_CHARS, CHARACTER_NAME_MAX_CHARS } = await import("@/lib/projects/character-text");
const { CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH, characterManagedReferenceSubjectDescription } = await import("@/lib/projects/character-managed-reference-recipe");
const { POST: create } = await import("../app/api/characters/route.ts");
const { PATCH: edit } = await import("../app/api/characters/[id]/route.ts");
const { POST: addLook } = await import("../app/api/characters/[id]/looks/route.ts");
const { PATCH: editLook } = await import("../app/api/characters/[id]/looks/[lookId]/route.ts");

const json = (method, body) => new Request("http://sandbox/api/characters", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const words = (length) => Array.from({ length }, (_, i) => "abcdefghij"[i % 10]).join("");

test("the record's limit is the composer's own, so a saved description is composed whole", () => {
  assert.equal(CHARACTER_DESCRIPTION_MAX_CHARS, CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH);
  const longest = words(CHARACTER_DESCRIPTION_MAX_CHARS);
  assert.equal(characterManagedReferenceSubjectDescription(longest), longest);
});

test("creating or editing a character refuses a description past the limit and keeps the saved one", async () => {
  const refusedCreate = await create(json("POST", { name: "Thread", description: words(CHARACTER_DESCRIPTION_MAX_CHARS + 1) }));
  assert.equal(refusedCreate.status, 400, "creation refuses what an edit would have cut");
  assert.match((await refusedCreate.json()).error, /description is 2,001 characters; a description holds at most 2,000/);

  const longest = words(CHARACTER_DESCRIPTION_MAX_CHARS);
  const created = await create(json("POST", { name: "Thread", description: longest }));
  assert.equal(created.status, 200);
  const { character } = await created.json();
  assert.equal(character.description, longest, "at the limit, every character is kept");

  const params = { params: Promise.resolve({ id: character.id }) };
  const refused = await edit(json("PATCH", { description: `${longest} and more words the producer pasted` }), params);
  assert.equal(refused.status, 400, "a longer edit is refused, not saved as its first 2,000 characters");
  assert.match((await refused.json()).error, /Shorten it and save again; nothing was saved/);
  assert.equal((await getCharacter(character.id)).description, longest, "the saved description is untouched");

  const longName = await edit(json("PATCH", { name: words(CHARACTER_NAME_MAX_CHARS + 5) }), params);
  assert.equal(longName.status, 400);
  assert.match((await longName.json()).error, /name is 85 characters; a name holds at most 80/);
  assert.equal((await getCharacter(character.id)).name, "Thread");
});

test("adding or editing a look refuses a description past the limit instead of cutting it", async () => {
  const created = await create(json("POST", { name: "Wardrobe", description: "A plain grey coat." }));
  const { character } = await created.json();
  const params = { params: Promise.resolve({ id: character.id }) };

  const refusedAdd = await addLook(json("POST", { name: "Night", description: words(CHARACTER_DESCRIPTION_MAX_CHARS + 300) }), params);
  assert.equal(refusedAdd.status, 400);
  assert.match((await refusedAdd.json()).error, /look description is 2,300 characters/);
  assert.equal((await getCharacter(character.id)).looks?.length ?? 0, 0, "no look was added");

  const added = await addLook(json("POST", { name: "Night", description: "A black coat, collar up." }), params);
  assert.equal(added.status, 200);
  const look = (await added.json()).character.looks.at(-1);
  const lookParams = { params: Promise.resolve({ id: character.id, lookId: look.id }) };
  const refusedEdit = await editLook(json("PATCH", { description: words(CHARACTER_DESCRIPTION_MAX_CHARS + 1) }), lookParams);
  assert.equal(refusedEdit.status, 400);
  assert.equal((await getCharacter(character.id)).looks.find((entry) => entry.id === look.id).description, "A black coat, collar up.");
});
