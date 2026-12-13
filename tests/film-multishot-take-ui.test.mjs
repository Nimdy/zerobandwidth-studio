/**
 * "SHOOT SHOTS N–M AS ONE TAKE" (2026-12-10). The press is silent where the machine cannot make the take; on the Spark
 * its card shows each still and the frame it lands on, the exact paragraph (the shots' own words joined by the cut
 * sentence), the length and what comes back; it sends exactly the paragraph as edited and the seed it showed, says why
 * a group cannot be shot and offers no press for it, and uses, re-cuts or stops a take through its own route.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { planFilmMultishot } = await import("@/lib/projects/film-multishot");

const row = (i, over = {}) => ({
  id: `s${i}`, index: i, label: `Beat ${i}`, prompt: `Still words ${i}.`, motionPrompt: `She crosses to door ${i}.`,
  durationSeconds: 5, fps: 24, width: 1920, height: 1088, status: "completed", stage: "done", sceneNumber: 2, film: { version: 1 },
  keyframe: { filename: `k${i}.png`, subfolder: "img/p", type: "output" }, clip: null, ...over,
});
const shots = [row(1), row(2), row(3)];
const two = planFilmMultishot(shots, ["s1", "s2"]);
const three = planFilmMultishot(shots, ["s1", "s2", "s3"]);
const piece = (k, over = {}) => ({ shotId: `s${k}`, shot: k, candidateId: `t1-shot${k}`, video: { filename: `shot-${k}.mp4`, subfolder: "video/p/multishot-pieces/t1", type: "output" }, seconds: 5.5, inUse: false, ...over });
const take = (over = {}) => ({
  id: "t1", state: "completed", error: null, paragraph: two.paragraph, seed: 5, shotIds: ["s1", "s2"], pieces: [piece(1), piece(2)],
  video: { filename: "beat-1_ltx_multishot_00001_.mp4", subfolder: "video/p", type: "output" }, createdAt: "2026-12-10T12:00:00.000Z", ...over,
});
const projection = (over = {}) => ({
  hostRefusal: null,
  groups: [{ shotIds: ["s1", "s2"], refusal: null, plan: two }, { shotIds: ["s1", "s2", "s3"], refusal: three.refusal, plan: null }],
  takes: [], running: false, ...over,
});

async function panel(context, handler, props = {}) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return handler(call);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/editor/film-multishot-take"] });
  context.after(() => runtime.dispose());
  const { FilmMultishotTake } = await runtime.load("@/components/editor/film-multishot-take");
  const updated = [];
  const draw = () => runtime.render(FilmMultishotTake, { projectId: "p", shots, shot: shots[0], disabled: false, onShotUpdated: (next) => updated.push(next), ...props });
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  const open = async () => {
    const tree = await settle();
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
    return settle();
  };
  return { draw, settle, open, requests, updated };
}

const byLabel = (tree, label) => renderedNodes(tree, (node) => node.props["aria-label"] === label)[0];
const byData = (tree, name) => renderedNodes(tree, (node) => node.props[name] !== undefined);
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();

test("the multi-shot press stays silent on a machine that cannot make one", async (context) => {
  const client = await panel(context, (call) => {
    assert.equal(`${call.method} ${call.url}`, "GET /api/projects/p/film/multishot?shot=s1");
    return Response.json(projection({ hostRefusal: "\"Shoot as one take\" runs only on the DGX Spark.", groups: [] }));
  });
  assert.equal(await client.settle(), null, "nothing renders");
  assert.equal(client.requests.length, 1);
});

test("the card shows each still and its frame, the exact paragraph, the length and what comes back, and sends exactly the edited paragraph", async (context) => {
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection());
    if (call.url === "/api/projects/p/film/multishot") return Response.json(projection({ takes: [take({ state: "queued", pieces: [piece(1, { candidateId: null, video: null }), piece(2, { candidateId: null, video: null })] })], running: true }), { status: 202 });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  let tree = await client.open();
  assert.deepEqual(
    renderedNodes(byLabel(tree, "Which shots"), (node) => node.type === "option").map((node) => flat(node)),
    [`Shots 01–02 · 2 shots · ${two.durationSeconds.toFixed(1)} s take`, "Shots 01–03 · 3 shots · not possible"],
  );
  assert.deepEqual(renderedNodes(byLabel(tree, "Where each still lands"), (node) => node.type === "li").map(flat), [
    "01 · Beat 1: its still at frame 0 (0.00 s); its take is 5.50 s from 0.58 s.",
    "02 · Beat 2: its still at frame 200 (8.33 s); its take is 5.50 s from 8.46 s.",
  ]);
  assert.equal(byLabel(tree, "The take's words").props.value, "She crosses to door 1. A hard cut transitions to the next shot: She crosses to door 2.", "the shots' own words, joined by the cut sentence");
  assert.equal(flat(byData(tree, "data-film-multishot-result")[0]), "The take comes back as one candidate take per shot, each cut from its own part of the take. Nothing is put in the cut and no take is chosen: each shot's take stack offers its piece, and Use it there is the press.");
  const length = flat(byData(tree, "data-film-multishot-length")[0]);
  assert.match(length, new RegExp(`^One ${two.durationSeconds.toFixed(2)} s take \\(${two.frames} frames at 24 fps\\) · seed \\d+$`));
  const seed = Number(/seed (\d+)$/.exec(length)[1]);

  /* A group that cannot be shot says why and offers no press. */
  await byLabel(tree, "Which shots").props.onChange({ target: { value: "3" } });
  tree = client.draw();
  assert.match(flat(byData(tree, "data-film-multishot-refusal")[0]), /^These 3 shots need a .* take/);
  assert.equal(byData(tree, "data-film-multishot-shoot").length, 0);
  await byLabel(tree, "Which shots").props.onChange({ target: { value: "2" } });

  const typed = "  She crosses to door 1.\nA hard cut transitions to the next shot: She stops at door 2.\n";
  await byLabel(client.draw(), "The take's words").props.onChange({ target: { value: typed } });
  tree = client.draw();
  await clickRendered(renderedButton(tree, "Shoot shots 01–02 as one take · GPU"));
  const shoot = client.requests.find((r) => r.method === "POST");
  assert.deepEqual(shoot, { url: "/api/projects/p/film/multishot", method: "POST", body: { action: "shoot", shotIds: ["s1", "s2"], paragraph: typed, seed } }, "the paragraph exactly as edited, the seed shown");
  tree = client.draw();
  assert.equal(renderedButton(tree, "Shoot shots 01–02 as one take · GPU").props.disabled, true, "one take at a time");
  assert.equal(byData(tree, "data-film-multishot-take")[0].props["data-film-multishot-take"], "queued");
});

