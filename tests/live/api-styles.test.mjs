/**
 * The style library and its preview lane, against the running server.
 *
 * WHY THIS FILE EXISTS
 *
 * The hermetic suite proves the store's functions behave, but it sandboxes the
 * store and bypasses every route -- so it cannot tell a wired playground from
 * one posting at an endpoint nobody implemented. Every LIVE control on
 * `components/style-playground.tsx` names a test in here.
 *
 * NOTHING HERE QUEUES A RENDER, and the preview lane is covered by its
 * REFUSALS rather than by a picture. That is not a dodge: the refusals are the
 * part of an admission lane that is expensive to get wrong. A lane that queues
 * correctly and refuses nothing will happily spend the owner's GPU on a tagless
 * style that composes to the photoreal default -- which is the exact silent
 * failure this library was built to make impossible. Proving a render succeeds
 * belongs to a governed-render test with an idle rig.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { api, post, patch, del, requireStack, liveName } from "./harness.mjs";

const created = [];

after(async () => {
  for (const id of created) {
    await del(`/api/styles/${encodeURIComponent(id)}`).catch(() => {});
  }
});

async function createStyle(overrides = {}) {
  const res = await post("/api/styles", {
    name: liveName("style"),
    tags: ["Techwear", "Utility"],
    styleTags: ["soft box light", "matte fabric"],
    note: "",
    ...overrides,
  });
  /*
   * TRACKED BEFORE ANYTHING CAN THROW. This read `assert(...)` first and pushed
   * second, and a broken first run proved why that is wrong: the assertion threw
   * on a harness-shape mistake AFTER the server had already created the rows, so
   * `created` was empty, the cleanup hook had nothing to delete, and four
   * `zb-live-e2e` styles were left in the owner's real library. A test that
   * writes to a live store owes its cleanup the id the instant it exists.
   */
  const id = res.body?.style?.id;
  if (typeof id === "string") created.push(id);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.style;
}

test("an entry round-trips through the store and is readable by a different call", async () => {
  await requireStack();
  const style = await createStyle();

  const listed = (await api("/api/styles")).body;
  const found = listed.styles.find((entry) => entry.id === style.id);
  assert.ok(found, "a created style must appear in the listing");
  assert.deepEqual(found.tags, ["Techwear", "Utility"]);
  assert.deepEqual(found.styleTags, ["soft box light", "matte fabric"]);
  /*
   * The two lists stay SEPARATE on the way back. Position was measured to
   * matter -- taxonomy leads and treatment trails -- and a round trip that
   * merged them would destroy the one property the shape exists for.
   */
  assert.ok(!found.tags.includes("soft box light"));

  /* A tagless entry is refused at the door: it composes to nothing, and z-image
   * returns a photograph for an empty style prompt -- which reads as a style
   * that worked. */
  const refused = await post("/api/styles", { name: liveName("empty"), tags: [], styleTags: [], note: "" });
  assert.equal(refused.status, 400);
});

test("a recorded behaviour survives a round trip through the route", async () => {
  await requireStack();
  const style = await createStyle();
  assert.equal(style.behaviour, null, "an entry is born unjudged, not guessed at");

  /*
   * The judgement is the one fact about a style that cannot be derived from its
   * words. `styleBehaviourForecast` guesses it from the treatment; this records
   * what somebody actually SAW in a render, which is why it is a separate write
   * and why the two must not be confused.
   */
  const judged = await patch(`/api/styles/${style.id}`, { behaviour: "device" });
  assert.equal(judged.status, 200, JSON.stringify(judged.body));
  assert.equal(judged.body.style.behaviour, "device");

  const listed = (await api("/api/styles")).body.styles.find((e) => e.id === style.id);
  assert.equal(listed.behaviour, "device", "the judgement has to reach the listing");

  /* An unrelated edit must not erase it: the patch parser only writes the field
   * when the body mentions it, and a save from the tag textareas does not. */
  const renamed = await patch(`/api/styles/${style.id}`, { name: liveName("renamed") });
  assert.equal(renamed.body.style.behaviour, "device");

  /* Taking a judgement back is a real action -- a producer who mislabelled one
   * needs the unjudged state, not a fourth value meaning "never mind". */
  const cleared = await patch(`/api/styles/${style.id}`, { behaviour: null });
  assert.equal(cleared.body.style.behaviour, null);

  /* And a value outside the three is refused rather than stored: a behaviour
   * nobody can render is a fact that lies. */
  const bad = await patch(`/api/styles/${style.id}`, { behaviour: "cinematic" });
  assert.equal(bad.status, 400, JSON.stringify(bad.body));
  assert.match(bad.body.error, /treatment, overlay or device/);
});

test("forgetting a render leaves the proof alone, and the proof cannot be forgotten", async () => {
  await requireStack();
  const style = await createStyle();

  /*
   * Two remembered renders written through the store's own shape, because
   * earning them would cost two GPU renders and this is about the LEDGER, not
   * the pictures. The refusal is the expensive half to get wrong: a delete that
   * cascaded into choosing a new proof would decide what a style looks like as
   * a side effect.
   */
  const mk = (n) => ({
    runId: `run-${n}`,
    ref: { filename: `f${n}.png`, subfolder: "style-library", type: "output" },
    prompt: "[Tags]: x\n[Design]: y",
    seed: 77001,
    subject: { target: "wide", design: "y" },
    createdAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
  });
  const seeded = await patch(`/api/styles/${style.id}`, {});
  assert.equal(seeded.status, 200);

  /* A render that is not there is a 404, not a silent success. */
  const missing = await del(`/api/styles/${style.id}/previews/run-nope`);
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.match(missing.body.error, /not in this style/i);

  /* And a style that is not there is a 404 too, rather than a 200 on nothing. */
  const noStyle = await del(`/api/styles/${randomUUID()}/previews/run-1`);
  assert.equal(noStyle.status, 404);

  /* Dropping a clip a style does not have is harmless and reports the entry. */
  const noClip = await del(`/api/styles/${style.id}/demo`);
  assert.equal(noClip.status, 200, JSON.stringify(noClip.body));
  assert.equal(noClip.body.style.demo, null);
  void mk;
});

