/**
 * USE THIS FRAME, SEND TO SHOT AND PUT A CHARACTER IN, mounted with HTTP
 * intercepted (2026-09-27, the t2v study's build items 1-3).
 *
 * The components run through their real callbacks against the REAL Image
 * offer the server builds for the DGX Spark (`labModeOffers`). What is held:
 *
 *  - the frame scrubber counts the take's frames from its facts, steps one
 *    frame at a time, and "Save frame N" asks the SERVER for frame N by index
 *    (`{ fromTakeFrame: { runId, frame } }`); nothing is captured from the
 *    page, and the saved picture shown is the server's; a saved frame can go
 *    on as an input, to Image → Video, or to a shot;
 *  - Send to shot lists shots with no words, posts the source to that shot's
 *    from-lab route, shows a refusal in the server's words, says before the
 *    put-back that a clip made since the send moves to the shot's past takes,
 *    and puts the previous still back with `{ op: "revert" }`;
 *  - "Put a character in" takes the plate from a saved frame (picked by its
 *    digest, nothing re-sent) and the character's adopted picture handed over
 *    by the library (`POST /api/characters/[id]/lab-input`), and fills the
 *    form: Render then sends klein base's two-picture graph, the plate and the
 *    picture in that order, 1920 × 1088, four seeds and EXACTLY the edited
 *    words, with no name anywhere;
 *  - where klein base does not run, the preset cannot fill the form.
 *
 * No GPU, no worker, no ffmpeg: the routes are proven in
 * tests/lab-take-frame.test.mjs, tests/lab-send-to-shot.test.mjs and
 * tests/lab-character-reference.test.mjs.
 *
 * Break-tested 2026-09-27: appending a sentence to the words after the preset
 * fills the box (a queued `setPrompt(current + "Keep the identity from image
 * 2.")`) fails test 3; reverted. Dropping the put-back's clip warning (the
 * `clipMovesToTakes` paragraph) fails test 2; reverted.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");
const { LAB_CHARACTER_PRESET_START_TEXT, LAB_CHARACTER_PRESET_STUDY_TEXT } = await import("@/lib/lab/lab-character-preset");

const SPARK_IMAGE = labModeOffers("dgx-spark").find((offer) => offer.mode === "image");
const RTX_IMAGE = labModeOffers("rtx5090").find((offer) => offer.mode === "image");
/* JSX children render with a space between them; the page shows them without it. */
const text = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/([“(]) /g, "$1").replace(/ ([”)])/g, "$1").replace(/ ([.,])/g, "$1").replace(/(\d) × (\d)/g, "$1×$2");
const RUN_ID = "11111111-2222-4333-8444-555555555555";
const FRAME_SHA = "f".repeat(64);
const REF_SHA = "4".repeat(64);
const input = (sha, width = 1920, height = 1088) => ({ sha256: sha, ref: { filename: `${sha}.png`, subfolder: "lab/inputs", type: "output" }, width, height });

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof body === "string" ? JSON.parse(body) : body ?? null });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function settle() {
  for (let tick = 0; tick < 12; tick += 1) await new Promise((resolve) => setImmediate(resolve));
}

function field(tree, predicate, label) {
  const [node] = renderedNodes(tree, predicate);
  assert.ok(node, `no ${label}`);
  return node;
}