test("a finished take offers this shot's piece, and Use makes it the shot's take; a failed cut is cut again; a running take is stopped", async (context) => {
  const finished = take();
  const client = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection({ takes: [finished] }));
    if (call.body?.action === "use") return Response.json({ ...projection({ takes: [take({ pieces: [piece(1), piece(2, { inUse: true })] })] }), shot: row(2, { clip: piece(2).video }) });
    throw new Error(`unexpected ${call.method} ${call.url}`);
  }, { shot: shots[1] });
  let tree = await client.open();
  assert.match(flat(byData(tree, "data-film-multishot-take")[0]), /Shots 01–02 finished/);
  await clickRendered(renderedButton(tree, "Use as this shot's take"));
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/film/multishot", method: "POST", body: { action: "use", shotId: "s2", candidateId: "t1-shot2" } });
  assert.deepEqual(client.updated.at(-1).clip, piece(2).video, "the shot receives its piece");
  tree = client.draw();
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && flat(node) === "Use as this shot's take").length, 0, "a piece in use offers no Use");

  const cutting = take({ state: "cutting", error: "Its pieces are not cut yet.", pieces: [piece(1, { candidateId: null, video: null }), piece(2, { candidateId: null, video: null })] });
  const recut = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection({ takes: [cutting] }));
    if (call.body?.action === "cut") return Response.json(projection({ takes: [finished] }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  tree = await recut.open();
  assert.match(flat(tree), /Its pieces are not cut yet\./);
  await clickRendered(renderedButton(tree, "Cut the pieces again"));
  assert.deepEqual(recut.requests.at(-1).body, { action: "cut", shotId: "s1", candidateId: "t1" });

  const running = take({ state: "rendering", pieces: [piece(1, { candidateId: null, video: null }), piece(2, { candidateId: null, video: null })] });
  const stop = await panel(context, (call) => {
    if (call.method === "GET") return Response.json(projection({ takes: [running], running: true }));
    if (call.body?.action === "stop") return Response.json(projection({ takes: [{ ...running, state: "stopped" }] }));
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  tree = await stop.open();
  assert.equal(byLabel(tree, "Which shots").props.disabled, true, "no second take while one runs");
  await clickRendered(renderedButton(tree, "Stop"));
  assert.deepEqual(stop.requests.at(-1).body, { action: "stop", shotId: "s1", candidateId: "t1" });
});

/*
 * IN THE DIRECTOR'S CONVERSATION (owner, 2026-12-10: "wire it into the director chat"). The reply to "Shoot shots 1 and 2
 * as one take" carries the shots; the chat mounts this same card under it, opened on that group. The conversation
 * itself only reads: the one write is the card's own press, on the multi-shot route.
 */
test("the Director's reply to 'Shoot shots 1 and 2 as one take' mounts this card opened on those shots; only its press posts the take", async (context) => {
  const { mkProject } = await import("./helpers.mjs");
  const project = { ...mkProject([]), kind: "visual", song: null, shots };
  const reply = {
    id: "a1", ts: "2026-12-10T21:00:05.000Z", role: "assistant", shotId: "s1", shotLabel: "Beat 1", action: "reply",
    text: "Shots 01–02 as one take: … Nothing runs until you press “Shoot shots 01–02 as one take · GPU” on the card.",
    conversation: { kind: "reply", source: "system", multishotTake: { version: 1, projectId: "p", shotIds: ["s1", "s2"], numbers: ["01", "02"],
      paragraph: two.paragraph, durationSeconds: two.durationSeconds, frames: two.frames, fps: two.fps, stills: [] } },
  };
  const transcript = [{ id: "u1", ts: "2026-12-10T21:00:00.000Z", role: "user", shotId: null, shotLabel: null, text: "Shoot shots 1 and 2 as one take." }, reply];
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    if (call.method === "GET" && call.url === "/api/projects/p/film/multishot?shot=s1") return Response.json(projection());
    if (call.method === "POST" && call.url === "/api/projects/p/film/multishot") return Response.json(projection({ running: true }), { status: 202 });
    if (call.method === "GET" && call.url === "/api/projects/p/director") return Response.json({ messages: transcript });
    if (call.method === "GET" && call.url === "/api/projects/p/director/proposals") return Response.json({ proposals: [] });
    if (call.method === "GET") return Response.json({});
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/editor/film-multishot-take"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {} });
  draw();
  await runtime.flushEffects();
  draw();
  await runtime.flushEffects();
  let tree = draw();
  const card = renderedNodes(tree, (node) => node.props["data-director-multishot"] !== undefined)[0];
  assert.ok(card, "the card is under the Director's reply");
  assert.equal(byLabel(card, "The take's words").props.value, "She crosses to door 1. A hard cut transitions to the next shot: She crosses to door 2.", "opened, with the shots' own words joined by the cut sentence");
  assert.equal(byLabel(card, "Which shots").props.value, "2", "on the two shots asked for");
  assert.deepEqual(requests.filter((call) => call.method !== "GET"), [], "the conversation wrote nothing; nothing is queued before the press");
  await clickRendered(renderedButton(card, "Shoot shots 01–02 as one take · GPU"));
  const posted = requests.filter((call) => call.method !== "GET");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, "/api/projects/p/film/multishot");
  assert.deepEqual({ ...posted[0].body, seed: undefined }, { action: "shoot", shotIds: ["s1", "s2"], paragraph: two.paragraph, seed: undefined });
  assert.ok(Number.isSafeInteger(posted[0].body.seed));
});
