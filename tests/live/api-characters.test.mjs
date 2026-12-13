/**
 * The character library, against the running server.
 *
 * WHY THIS FILE EXISTS
 *
 * `AGENTS.md` lists character creation as "working end to end, verified by
 * render", and until now the only evidence for that was a person clicking. The
 * hermetic suite proves the store's functions behave; it sandboxes every store
 * and bypasses every route, so it cannot tell a wired panel from one posting at
 * an endpoint nobody implemented. The Character Studio is also the one producer
 * surface `scripts/scan-ui-controls.mjs` deliberately does not walk, so its 63
 * controls had neither a closed set nor a live test behind them.
 *
 * Nothing here queues a render. Every route below is CPU-only metadata work
 * (`reference-render` is the GPU lane and belongs to `governed-render.test.mjs`)
 * -- but character DELETE and the looks routes run through
 * `withLibraryDestructiveMaintenance`, which claims the shared library slot, so
 * this still needs an idle rig. `requireIdleGpu` checks up front so the failure
 * names the holder instead of surfacing as a run of confusing 409s.
 *
 * The refusals matter as much as the writes. Two of the tests below assert
 * that the server declines rather than guessing -- an unparseable pose and a look
 * with nothing to render. Each is a place where inventing a plausible value would
 * be silently wrong. (The face measurement route and its two refusal tests were
 * removed with InsightFace on 2026-12-06.)
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  ok,
  post,
  patch,
  put,
  del,
  liveName,
  requireStack,
  requireIdleGpu,
} from "./harness.mjs";

const { CHARACTER_NAME_MAX_CHARS } = await import("@/lib/projects/character-text");

await requireStack();
await requireIdleGpu();

const created = [];

async function createLiveCharacter(suffix, overrides = {}) {
  const character = (
    await ok("/api/characters", {
      method: "POST",
      body: JSON.stringify({
        name: liveName(`char-${suffix}`),
        description: "A live-suite fixture character.",
        ...overrides,
      }),
    })
  ).character;
  created.push(character.id);
  return character;
}

after(async () => {
  for (const id of created) {
    // Best effort: a test that already deleted its subject is the normal case,
    // and a 409 from the destructive fence must not mask the real failure.
    await del(`/api/characters/${id}`).catch(() => {});
  }
});

test("a character is created with server defaults and read back", async () => {
  const character = await createLiveCharacter("create");
  assert.ok(character.id, "POST must return a character carrying an id");

  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.equal(read.id, character.id);
  assert.equal(read.name, character.name);
  assert.equal(read.description, "A live-suite fixture character.");

  const library = (await ok("/api/characters")).characters;
  assert.ok(
    library.some((c) => c.id === character.id),
    "a created character must appear in the library listing",
  );
});

test("a character created from a photo alone is accepted, with no name and no description", async () => {
  /*
   * Not an edge case: it is the supported create-from-photo flow. The panel
   * posts an empty character, uploads the photograph in a SEPARATE call, and
   * only then can auto-describe fill the fields from the selected source. The
   * route's own comment records that requiring either field here was "a
   * dead-end for the UI's photo-only flow", so this asserts the dead end stays
   * closed.
   */
  const character = (await ok("/api/characters", {
    method: "POST",
    body: JSON.stringify({}),
  })).character;
  created.push(character.id);
  assert.ok(character.id);
  assert.equal(typeof character.name, "string");
  assert.ok(character.name.length > 0, "an empty name must default in the store");
});

test("every character field the producer edits survives a write and a read", async () => {
  const character = await createLiveCharacter("edit");

  const renamed = liveName("char-renamed");
  const written = (
    await patch(`/api/characters/${character.id}`, {
      name: renamed,
      description: "Rewritten by the live suite.",
      config: { hairColor: "black", eyeColor: "brown" },
    })
  );
  assert.equal(written.status, 200, JSON.stringify(written.body));

  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.equal(read.name, renamed);
  assert.equal(read.description, "Rewritten by the live suite.");
  assert.equal(read.config?.hairColor, "black");
  assert.equal(read.config?.eyeColor, "brown");
});

