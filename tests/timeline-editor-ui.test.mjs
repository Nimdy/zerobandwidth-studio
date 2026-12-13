import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const takeEdit = (file = "take.mp4") => ({ version: 1,
  source: { ref: ref(file), clipRunId: "run-a", sha256: "a".repeat(64), byteLength: 100,
    frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 },
  inFrame: 0, outFrame: 96, holdFrames: 0, outputFps: 24,
});

async function editor(t, { respond, initial } = {}) {
  let project = initial ?? mkProject([{ ...mkShot(), id: "shot-a", label: "Selected take", durationSeconds: 6,
    clip: ref("take.mp4"), clipRunId: "run-a", clipEdit: takeEdit() }], { timelineEditMode: { version: 1, fps: 24 } });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const request = { url, method: init.method ?? "GET", body: init.body && JSON.parse(init.body) };
    requests.push(request);
    if (respond) return respond(request, project);
    if (request.method === "GET") return Response.json({ edit: takeEdit(), expected: "take-cas" });
    return Response.json({ project: { ...project, shots: project.shots.map(shot => ({ ...shot, clipEdit: request.body.edit })) } });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-edit-panel", "@/components/timeline-edit-conversion", "@/components/timeline-beat-grid"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  let selected = "shot-a";
  const video = { currentTime: 0, readyState: 1, paused: true, dataset: { clip: "take.mp4" }, pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); } };
  function draw(next) {
    if (next) project = next;
    const tree = runtime.render(TimelineView, { project, selectedShotId: selected, onSelectShot(shot) { selected = shot.id; }, onProjectUpdated(updated) { project = updated; } });
    for (const node of renderedNodes(tree, node => node.type === "video" && node.props["data-clip"])) node.props.ref.current = video;
    return tree;
  }
  const commit = async () => { draw(); await runtime.flushEffects(); return draw(); };
  const change = (label, value) => {
    const [input] = renderedNodes(draw(), node => node.type === "input" && node.props["aria-label"] === label);
    assert.ok(input, label); input.props.onChange({ target: { value: String(value) } });
  };
  await commit();
  return { draw, commit, change, requests, video, project: () => project, dispose: () => runtime.dispose() };
}