test("Use this frame: the scrubber counts the take's frames and Save frame N asks the server for that index", async () => {
  const requests = intercept((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}/frames`) return Response.json({ facts: { runId: RUN_ID, frames: 121, fps: 24, width: 1920, height: 1088, streamFormat: "yuv420p(tv, bt709/bt709/iec61966-2-1, progressive)", takeSha256: "e".repeat(64) } });
    if (url === "/api/lab/inputs" && init.method === "POST") {
      const frame = JSON.parse(init.body).fromTakeFrame.frame;
      return Response.json({ input: input(FRAME_SHA), origin: { kind: "take-frame", runId: RUN_ID, frame, ptsSeconds: frame / 24 } });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/take-frames"] });
  try {
    const { LabTakeFrames } = await runtime.load("@/components/rnd/lab/take-frames");
    const used = [];
    const animated = [];
    const draw = () => runtime.render(LabTakeFrames, { runId: RUN_ID, src: `/api/lab/runs/${RUN_ID}/playable`, onUseAsInput: (entry) => used.push(entry), onSendToVideo: (entry) => animated.push(entry) });
    draw();
    await runtime.flushEffects();
    assert.match(text(draw()), /frame 0 of 120 · 0\.000 s · 1920×1088/, "the take's own frame count");

    /*
     * The take plays in the Lab viewer from the Lab transport (2026-12-10): its scrub bar and frame steps move the
     * player, and Use this frame reads the frame the player then shows (the browser's `seeked`, fired here by hand).
     */
    const take = () => field(draw(), (node) => node.type === "video" && node.props["aria-label"] === "The take", "the take's player");
    const player = { duration: 121 / 24, currentTime: 0, paused: true, playbackRate: 1, muted: true, readyState: 4, seeking: false, loop: true, pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); } };
    take().props.ref.current = player;
    take().props.onLoadedMetadata({ currentTarget: player });
    const seeked = () => take().props.onSeeked({ currentTarget: player });
    field(draw(), (node) => node.type === "input" && node.props["aria-label"] === "Scrub the take", "the take's scrub bar").props.onChange({ target: { value: "393" } });
    seeked();
    assert.match(text(draw()), /frame 47 of 120/, "the scrub bar puts the player on a frame, and Use this frame reads it");
    await clickRendered(renderedButton(draw(), "+1 frame"));
    seeked();
    assert.equal(player.currentTime, 48.5 / 24, "one frame on, onto the middle of the frame");
    assert.match(text(draw()), /frame 48 of 120 · 2\.000 s/, "one frame on");
    assert.match(text(draw()), /frame 48 \/ 120/, "the transport's bar names the same frame");
    await clickRendered(renderedButton(draw(), "−1 frame"));
    await clickRendered(renderedButton(draw(), "−1 frame"));
    seeked();
    assert.match(text(draw()), /frame 46 of 120/, "and back");
    assert.equal(player.paused, true, "a scrub and a step leave the take paused on the frame");

    await clickRendered(renderedButton(draw(), "Save frame 46"));
    const saved = requests.filter((request) => request.url === "/api/lab/inputs" && request.method === "POST");
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].body, { fromTakeFrame: { runId: RUN_ID, frame: 46 } }, "the frame by index, and nothing else");
    const tree = draw();
    assert.match(text(tree), /Saved frame 46 \(1\.917 s\) as a Lab input\. This is the stored PNG\./);
    const shown = renderedNodes(tree, (node) => node.type === "img" && node.props.alt === "Saved frame 46");
    assert.equal(shown.length, 1);
    assert.match(shown[0].props.src, new RegExp(`filename=${FRAME_SHA}\\.png`), "the picture shown is the server's PNG");

    await clickRendered(renderedButton(draw(), "Use as input"));
    await clickRendered(renderedButton(draw(), "Animate →"));
    assert.equal(used[0].sha256, FRAME_SHA);
    assert.equal(animated[0].sha256, FRAME_SHA);
    const sendToShot = renderedNodes(draw(), (node) => node.type === "opaque-component" && String(node.props.component).endsWith("send-to-shot:LabSendToShot"));
    assert.deepEqual(sendToShot[0]?.props.source, { kind: "lab-input", sha256: FRAME_SHA }, "and it can go to a shot as that input");
    assert.equal(requests.filter((request) => request.method !== "GET").length, 1, "the page writes only through the input route");
  } finally {
    runtime.dispose();
  }

  const source = await readFile(new URL("../components/rnd/lab/take-frames.tsx", import.meta.url), "utf8");
  for (const capture of ["toDataURL", "toBlob", "getContext", "drawImage", "captureStream"]) {
    assert.ok(!source.includes(capture), `the frame is never captured from the page (${capture})`);
  }
});

test("Use this frame opens on a poster's cell when asked (the Runs inspector: an i2v take's last frame), paused there, and seeks once the player can", async () => {
  intercept((url) => {
    if (url === `/api/lab/runs/${RUN_ID}/frames`) return Response.json({ facts: { runId: RUN_ID, frames: 121, fps: 24, width: 1920, height: 1088, streamFormat: "yuv420p", takeSha256: "e".repeat(64) } });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/take-frames"] });
  try {
    const { LabTakeFrames } = await runtime.load("@/components/rnd/lab/take-frames");
    const draw = () => runtime.render(LabTakeFrames, { runId: RUN_ID, src: `/api/lab/runs/${RUN_ID}/playable`, startCell: 8 });
    /* The player before its metadata (readyState 0), then with it. */
    const player = { readyState: 0, currentTime: 0, paused: false, pause() { this.paused = true; } };
    const attach = (tree) => { const [video] = renderedNodes(tree, (node) => node.type === "video"); if (video?.props.ref) video.props.ref.current = player; return video; };
    attach(draw());
    await runtime.flushEffects();
    await settle();
    attach(draw());
    await runtime.flushEffects();
    assert.match(text(draw()), /frame 120 of 120 · 5\.000 s/, "the counter opens on the last frame, where the tile rests");
    assert.ok(renderedButton(draw(), "Save frame 120"), "and Use this frame is at that frame");
    assert.equal(player.currentTime, 0, "no seek before the player has its metadata");
    player.readyState = 1;
    attach(draw()).props.onLoadedMetadata();
    assert.equal(player.currentTime, (120 + 0.5) / 24, "then it seeks to the middle of frame 120's interval");
    assert.equal(player.paused, true, "paused there");
    const middle = runtime.render(LabTakeFrames, { runId: RUN_ID, src: `/api/lab/runs/${RUN_ID}/playable`, startCell: 4 });
    attach(middle);
    await runtime.flushEffects();
    assert.match(text(runtime.render(LabTakeFrames, { runId: RUN_ID, src: `/api/lab/runs/${RUN_ID}/playable`, startCell: 4 })), /frame 60 of 120/, "cell 4 is the middle frame, as the poster's");
  } finally {
    runtime.dispose();
  }
});

test("Send to shot lists shots without words, sends the source to that shot, shows a refusal verbatim, and puts the previous still back", async () => {
  let sent = false;
  let refuse = true;
  const requests = intercept((url, init) => {
    if (url === "/api/lab/sources/shots") {
      return Response.json({
        projects: [{
          projectId: "p1", name: "Love Has a Shape", rendering: false,
          shots: [
            { shotId: "s1", label: "01-wide", width: 1920, height: 1080, keyframe: { filename: "k.png", subfolder: "keyframe", type: "output" }, labStill: sent ? { labRunId: RUN_ID, sha256: "c".repeat(64), sentAt: "2026-09-27T12:00:00Z", canPutBack: true, clipMovesToTakes: true } : null },
            { shotId: "s2", label: "02-close", width: 1920, height: 1080, keyframe: null, labStill: null },
          ],
        }],
      });
    }
    if (url === "/api/projects/p1/shots/s1/keyframe/from-lab" && init.method === "POST") {
      if (refuse) {
        refuse = false;
        return Response.json({ error: "This project has a render in flight (render-stage running), so nothing was sent and the shot is unchanged." }, { status: 409 });
      }
      const body = JSON.parse(init.body);
      if (body.source) sent = true;
      if (body.op === "revert") sent = false;
      return Response.json({ shot: { id: "s1" } }, { status: body.source ? 201 : 200 });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/send-to-shot"] });
  try {
    const { LabSendToShot } = await runtime.load("@/components/rnd/lab/send-to-shot");
    const draw = () => runtime.render(LabSendToShot, { source: { kind: "lab-run", runId: RUN_ID } });
    draw();
    await clickRendered(renderedButton(draw(), "Send to shot…"));
    await settle();
    assert.match(text(draw()), /01-wide/);
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["aria-pressed"] !== undefined && text(node).includes("01-wide"), "shot 01-wide"));
    assert.match(text(draw()), /becomes the opening still of “01-wide” \(1920×1080\).*Its words are not changed/);

    await clickRendered(renderedButton(draw(), "Send to “01-wide”"));
    assert.match(text(draw()), /This project has a render in flight \(render-stage running\), so nothing was sent/, "the refusal, in the server's words");
    await clickRendered(renderedButton(draw(), "Send to “01-wide”"));
    await settle();
    const posts = requests.filter((request) => request.method === "POST");
    assert.deepEqual(posts.map((request) => request.url), ["/api/projects/p1/shots/s1/keyframe/from-lab", "/api/projects/p1/shots/s1/keyframe/from-lab"]);
    assert.deepEqual(posts[1].body, { source: { kind: "lab-run", runId: RUN_ID } }, "the source and nothing else");
    assert.match(text(draw()), /Sent\. “01-wide” now opens on this picture/);
    assert.match(text(draw()), /from the Lab · Run 11111111/);

    assert.match(text(draw()), /It has a clip made since the send\. Putting the previous still back moves that clip to the shot's past takes/, "said before the button is pressed");
    await clickRendered(renderedButton(draw(), "Put the previous still back"));
    await settle();
    assert.deepEqual(requests.filter((request) => request.method === "POST").at(-1).body, { op: "revert" });
    assert.match(text(draw()), /Put back\. “01-wide” opens on the still it had before the Lab, with the clip it had\. The clip made on the Lab still is in its past takes\./);
    assert.ok(!JSON.stringify(requests).includes("prompt"), "no words travel either way");
  } finally {
    runtime.dispose();
  }
});

test("Put a character in fills the form, and Render sends the two pictures in order, klein base's two-picture graph, 1920 × 1088, four seeds and exactly the edited words", async () => {
  const requests = intercept((url, init) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/inputs?kind=take-frame&limit=48") {
      return Response.json({ inputs: [{ input: { ...input(FRAME_SHA), byteLength: 4_000_000 }, origin: { kind: "take-frame", runId: RUN_ID, frame: 0, ptsSeconds: 0 }, createdAt: "2026-09-27T12:00:00Z", onDisk: true }] });
    }
    if (url === "/api/characters/adopted-pictures") {
      return Response.json({ characters: [{ characterId: "bw", name: "Bandwidth", view: "headshot", authority: "identity-source", ref: { filename: "upload-headshot.png", subfolder: "character-library/bw", type: "output" }, sha256: REF_SHA, byteLength: 10 }] });
    }
    if (url === "/api/characters/bw/lab-input" && init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), { view: "headshot" });
      return Response.json({ input: input(REF_SHA, 1024, 1024), origin: { kind: "character-reference", characterId: "bw", view: "headshot", authority: "identity-source" } });
    }
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [1, 2, 3, 4].map((n) => ({ runId: `${RUN_ID.slice(0, -1)}${n}`, status: "queued" })) }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({
    mountEffects: true,
    clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing", "@/components/rnd/lab/character-preset", "@/components/rnd/lab/picture-well"],
  });
  try {
    const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
    const draw = () => runtime.render(LabImageTab, { offer: SPARK_IMAGE, handoff: [], onHandoffConsumed() {}, onOpenRun() {} });
    draw();
    await runtime.flushEffects();

    assert.equal(field(draw(), (node) => node.props?.id === "lab-character-preset-words", "starting words").props.value, LAB_CHARACTER_PRESET_START_TEXT, "the starting words are shown, in a box");
    assert.equal(renderedButton(draw(), "Put these in the form").props.disabled, true, "nothing to fill until both pictures are chosen");

    await clickRendered(renderedButton(draw(), "a saved frame"));
    await settle();
    assert.match(text(draw()), /Run 11111111 · frame 0/, "a saved frame is listed with its Run and frame");
    await clickRendered(field(draw(), (node) => node.type === "button" && text(node).includes("Run 11111111 · frame 0"), "saved frame"));
    await clickRendered(renderedButton(draw(), "Show the characters"));
    await settle();
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["aria-pressed"] !== undefined && text(node).includes("Bandwidth · headshot"), "character"));
    await settle();

    await clickRendered(renderedButton(draw(), "Start from the study's exact words"));
    assert.equal(field(draw(), (node) => node.props?.id === "lab-character-preset-words", "starting words").props.value, LAB_CHARACTER_PRESET_STUDY_TEXT);
    const edited = "Replace the man in image 1 with the woman from image 2, lit by the kiln's low orange glow. The shelves of pots stay exactly as they are.";
    field(draw(), (node) => node.props?.id === "lab-character-preset-words", "starting words").props.onChange({ target: { value: edited } });
    await clickRendered(renderedButton(draw(), "Put these in the form"));
    assert.equal(field(draw(), (node) => node.props?.id === "lab-image-prompt", "prompt box").props.value, edited, "the words land in the prompt box, to be read there");
    assert.match(text(draw()), /In the form below: the engine, image 1 and image 2 in that order/);

    await clickRendered(renderedButton(draw(), "Render 4 seeds"));
    const [posted] = requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.ok(posted, "Render admits");
    const twoRef = SPARK_IMAGE.engines.find((engine) => engine.id === "flux2-klein-base").packages[2];
    assert.equal(posted.body.packageId, "flux2-klein-base-4b-edit-two-reference", "klein BASE, the house settings, as the study ran");
    assert.equal(posted.body.expectedRevision, twoRef.revisionId);
    assert.deepEqual(posted.body.inputs, [FRAME_SHA, REF_SHA], "image 1 the plate, image 2 the character");
    assert.deepEqual(posted.body.slotValues, { width: 1920, height: 1088 });
    assert.equal(posted.body.seeds.length, 4);
    assert.equal(new Set(posted.body.seeds).size, 4, "four different seeds");
    assert.equal(posted.body.prompt, edited, "exactly the edited words: nothing appended at queue time");
    assert.deepEqual(Object.keys(posted.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.ok(!JSON.stringify(posted.body).includes("Bandwidth"), "the character's name is nowhere in the request");
    assert.equal(requests.filter((request) => request.url === "/api/lab/inputs" && request.method === "POST").length, 0, "the saved frame was picked by digest, not copied again");
    assert.equal(requests.filter((request) => request.url === "/api/characters/bw/lab-input").length, 1, "only the character's picture was handed over");
  } finally {
    runtime.dispose();
  }
});

/*
 * The preset's four seeds land in the Image tab's "Latest image runs". A run card lays its rows on its
 * grid's subgrid (LAB_RUN_CARD_ROWS), so outside AlignedCards its prompt and actions were drawn over its
 * picture, on the live Spark's Image tab (captured 2026-09-27) and the Video tabs alike. Break-tested:
 * putting the Image tab's plain grid back fails this test; reverted.
 */
test("the Image tab lays its run cards in AlignedCards with the card's own rows, as Runs does; the Video tabs lay rail tiles", async () => {
  /* The card's own row list, read from its source (a .tsx module is not importable here). */
  const cardSource = await readFile(new URL("../components/rnd/lab/run-card.tsx", import.meta.url), "utf8");
  const LAB_RUN_CARD_ROWS = JSON.parse(/LAB_RUN_CARD_ROWS = (\[[^\]]*\]) as const/.exec(cardSource)[1]);
  assert.ok(LAB_RUN_CARD_ROWS.length >= 3);
  const run = {
    runId: RUN_ID, mode: "image", packageId: "flux2-klein-base-4b-edit-two-reference", sourceSha256: "b".repeat(64), prompt: "Replace the man in image 1", seed: 1,
    parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: null, createdAt: "2026-09-27T12:00:00Z", updatedAt: "2026-09-27T12:00:00Z",
    status: "succeeded", lastError: null, startedAt: null, finishedAt: null,
    output: { ref: { filename: "x.png", subfolder: "lab", type: "output" }, sha256: "c".repeat(64), byteLength: 1, mediaKind: "image" }, memoryPolicy: null,
  };
  intercept((url) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [run, { ...run, runId: RUN_ID.replace(/5$/, "6") }] });
    throw new Error(`unexpected ${url}`);
  });
  /* The run card runs for real here, so LAB_RUN_CARD_ROWS is its own value (an opaque module would hand the grid a stub). */
  const runtime = await componentRuntime({
    mountEffects: true,
    clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing", "@/components/rnd/lab/character-preset", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/run-card"],
  });
  try {
    const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
    runtime.render(LabImageTab, { offer: SPARK_IMAGE, handoff: [], onHandoffConsumed() {}, onOpenRun() {} });
    await runtime.flushEffects();
    const tree = runtime.render(LabImageTab, { offer: SPARK_IMAGE, handoff: [], onHandoffConsumed() {}, onOpenRun() {} });
    const grids = renderedNodes(tree, (node) => node.props?.style?.["--rows"] !== undefined && text(node).includes("Replace the man in image 1"));
    assert.equal(grids.length, 1, "the Image tab's run cards sit in one AlignedCards grid");
    assert.equal(grids[0].props.style["--rows"], LAB_RUN_CARD_ROWS.length, "with the card's own rows");
    assert.equal(renderedNodes(grids[0], (node) => node.type === "article").length, 2, "both cards in it");
  } finally {
    runtime.dispose();
  }
  const source = await readFile(new URL("../components/rnd/lab/video-tab.tsx", import.meta.url), "utf8");
  /* The Video tabs lay no run card since the workbench (2026-12-10): their takes are rail tiles (lab-workbench.tsx). */
  assert.doesNotMatch(source, /<LabRunCard\b/, "no run card on the Video tabs");
  assert.match(source, /<LabTakesRail\b[\s\S]*<LabRunRailTile\b/, "their takes are tiles in the takes rail");
});

test("where klein base does not run, the preset cannot fill the form", async () => {
  intercept((url) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({
    mountEffects: true,
    clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing", "@/components/rnd/lab/character-preset", "@/components/rnd/lab/picture-well"],
  });
  try {
    const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
    const draw = () => runtime.render(LabImageTab, { offer: RTX_IMAGE, handoff: [], onHandoffConsumed() {}, onOpenRun() {} });
    draw();
    await runtime.flushEffects();
    assert.match(text(draw()), /FLUX\.2 klein base does not run on this machine/);
    assert.equal(renderedButton(draw(), "Put these in the form").props.disabled, true);
  } finally {
    runtime.dispose();
  }
});