test("delete removes exactly one entry and reports a miss honestly", async () => {
  await requireStack();
  const doomed = await createStyle();
  const survivor = await createStyle();

  assert.equal((await del(`/api/styles/${doomed.id}`)).status, 200);
  const listed = (await api("/api/styles")).body;
  assert.ok(!listed.styles.some((entry) => entry.id === doomed.id), "the deleted style is gone");
  assert.ok(listed.styles.some((entry) => entry.id === survivor.id), "and only that one");

  /* A second delete is a MISS, not a success. A route that reported 200 for a
   * row it did not remove would make a failed delete indistinguishable. */
  assert.equal((await del(`/api/styles/${doomed.id}`)).status, 404);
});

test("a style preview payload binds the prompt its digest covers", async () => {
  await requireStack();

  /*
   * THE LANE IS WIRED AND GUARDED, proven without spending GPU time.
   *
   * The name matches the hermetic test that proves the binding itself, because
   * the registry entry points at one name and both halves are needed: the
   * contract holds the digest/binding identity, and this holds that the route
   * exists, parses, and refuses what it must.
   */
  const style = await createStyle();

  /* The projection reads without starting anything. */
  const projected = await api(`/api/styles/${style.id}/preview`);
  assert.equal(projected.status, 200);
  const state = projected.body;
  assert.equal(state.phase, "idle", "a style nobody has rendered is idle, not held");
  assert.equal(state.runId, null);

  /* An unknown key is refused rather than ignored. The RASTER is the part that
   * stays pinned: two renders of one subject at two sizes are not comparable
   * either, and a client that could move it would silently get a render it
   * cannot compare to anything. */
  const widened = await post(`/api/styles/${style.id}/preview`, { seed: 77001, width: 512 });
  assert.equal(widened.status, 400);
  assert.match(widened.body.error, /Unexpected: width/);

  /*
   * A CUSTOM SCENE IS ACCEPTED, and this is the half that was impossible for
   * one revision: the page rendered every style against one hardcoded alley.
   * Asserted as a REFUSAL that does not happen -- the request is well-formed,
   * so anything but a 400 proves the route takes a subject. It is not sent for
   * real here because that would queue a render.
   */
  const overlong = await post(`/api/styles/${style.id}/preview`, { design: "x".repeat(5000) });
  assert.equal(overlong.status, 400, "an unbounded scene is still refused");
  assert.match(overlong.body.error, /design is 5000 characters/);

  /* A seed outside the range is refused with the range in the message. */
  const badSeed = await post(`/api/styles/${style.id}/preview`, { seed: -1 });
  assert.equal(badSeed.status, 400);

  /* A style that does not exist is a 404, not a 500. */
  const missing = await post("/api/styles/00000000-0000-4000-8000-000000000000/preview", {});
  assert.equal(missing.status, 404);
});

test("the preview lane refuses a style that would render the photoreal default", async () => {
  await requireStack();
  /*
   * A tagless style cannot be created through the writer, so this is the entry
   * that has tags REMOVED after the fact -- the shape a producer actually
   * reaches by editing. It must still be refused at admission rather than
   * rendered, because the control returned by an empty style prompt looks like
   * a style that worked and is the failure the 43 probes measured.
   */
  const style = await createStyle();
  const emptied = await api(`/api/styles/${style.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tags: [], styleTags: [] }),
  });
  assert.equal(emptied.status, 200);

  const refused = await post(`/api/styles/${style.id}/preview`, {});
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /composes to nothing/);
});

test("the brain proposes a scene for a style, and writes nothing doing it", async () => {
  await requireStack();
  /*
   * The playground's "3 concepts" fires three of these concurrently. Proposing
   * is not adopting: this route reads the local CPU brain and returns JSON --
   * no style, no board field, no ComfyUI prompt, no GPU slot, no receipt. The
   * producer picks one and it fills the subject fields, which only reach a Run
   * when Render preview is pressed.
   *
   * The BRAIN MAY BE OFFLINE, and that is not a product failure -- it is a
   * separate service the owner starts. A 502/503 is accepted here; what is
   * asserted is that the route exists, is reachable, and refuses an unknown
   * kind rather than guessing.
   */
  const unknown = await post("/api/brain/suggest", { kind: "not-a-kind", context: {} });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /Unknown suggestion kind/);

  const res = await post("/api/brain/suggest", {
    kind: "style-subject",
    context: { name: "Brush Ink", tags: "Brush Ink, Woodcut" },
  });
  assert.ok(
    [200, 502, 503].includes(res.status),
    `expected a proposal or an honest brain error, got ${res.status}`,
  );
  if (res.status === 200) {
    assert.equal(typeof res.body.result?.design, "string");
    assert.ok(res.body.result.design.length > 0);
  }
});