test("mounted Timeline previews a timing conversion and saves only after explicit acceptance", async (t) => {
  let project = mkProject([{ ...mkShot(), id: "shot-a", durationSeconds: 6, clip: ref("take.mp4"), clipRunId: "run-a" }]);
  const edits = [{ shotId: "shot-a", edit: takeEdit() }];
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    requests.push({ url, method: init.method ?? "GET", body: init.body && JSON.parse(init.body) });
    if (!init.method) return Response.json({ projectId: project.id, expected: "conversion-cas", mode: { version: 1, fps: 24 }, edits, totalSeconds: 4, previousSeconds: 6 });
    return Response.json({ project: { ...project, timelineEditMode: { version: 1, fps: 24 }, shots: project.shots.map(shot => ({ ...shot, clipEdit: edits[0].edit })) } });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-edit-conversion"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: "shot-a", onSelectShot() {}, onProjectUpdated(updated) { project = updated; } });
  draw(); await runtime.flushEffects();
  await clickRendered(renderedButton(draw(), "Preview frame editing"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "GET");
  assert.match(renderedText(draw()), /6.*4.*seconds/);
  await clickRendered(renderedButton(draw(), "Use frame editing"));
  assert.deepEqual(requests[1], { url: `/api/projects/${project.id}/timeline-edit`, method: "POST", body: { action: "enable", expected: "conversion-cas", edits } });
  assert.deepEqual(project.timelineEditMode, { version: 1, fps: 24 });
  assert.equal(project.shots[0].durationSeconds, 6, "editorial conversion leaves requested generation duration alone");
});

test("mounted take editor saves exact trim and hold with its comparison token, preserving generation fields", async (t) => {
  let project = mkProject([{ ...mkShot(), id: "shot-a", label: "Selected take", durationSeconds: 6,
    clip: ref("take.mp4"), clipRunId: "run-a", clipEdit: takeEdit() }], { timelineEditMode: { version: 1, fps: 24 } });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const body = init.body && JSON.parse(init.body);
    requests.push({ url, method: init.method ?? "GET", body });
    if (!init.method) return Response.json({ edit: takeEdit(), expected: "take-cas" });
    return Response.json({ project: { ...project, shots: project.shots.map(shot => ({ ...shot, clipEdit: body.edit })) } });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-edit-panel", "@/components/timeline-edit-conversion"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: "shot-a", onSelectShot() {}, onProjectUpdated(updated) { project = updated; } });
  draw(); await runtime.flushEffects();
  await clickRendered(renderedButton(draw(), "Edit trim and hold"));
  for (const [label, value] of [["In frame", 24], ["Out frame (exclusive)", 72], ["Hold frames", 24]]) {
    const [input] = renderedNodes(draw(), node => node.type === "input" && node.props["aria-label"] === label);
    assert.ok(input, label); input.props.onChange({ target: { value: String(value) } });
  }
  assert.match(renderedText(draw()), /3\.000\s+seconds/);
  assert.equal(requests.length, 1, "draft preview makes no write");
  await clickRendered(renderedButton(draw(), "Save trim and hold"));
  assert.deepEqual(requests[1], { url: `/api/projects/${project.id}/shots/shot-a/timeline-edit`, method: "PUT",
    body: { expected: "take-cas", edit: { ...takeEdit(), inFrame: 24, outFrame: 72, holdFrames: 24 } } });
  assert.equal(project.shots[0].durationSeconds, 6);
});

test("Timeline saves a manual beat grid against the exact attached song and renders its beat positions", async (t) => {
  let project = mkProject([{ ...mkShot(), durationSeconds: 4 }], { song: { ref: ref("song.wav"), name: "Song",
    source: "upload", attachedAt: "2026-09-08T02:00:00.000Z", durationSeconds: 4 } });
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (!init.method) return new Response(new ArrayBuffer(0));
    const body = JSON.parse(init.body); writes.push({ url, body });
    return Response.json({ project: { ...project, song: { ...project.song, beatGrid: { version: 1, bpm: body.bpm, offsetSeconds: body.offsetSeconds } } } });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-beat-grid", "@/components/timeline-edit-conversion"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: null, onSelectShot() {}, onProjectUpdated(updated) { project = updated; } });
  draw(); await runtime.flushEffects();
  for (const [label, value] of [["Tempo (BPM)", 120], ["Beat offset (seconds)", 0.25]]) {
    const [input] = renderedNodes(draw(), node => node.type === "input" && node.props["aria-label"] === label);
    assert.ok(input, label); input.props.onChange({ target: { value: String(value) } });
  }
  await clickRendered(renderedButton(draw(), "Save beat grid"));
  assert.deepEqual(writes, [{ url: `/api/projects/${project.id}/timeline-edit`, body: { action: "beats", bpm: 120, offsetSeconds: 0.25,
    expectedSong: { ref: project.song.ref, attachedAt: project.song.attachedAt } } }]);
  const beats = renderedNodes(draw(), node => node.props["data-beat-seconds"] !== undefined);
  assert.deepEqual(beats.map(node => node.props["data-beat-seconds"]), [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75]);
});

test("Timeline measures the song's beats on demand, and never overwrites the typed grid", async (t) => {
  /*
   * THE PANEL THAT MAKES A DRIFTING SONG CUTTABLE.
   *
   * Eleven of the twenty-four radio tracks have no single tempo — Reality Bends
   * accelerates 124.5 to 129.0 BPM across its length — so the typed grid cannot
   * describe them and `projectBeatTimes` prefers a measurement when one exists
   * (MEASURED_REFERENCE 8bt).
   *
   * Three things are held here. Measuring is ASKED FOR, never automatic, because
   * it is tens of seconds of CPU and minutes with the stem option. The stem
   * option reaches the request rather than being a decorative checkbox. And the
   * panel reports the drift in the artist's terms — what a typed grid would have
   * cost — because "126.05 BPM" alone is actively misleading for a song that
   * never plays at 126.05.
   */
  let project = mkProject([{ ...mkShot(), id: "shot-a", label: "01-shot", durationSeconds: 5 }], {
    song: { ref: ref("song.wav"), name: "Reality Bends", source: "radio",
      attachedAt: "2026-09-22T02:00:00.000Z", durationSeconds: 283.2,
      beatGrid: { version: 1, bpm: 120, offsetSeconds: 0 } },
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (!String(url).includes("/song/beats")) return new Response(new ArrayBuffer(0));
    requests.push({ url: String(url), method });
    if (method === "DELETE") {
      const { measuredBeats: _gone, ...song } = project.song;
      project = { ...project, song };
      return Response.json({ project });
    }
    project = { ...project, song: { ...project.song, measuredBeats: {
      version: 1, times: [0.077, 0.553, 1.029, 1.505], bpm: 126.05, steady: false,
      constantGridWorstErrorSeconds: 1.0665, confidence: 4.229,
      trackedFrom: "full mix", measuredAt: "2026-09-22T03:00:00.000Z" } } };
    return Response.json({ project, measurement: {
      bpm: 126.05, steady: false, beatCount: 596, confidence: 4.229,
      constantGridWorstErrorSeconds: 1.0665, trackedFrom: "full mix", typeableOffsetSeconds: null,
      tempo: { start: 124.5, end: 129.0, min: 124.3, max: 129.05, spread: 4.21 },
      alternates: [{ bpm: 63.02, label: "half-time" }],
      verdict: "This song does not hold one tempo (124.5 to 129.0 BPM). A typed grid would put a cut 1.07 s from the beat at its worst, so the cut follows these 596 measured beats instead.",
    } });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-beat-measure", "@/components/timeline-edit-conversion"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: null, onSelectShot() {}, onProjectUpdated(updated) { project = updated; } });
  draw(); await runtime.flushEffects();

  /* MOUNTING MEASURES NOTHING. The analysis is CPU work the artist asks for. */
  assert.equal(requests.length, 0, "the panel must not measure on mount");
  assert.equal(project.song.measuredBeats, undefined);

  /* The stem option is a real choice and must reach the server. */
  const [stemBox] = renderedNodes(draw(), (node) =>
    node.type === "input" && node.props["aria-label"] === "Separate the drums first (slower, steadier)");
  assert.ok(stemBox, "the drum-separation option must be a mounted control");
  stemBox.props.onChange({ target: { checked: true } });

  await clickRendered(renderedButton(draw(), "Measure the beats"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.match(requests[0].url, /stem=1/, "the stem choice must reach the request");
  assert.equal(project.song.measuredBeats.times.length, 4, "the measurement must be stored on the song");
  assert.deepEqual(project.song.beatGrid, { version: 1, bpm: 120, offsetSeconds: 0 },
    "measuring must NOT overwrite the artist's typed tempo");

  /* The panel says what a typed grid would have cost, not just the BPM. */
  const text = renderedText(draw());
  assert.match(text, /does not hold one tempo/i);
  assert.match(text, /1\.07 s at worst/i, "the cost of a constant grid must be stated in seconds");
  assert.match(text, /one frame is 42 ms/i, "and against a frame, or the number means nothing");
  assert.match(text, /half-time/i, "the octave the analyser cannot settle must be offered");

  /* Clearing restores the typed grid as the thing the cut follows. */
  await clickRendered(renderedButton(draw(), "Use my typed grid instead"));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, "DELETE");
  assert.equal(project.song.measuredBeats, undefined);
  assert.deepEqual(project.song.beatGrid, { version: 1, bpm: 120, offsetSeconds: 0 },
    "the typed grid survives the whole round trip");
});

test("Timeline previews the beat cut before it writes, and only snaps on explicit acceptance", async (t) => {
  /*
   * THE CONTROL THAT REWRITES EVERY SHOT'S TIMING, mounted for real.
   *
   * Applying rewrites each shot's index, audio range and take length, and the
   * take length reaches the hashed keyframe snapshot — a remap mid-Run discards
   * an image the GPU already made. So the guarantee this holds is that reading
   * the preview sends a GET and writes NOTHING, and that the POST happens only
   * when the producer presses the second button.
   */
  let project = mkProject([{ ...mkShot(), id: "shot-a", label: "01-shot", durationSeconds: 5 }], {
    song: { ref: ref("song.wav"), name: "Reality Bends", source: "upload",
      attachedAt: "2026-09-22T02:00:00.000Z", durationSeconds: 60,
      beatGrid: { version: 1, bpm: 120, offsetSeconds: 0 } },
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (!String(url).includes("/beat-cut")) return new Response(new ArrayBuffer(0));
    requests.push({ url: String(url), method, body: init.body && JSON.parse(init.body) });
    if (method === "GET") {
      return Response.json({
        projectId: project.id, songName: "Reality Bends", songDurationSeconds: 60, bpm: 120, everyNBeats: 4,
        plan: { ok: true, endsAt: 5 },
        rows: [{ shotId: "shot-a", label: "01-shot", fromSeconds: null, toStart: 0, toEnd: 5, durationSeconds: 5, movedBySeconds: null }],
        undo: "Restore order brings the shot ORDER back. It does not restore the previous timing.",
      });
    }
    return Response.json({ ...project, shots: project.shots.map((shot) => ({ ...shot, audioStart: 0, audioEnd: 5 })) });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-beat-cut", "@/components/timeline-edit-conversion"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: null, onSelectShot() {}, onProjectUpdated(updated) { project = updated; } });
  draw(); await runtime.flushEffects();

  /* The divisor is a real producer choice; changing it clears any stale preview. */
  const [divisor] = renderedNodes(draw(), (node) => node.type === "select" && node.props["aria-label"] === "Cut every N beats");
  assert.ok(divisor, "the beat divisor must be a mounted control");
  divisor.props.onChange({ target: { value: "4" } });

  await clickRendered(renderedButton(draw(), "Preview"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "GET", "a preview must not be a write");
  assert.match(requests[0].url, /everyNBeats=4/, "the divisor must reach the request");
  assert.equal(project.shots[0].audioStart, null, "a preview must change no shot");

  /* The preview states the undo honestly before anything is accepted. */
  assert.match(renderedText(draw()), /does not restore the previous timing/i);

  await clickRendered(renderedButton(draw(), "Snap 1 cuts"));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, "POST");
  assert.deepEqual(requests[1].body, { everyNBeats: 4 });
  assert.equal(project.shots[0].audioStart, 0, "accepting must write the range");
  assert.equal(project.shots[0].audioEnd, 5);
});

test("source frame stepping drives the real draft preview and whole-take reset remains a draft until saved", async t => {
  const page = await editor(t);
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  page.change("Source frame", 47);
  await page.commit();
  assert.equal(page.video.currentTime, 47.5 / 24);
  await clickRendered(renderedButton(page.draw(), "Previous source frame")); await page.commit();
  assert.equal(page.video.currentTime, 46.5 / 24);
  await clickRendered(renderedButton(page.draw(), "Next source frame")); await page.commit();
  assert.equal(page.video.currentTime, 47.5 / 24);
  await clickRendered(renderedButton(page.draw(), "Set in here"));
  page.change("Out frame handle", 72); page.change("Hold frames", 12);
  await clickRendered(renderedButton(page.draw(), "Reset whole take")); await page.commit();
  assert.match(renderedText(page.draw()), /4\.000\s+seconds/);
  assert.equal(page.video.currentTime, 0.5 / 24);
  assert.equal(page.requests.length, 1);
  await clickRendered(renderedButton(page.draw(), "Save trim and hold"));
  assert.deepEqual(page.requests.at(-1).body.edit, takeEdit());
});

test("stale edit save preserves the draft and retries only the reviewed comparison token", async t => {
  let refuse = true;
  const page = await editor(t, { respond: (request, project) => request.method === "GET"
    ? Response.json({ edit: takeEdit(), expected: "reviewed-take" })
    : refuse ? Response.json({ error: "Selected take changed. Reload its edit." }, { status: 409 })
      : Response.json({ project: { ...project, shots: project.shots.map(shot => ({ ...shot, clipEdit: request.body.edit })) } }) });
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  page.change("Hold frames", 24);
  await clickRendered(renderedButton(page.draw(), "Save trim and hold"));
  assert.match(renderedText(page.draw()), /Selected take changed/);
  assert.match(renderedText(page.draw()), /5\.000\s+seconds/);
  assert.equal(page.project().shots[0].clipEdit.holdFrames, 0);
  refuse = false;
  await clickRendered(renderedButton(page.draw(), "Save trim and hold"));
  assert.deepEqual(page.requests.slice(1).map(request => request.body.expected), ["reviewed-take", "reviewed-take"]);
  assert.equal(page.project().shots[0].clipEdit.holdFrames, 24);
});

test("invalid trim bounds and fractional holds are refused before draft or save changes", async t => {
  const page = await editor(t);
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  for (const [label, invalid] of [["In frame", 96], ["Out frame (exclusive)", 0], ["Out frame handle", 97], ["Hold frames", -1], ["Hold frames", 0.5]]) {
    page.change(label, invalid);
    assert.match(renderedText(page.draw()), /Use whole frame numbers/);
  }
  await clickRendered(renderedButton(page.draw(), "Save trim and hold"));
  assert.deepEqual(page.requests.at(-1).body.edit, takeEdit());
});

test("the selected take trims to its saved song beat and holds to the next beat on the output frame grid", async t => {
  const initial = mkProject([{ ...mkShot(), id: "shot-a", durationSeconds: 6, clip: ref("take.mp4"), clipRunId: "run-a", clipEdit: takeEdit() }], {
    timelineEditMode: { version: 1, fps: 24 }, song: { ref: ref("song.wav"), name: "Song", source: "upload", attachedAt: "stamp", durationSeconds: 6,
      beatGrid: { version: 1, bpm: 120, offsetSeconds: 0 } },
  });
  const page = await editor(t, { initial });
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  page.change("Out frame (exclusive)", 85);
  await clickRendered(renderedButton(page.draw(), "Snap out to nearest beat"));
  assert.match(renderedText(page.draw()), /3\.500\s+seconds/);
  await clickRendered(renderedButton(page.draw(), "Hold to next beat"));
  assert.match(renderedText(page.draw()), /4\.000\s+seconds/);
  await clickRendered(renderedButton(page.draw(), "Save trim and hold"));
  assert.deepEqual(page.requests.at(-1).body.edit, { ...takeEdit(), outFrame: 84, holdFrames: 12 });
});

test("a replacement take at the same filename clears source inspection and remounts the verified bytes", async t => {
  const page = await editor(t);
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  page.change("Source frame", 47); await page.commit();
  const oldVideo = renderedNodes(page.draw(), n => n.type === "video" && n.props["data-clip"])[0];
  assert.equal(page.video.currentTime, 47.5 / 24);
  const replacementEdit = { ...takeEdit(), source: { ...takeEdit().source, clipRunId: "run-b", sha256: "b".repeat(64) }, inFrame: 24 };
  page.draw({ ...page.project(), shots: page.project().shots.map(shot => ({ ...shot, clipRunId: "run-b", clipEdit: replacementEdit })) });
  const tree = await page.commit();
  const newVideo = renderedNodes(tree, n => n.type === "video" && n.props["data-clip"])[0];
  assert.equal(page.video.currentTime, 24.5 / 24, "old source cursor cannot target the replacement take");
  assert.notEqual(newVideo.props.src, oldVideo.props.src, "same path with new verified bytes must bypass cached media");
  assert.match(newVideo.props.src, new RegExp("b".repeat(64)));
  assert.ok(renderedButton(tree, "Edit trim and hold"), "the old editor is unmounted with its old comparison token");
});

test("a save owns one request and an unmounted take cannot publish a late project response", async t => {
  let finish;
  const page = await editor(t, { respond: request => request.method === "GET"
    ? Response.json({ edit: takeEdit(), expected: "take-cas" })
    : new Promise(resolve => { finish = resolve; }) });
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  page.change("Hold frames", 24);
  const save = renderedButton(page.draw(), "Save trim and hold");
  const first = save.props.onClick();
  await save.props.onClick();
  assert.equal(page.requests.filter(request => request.method === "PUT").length, 1);
  const previous = page.project();
  const next = { ...previous, id: "another-project", name: "Another project" };
  page.draw(next); await page.commit();
  finish(Response.json({ project: { ...previous, name: "Late previous project" } }));
  await first; await page.commit();
  assert.equal(page.project().id, "another-project");
  assert.equal(page.project().name, "Another project");
});

test("frame handles and set-out stage edits while reload and cancel restore the saved cut without a write", async t => {
  const page = await editor(t);
  await clickRendered(renderedButton(page.draw(), "Edit trim and hold"));
  page.change("In frame handle", 12); page.change("Source frame", 71);
  await clickRendered(renderedButton(page.draw(), "Set out after this frame"));
  assert.match(renderedText(page.draw()), /2\.500\s+seconds/);
  await clickRendered(renderedButton(page.draw(), "Reload saved edit"));
  assert.match(renderedText(page.draw()), /4\.000\s+seconds/);
  page.change("Hold frames", 24);
  await clickRendered(renderedButton(page.draw(), "Cancel edits"));
  assert.ok(renderedButton(page.draw(), "Edit trim and hold"));
  assert.doesNotMatch(renderedText(page.draw()), /Unsaved trim/);
  assert.deepEqual(page.requests.map(r => r.method), ["GET", "GET"]);
});

test("conversion refuses missing clips, cancels without a write and retains a refused comparison for retry", async t => {
  let fail = true;
  const initial = mkProject([{ ...mkShot(), id: "shot-a", clip: ref("take.mp4"), clipRunId: "run-a" }]);
  const edits = [{ shotId: "shot-a", edit: takeEdit() }];
  const page = await editor(t, { initial, respond: (request, project) => request.method === "GET"
    ? Response.json({ projectId: project.id, expected: "conversion-review", mode: { version: 1, fps: 24 }, edits, totalSeconds: 4, previousSeconds: 6 })
    : fail ? Response.json({ error: "Cut changed. Preview it again." }, { status: 409 }) : Response.json({ project }) });
  await clickRendered(renderedButton(page.draw(), "Preview frame editing"));
  await clickRendered(renderedButton(page.draw(), "Cancel conversion"));
  assert.equal(page.requests.length, 1);
  assert.equal(renderedNodes(page.draw(), n => n.type === "button" && /Use frame editing/.test(renderedText(n))).length, 0);
  await clickRendered(renderedButton(page.draw(), "Preview frame editing"));
  await clickRendered(renderedButton(page.draw(), "Use frame editing"));
  assert.match(renderedText(page.draw()), /Cut changed/);
  fail = false;
  await clickRendered(renderedButton(page.draw(), "Use frame editing"));
  assert.deepEqual(page.requests.filter(r => r.method === "POST").map(r => r.body.expected), ["conversion-review", "conversion-review"]);
  page.draw({ ...initial, id: "missing-project", shots: [{ ...initial.shots[0], clip: null }] }); await page.commit();
  assert.equal(renderedButton(page.draw(), "Preview frame editing").props.disabled, true);
  assert.match(renderedText(page.draw()), /Every shot needs a selected clip/);
});

test("manual grid refuses invalid values, preserves a failed save, clears explicitly and resets with a replacement song", async t => {
  const song = { ref: ref("song.wav"), name: "Song", source: "upload", attachedAt: "first", durationSeconds: 6,
    beatGrid: { version: 1, bpm: 100, offsetSeconds: 0.5 } };
  const initial = mkProject([{ ...mkShot(), id: "shot-a" }], { song });
  const page = await editor(t, { initial, respond: (request, project) => request.method === "GET" ? new Response(new ArrayBuffer(0))
    : request.body.bpm !== null ? Response.json({ error: "The song changed. Reload its grid." }, { status: 409 })
      : Response.json({ project: { ...project, song: { ...song, beatGrid: undefined } } }) });
  for (const [label, value] of [["Tempo (BPM)", 19], ["Tempo (BPM)", 401], ["Beat offset (seconds)", -1], ["Beat offset (seconds)", 7]]) {
    page.change("Tempo (BPM)", 120); page.change("Beat offset (seconds)", 0);
    page.change(label, value);
    await clickRendered(renderedButton(page.draw(), "Save beat grid"));
    assert.match(renderedText(page.draw()), /Enter 20–400 BPM/);
  }
  assert.equal(page.requests.filter(r => r.method === "PUT").length, 0);
  page.change("Tempo (BPM)", 120); page.change("Beat offset (seconds)", 0);
  await clickRendered(renderedButton(page.draw(), "Save beat grid"));
  assert.match(renderedText(page.draw()), /The song changed/);
  assert.equal(page.project().song.beatGrid.bpm, 100);
  await clickRendered(renderedButton(page.draw(), "Clear beat grid"));
  assert.deepEqual(page.requests.at(-1).body, { action: "beats", bpm: null, offsetSeconds: 0, expectedSong: { ref: song.ref, attachedAt: "first" } });
  page.change("Tempo (BPM)", 210);
  page.draw({ ...initial, song: { ...song, ref: ref("second.wav"), attachedAt: "second", beatGrid: undefined } }); await page.commit();
  const [tempo] = renderedNodes(page.draw(), n => n.type === "input" && n.props["aria-label"] === "Tempo (BPM)");
  assert.equal(tempo.props.value, 120, "the previous song's unsaved tempo does not carry across attachment identity");
});

test("frame edit join controls save independent source handles and inspect both sides without legacy slow fitting", async t => {
  const incoming = { ...takeEdit(), inFrame:24, outFrame:72 };
  const initial=mkProject([
    {...mkShot(),id:"before",index:0,label:"Previous shot",clip:ref("before.mp4"),clipRunId:"run-a",clipEdit:takeEdit("before.mp4")},
    {...mkShot(),id:"shot-a",index:1,label:"Incoming shot",clip:ref("take.mp4"),clipRunId:"run-a",clipEdit:incoming},
  ],{timelineEditMode:{version:1,fps:24}});
  const page=await editor(t,{initial,respond(request,project){return request.method==="GET"?Response.json({edit:incoming,expected:"join-cas"}):Response.json({project:{...project,shots:project.shots.map(shot=>shot.id==="shot-a"?{...shot,clipEdit:request.body.edit}:shot)}});}});
  await clickRendered(renderedButton(page.draw(),"Edit trim and hold"));
  page.change("Video dissolve frames",6);page.change("Audio overlap frames",3);
  let tree=page.draw();
  assert.equal(renderedNodes(tree,node=>node.props?.["aria-label"]==="Start this take (seconds in)").length,0);
  assert.equal(renderedNodes(tree,node=>node.props?.["aria-label"]==="Dissolve into this shot (seconds)").length,0);
  await clickRendered(renderedButton(tree,"Inspect previous end"));
  tree=await page.commit();
  assert.equal(renderedNodes(tree,node=>node.type==="video"&&node.props["data-clip"])[0].props["data-clip"],"before.mp4");
  const overlay=renderedNodes(tree,node=>node.type==="video"&&node.props["data-timeline-overlap"])[0];
  assert.equal(overlay.props["data-timeline-overlap"],"shot-a");
  assert.equal(overlay.props["data-source-seconds"],23/24);
  assert.ok(Math.abs(overlay.props.style.opacity-5/6)<1e-8);
  await clickRendered(renderedButton(tree,"Inspect incoming start"));
  tree=await page.commit();
  assert.equal(renderedNodes(tree,node=>node.type==="video"&&node.props["data-timeline-overlap"]).length,0);
  assert.equal(page.video.currentTime,24.5/24);
  assert.equal(page.requests.length,1,"join comparison and draft controls never save implicitly");
  await clickRendered(renderedButton(tree,"Save trim and hold"));
  assert.deepEqual(page.requests.at(-1).body,{expected:"join-cas",edit:{...incoming,videoOverlapFrames:6,audioOverlapFrames:3}});
  assert.equal(page.project().shots[0].clipEdit.inFrame,0,"incoming edit cannot change its neighbour");
});

test("a refused overlap retains visible controls and disables save until its source handles are supplied", async t => {
  const incoming={...takeEdit(),inFrame:2,outFrame:72};
  const initial=mkProject([
    {...mkShot(),id:"before",index:0,clip:ref("before.mp4"),clipRunId:"run-a",clipEdit:takeEdit("before.mp4")},
    {...mkShot(),id:"shot-a",index:1,clip:ref("take.mp4"),clipRunId:"run-a",clipEdit:incoming},
  ],{timelineEditMode:{version:1,fps:24}});
  const page=await editor(t,{initial,respond(){return Response.json({edit:incoming,expected:"join-cas"});}});
  await clickRendered(renderedButton(page.draw(),"Edit trim and hold"));
  page.change("Video dissolve frames",6);
  assert.match(renderedText(page.draw()),/6 source pre-roll frames.*only 2/);
  assert.equal(renderedButton(page.draw(),"Save trim and hold").props.disabled,true);
  page.change("In frame",12);
  assert.equal(renderedButton(page.draw(),"Save trim and hold").props.disabled,false);
  assert.equal(page.requests.length,1);
});