test("a name longer than the stored ceiling is refused whole, and nothing is saved", async () => {
  /*
   * REFUSED, NOT CUT (#151). The route used to slice a name to 80 characters and
   * answer 200, so a longer paste saved its start and said nothing; this test
   * asserted that slice. It now pins the refusal the route gives instead.
   */
  const character = await createLiveCharacter("truncate");
  const written = await patch(`/api/characters/${character.id}`, { name: "x".repeat(200) });
  assert.equal(written.status, 400, JSON.stringify(written.body));
  assert.match(
    String(written.body.error),
    new RegExp(`at most ${CHARACTER_NAME_MAX_CHARS}\\b.*nothing was saved`),
    "the refusal names the ceiling and says nothing was kept",
  );

  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.equal(read.name, character.name, "the stored name is untouched");
});

test("an unparseable pose is refused, and the character is left as it was", async () => {
  const character = await createLiveCharacter("pose");
  const before = (await ok(`/api/characters/${character.id}`)).character;

  const refused = await patch(`/api/characters/${character.id}`, {
    pose: { joints: "not a skeleton" },
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(String(refused.body?.error ?? ""), /pose/i);

  const after_ = (await ok(`/api/characters/${character.id}`)).character;
  assert.deepEqual(after_.pose ?? null, before.pose ?? null, "a refused pose must not partially land");
});

test("a look is created, edited and deleted", async () => {
  const character = await createLiveCharacter("looks");

  const made = await post(`/api/characters/${character.id}/looks`, {
    name: "Stage one",
    description: "A red coat over a black shirt.",
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const looks = made.body.character.looks ?? [];
  assert.equal(looks.length, 1, "the created look must come back on the character");
  const look = looks[0];
  assert.equal(look.description, "A red coat over a black shirt.");

  const edited = await patch(`/api/characters/${character.id}/looks/${look.id}`, {
    name: "Stage two",
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(
    (edited.body.character.looks ?? []).find((l) => l.id === look.id)?.name,
    "Stage two",
  );

  const removed = await del(`/api/characters/${character.id}/looks/${look.id}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));

  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.equal(
    (read.looks ?? []).some((l) => l.id === look.id),
    false,
    "a deleted look must be gone from the character, not merely hidden",
  );
});

test("a look with nothing to render is refused", async () => {
  const character = await createLiveCharacter("look-empty");
  const refused = await post(`/api/characters/${character.id}/looks`, { name: "Nameless" });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(String(refused.body?.error ?? ""), /describe|build/i);

  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.equal((read.looks ?? []).length, 0, "a refused look must not be stored");
});

test("a look on a character that does not exist is refused as not found", async () => {
  const refused = await post("/api/characters/zb-live-e2e-no-such-character/looks", {
    description: "A coat with no wearer.",
  });
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
});

test("binding a source view the character does not have is refused", async () => {
  const character = await createLiveCharacter("source");
  const refused = await put(`/api/characters/${character.id}/source`, {
    view: "headshot",
    expectedRef: { filename: "nothing-here.png", subfolder: "", type: "output" },
    expectedSourceSha256: null,
  });
  assert.notEqual(refused.status, 200, "a source that is not in inventory must not bind");
  assert.ok(
    [400, 404, 409, 422].includes(refused.status),
    `expected a refusal status, got ${refused.status}: ${JSON.stringify(refused.body)}`,
  );

  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.ok(
    !read.sourceArtifact,
    "a refused binding must leave the character with no Source Artifact",
  );
});

test("a source binding with a malformed view is refused before any store write", async () => {
  const character = await createLiveCharacter("source-view");
  const refused = await put(`/api/characters/${character.id}/source`, {
    view: "left-elbow",
    expectedRef: { filename: "x.png", subfolder: "", type: "output" },
    expectedSourceSha256: null,
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
});

test("a character is deleted and disappears from the library", async () => {
  const character = await createLiveCharacter("delete");
  const removed = await del(`/api/characters/${character.id}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.ok, true);

  const gone = await api(`/api/characters/${character.id}`);
  assert.equal(gone.status, 404);

  const library = (await ok("/api/characters")).characters;
  assert.equal(
    library.some((c) => c.id === character.id),
    false,
    "a deleted character must be gone from the listing",
  );
});

test("deleting a character that does not exist is refused as not found", async () => {
  const refused = await del("/api/characters/zb-live-e2e-no-such-character");
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
});
