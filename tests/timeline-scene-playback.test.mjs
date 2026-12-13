import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText, renderedButton } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

function fixture({ song = false, voiceover = false, audioSeconds = 8 } = {}) {
  const scenes = [2, 2, 1, 2];
  return mkProject(scenes.map((sceneNumber, index) => ({
    ...mkShot({ id: `shot-${index + 1}`, index: index + 1 }), sceneNumber,
    label: `Picture ${index + 1}`, durationSeconds: 2, keyframe: ref(`still-${index + 1}.png`),
    clip: ref(`clip-${index + 1}.mp4`), status: "completed", stage: "done",
  })), song || voiceover ? { [voiceover ? "voiceover" : "song"]: {
    ref: ref("song.wav"), name: "Audio bed", durationSeconds: audioSeconds, source: "upload", attachedAt: "2026-09-07",
  } } : {});
}
function namedButton(tree, label) {
  const matches = renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === label);
  assert.equal(matches.length, 1, `expected one actual button named ${label}`);
  return matches[0];
}
function scrub(tree, seconds) {
  const [ruler] = renderedNodes(tree, (node) => typeof node.props.onPointerDown === "function");
  assert.ok(ruler, "the rendered ruler owns scrubbing");
  ruler.props.onPointerDown({ button: 0, pointerId: 1, clientX: seconds * 10,
    currentTarget: { getBoundingClientRect: () => ({ left: 0 }), setPointerCapture() {} } });
}
function shotButton(tree, index) {
  const [button] = renderedNodes(tree, (node) => node.type === "button" && node.props.title?.startsWith(`#${index} `));
  assert.ok(button);
  return button;
}
function media() {
  return { currentTime: 0, paused: true, plays: 0, pauses: 0, readyState: 1,
    dataset: {}, play() { this.paused = false; this.plays++; return Promise.resolve(); },
    pause() { this.paused = true; this.pauses++; } };
}
async function setup(context, initial, { editedAudio = false, memoizeHooks = false, metadataOnlyOnMount = false } = {}) {
  let now = 10000;
  let nextRaf = 0;
  const frames = new Map();
  const originals = Object.fromEntries(["requestAnimationFrame", "cancelAnimationFrame", "window"].map((key) => [key, globalThis[key]]));
  globalThis.requestAnimationFrame = (callback) => { frames.set(++nextRaf, callback); return nextRaf; };
  globalThis.cancelAnimationFrame = (id) => { frames.delete(id); };
  globalThis.window = {};
  context.mock.method(performance, "now", () => now);
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, method: options.method ?? "GET" });
    return new Response(new ArrayBuffer(0));
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks, clientModules: editedAudio ? ["@/components/timeline-edit-audio"] : [] });
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  let project = initial;
  let selectedShotId = null;
  const selections = [];
  const audio = media();
  audio.duration = (initial.song ?? initial.voiceover)?.durationSeconds ?? Infinity;
  const decodedAudioSeconds = audio.duration;
  audio.ended = false;
  let audioTime = 0;
  Object.defineProperty(audio, "currentTime", {
    get: () => audioTime,
    set: (value) => {
      const end = Number.isFinite(audio.duration) ? audio.duration : decodedAudioSeconds;
      audioTime = Math.min(value, end);
      audio.ended = audioTime >= end;
    },
  });
  audio.play = function () {
    // Browsers restart an ended media element if play() is called at its end.
    if (this.ended) this.currentTime = 0;
    this.paused = false;
    this.plays++;
    return Promise.resolve();
  };
  let audioNode = null;
  const videos = new Map();
  const deliveredMetadata = new Set();
  const master = media();
  const extraAudio = new Map();
  const render = (next = project) => {
    project = next;
    const tree = runtime.render(TimelineView, { project, selectedShotId,
      onSelectShot(shot) { selectedShotId = shot.id; selections.push(shot.id); } });
    for (const node of renderedNodes(tree, (node) => node.type === "audio")) {
      if (node.props["data-timeline-audio"]) {
        const kind = node.props["data-timeline-audio"];
        if (!extraAudio.has(kind)) extraAudio.set(kind, { ...media(), duration: kind === "clip" ? 5 : project.voiceover.durationSeconds });
        node.props.ref.current = extraAudio.get(kind);
        node.props.onLoadedMetadata?.({ currentTarget: node.props.ref.current });
        continue;
      }
      node.props.ref.current = audio;
      audioNode = node;
    }
    for (const node of renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"])) {
      const file = node.props["data-clip"];
      if (!videos.has(file)) videos.set(file, { ...media(), dataset: { clip: file } });
      node.props.ref.current = videos.get(file);
      if (!metadataOnlyOnMount || !deliveredMetadata.has(file)) {
        node.props.onLoadedMetadata?.({ currentTarget: node.props.ref.current });
        deliveredMetadata.add(file);
      }
    }
    for (const node of renderedNodes(tree, n => n.type === "video" && !n.props["data-clip"])) node.props.ref.current = master;
    return tree;
  };
  async function commit(next) {
    render(next);
    await runtime.flushEffects();
    return render();
  }
  async function frame(seconds, { emitEnded = true } = {}) {
    now += seconds * 1000;
    if (audioNode && !audio.paused) {
      audio.currentTime += seconds;
      if (audio.ended) {
        audio.paused = true;
        if (emitEnded) audioNode.props.onEnded?.({ currentTarget: audio });
      }
    }
    const pending = [...frames];
    frames.clear();
    for (const [, callback] of pending) callback(now);
    return commit();
  }
  context.after(() => {
    runtime.dispose();
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    assert.ok(requests.every(({ url, method }) => method === "GET" && url.includes("song.wav")),
      "scene review must make no writes or render requests");
  });
  return { runtime, render, commit, frame, audio, videos, extraAudio, selections, master,
    pendingFrames: () => frames.size,
    elapse: (seconds) => { now += seconds * 1000; } };
}

test("scene rail follows contiguous blocks in cut order and Jump selects without playing", async (context) => {
  const project = fixture();
  project.shots.reverse(); // persisted array order is not film order; Shot.index is.
  const { commit, audio, selections } = await setup(context, project);
  let tree = await commit();
  const [rail] = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Scenes in cut order");
  assert.ok(rail, "the real timeline needs a scene rail");
  const jumps = renderedNodes(rail, (node) => node.type === "button" && node.props["aria-label"]?.startsWith("Jump to "));
  assert.deepEqual(jumps.map((node) => node.props["aria-label"]), [
    "Jump to Scene 2 · part 1", "Jump to Scene 1", "Jump to Scene 2 · part 2",
  ], "a repeated scene must not be merged across another scene");
  await clickRendered(namedButton(tree, "Jump to Scene 1"));
  tree = await commit();
  assert.equal(selections.at(-1), "shot-3");
  assert.match(renderedText(tree), /0:04\s*\/\s*0:08/);
  assert.equal(renderedButton(tree, "▶").props.disabled, false);
  assert.equal(audio.plays, 0, "Jump is navigation, not playback");
});

test("silent scene playback stops at its block boundary on the final shot", async (context) => {
  const { commit, frame, videos, selections } = await setup(context, fixture());
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 2 · part 1"));
  tree = await commit();
  assert.ok(renderedButton(tree, "⏸"));
  assert.equal(selections.at(-1), "shot-1");
  tree = await frame(2.5);
  assert.ok(renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"] === "clip-2.mp4").length);
  tree = await frame(2);
  assert.ok(renderedButton(tree, "▶"), "scene playback must stop before Scene 1 starts");
  assert.match(renderedText(tree), /0:04\s*\/\s*0:08/);
  assert.equal(selections.at(-1), "shot-2", "the parked preview must stay on the scene's last shot");
  assert.equal(videos.get("clip-2.mp4").paused, true);
  assert.ok(videos.get("clip-2.mp4").currentTime > 1.9 && videos.get("clip-2.mp4").currentTime < 2);
  assert.equal(videos.has("clip-3.mp4"), false, "the next scene must never be previewed during this scoped playback");
});

test("song-clock scene playback starts at the chosen block and clamps audio at its end", async (context) => {
  const { commit, frame, audio, selections } = await setup(context, fixture({ song: true }));
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 1"));
  tree = await commit();
  assert.equal(audio.currentTime, 4);
  assert.equal(audio.paused, false);
  assert.equal(selections.at(-1), "shot-3");
  tree = await frame(1);
  assert.equal(audio.currentTime, 5);
  assert.ok(renderedButton(tree, "⏸"), "song playback must not stop before the selected scene ends");
  tree = await frame(1.25);
  assert.equal(audio.currentTime, 6, "the song must stop at this scene's end, even when the clock overshoots");
  assert.equal(audio.paused, true);
  assert.ok(renderedButton(tree, "▶"));
  assert.equal(selections.at(-1), "shot-3");
});

test("the main transport leaves scene playback and continues the full sequence", async (context) => {
  const { commit, frame } = await setup(context, fixture());
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 2 · part 1"));
  tree = await commit();
  await clickRendered(renderedButton(tree, "⏸"));
  tree = await commit();
  assert.doesNotMatch(renderedText(tree), /Scene only:/, "pausing through main transport also leaves scene mode");
  await clickRendered(namedButton(tree, "Play Scene 2 · part 1"));
  tree = await commit();
  tree = await frame(4.1);
  assert.match(renderedText(tree), /Scene only:/);
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  assert.doesNotMatch(renderedText(tree), /Scene only:/, "main transport is the full cut");
  tree = await frame(1);
  assert.ok(renderedButton(tree, "⏸"), "the old scene boundary cannot stop full-cut playback");
  assert.ok(renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"] === "clip-3.mp4").length);
});

for (const action of ["scrub", "filmstrip"]) {
  for (const direction of ["before", "after"]) {
  test(`${action} within a scene preserves the range, and ${direction} it resumes the full cut`, async (context) => {
    const { commit, frame } = await setup(context, fixture());
    let tree = await commit();
    await clickRendered(namedButton(tree, direction === "after" ? "Play Scene 2 · part 1" : "Play Scene 1"));
    tree = await commit();
    if (action === "scrub") scrub(tree, direction === "after" ? 2 : 4);
    else await clickRendered(shotButton(tree, direction === "after" ? 2 : 3));
    tree = await commit();
    assert.match(renderedText(tree), /Scene only:/, "inside navigation must keep scene mode");
    tree = await frame(0.5);
    if (action === "scrub") scrub(tree, direction === "after" ? 5 : 1);
    else await clickRendered(shotButton(tree, direction === "after" ? 4 : 1));
    tree = await commit();
    assert.doesNotMatch(renderedText(tree), /Scene only:/, "outside navigation must clear scene mode");
    tree = await frame(0.5);
    assert.ok(renderedButton(tree, "⏸"), "the old end boundary must not rewind or stop an outside seek");
    const expectedTime = direction === "after" ? action === "scrub" ? "0:05" : "0:06" : action === "scrub" ? "0:01" : "0:00";
    assert.match(renderedText(tree), new RegExp(`${expectedTime}\\s*/\\s*0:08`),
      "silent playback must re-anchor at the explicit seek");
  });
  }
}

test("a reordered cut invalidates scene playback while a media-only refresh preserves it", async (context) => {
  const project = fixture({ song: true });
  const { commit, audio, frame } = await setup(context, project);
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 2 · part 1"));
  tree = await commit();
  const refreshed = { ...project, shots: project.shots.map((shot) => shot.id === "shot-2" ? { ...shot, clip: ref("replacement.mp4") } : { ...shot }) };
  tree = await commit(refreshed);
  assert.match(renderedText(tree), /Scene only:/, "project polling alone must not cancel scene playback");
  tree = await frame(2.5);
  assert.ok(renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"] === "replacement.mp4").length,
    "scene playback must use current shot media after a refresh");
  const reordered = { ...refreshed, shots: refreshed.shots.map((shot) => ({ ...shot,
    index: shot.id === "shot-2" ? 3 : shot.id === "shot-3" ? 2 : shot.index })) };
  tree = await commit(reordered);
  assert.doesNotMatch(renderedText(tree), /Scene only:/, "a range from the old edit must be invalidated");
  assert.ok(renderedButton(tree, "▶"));
  assert.equal(audio.paused, true, "reorder must stop the old scoped playback");
});

test("scene bands split timing gaps and isolate an overlapping scene's own preview", async (context) => {
  const project = fixture();
  project.shots = project.shots.slice(0, 3).map((shot, index) => ({ ...shot,
    audioStart: [0, 3, 1][index], audioEnd: [2, 5, 2][index] }));
  const { commit, frame, videos } = await setup(context, project);
  let tree = await commit();
  assert.ok(namedButton(tree, "Play Scene 2 · part 1"));
  assert.ok(namedButton(tree, "Play Scene 2 · part 2"), "a gap is not part of a contiguous scene band");
  await clickRendered(namedButton(tree, "Play Scene 1"));
  tree = await commit();
  tree = await frame(0.5);
  assert.ok(renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"] === "clip-3.mp4").length,
    "a scoped scene cannot display another scene occupying the same timeline time");
  assert.equal(videos.get("clip-3.mp4").paused, false);
  tree = await frame(0.6);
  assert.ok(renderedButton(tree, "▶"));
});

test("Jump leaves an active scene range and pauses the song at the requested scene", async (context) => {
  const { commit, audio } = await setup(context, fixture({ song: true }));
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 2 · part 1"));
  tree = await commit();
  await clickRendered(namedButton(tree, "Jump to Scene 2 · part 2"));
  tree = await commit();
  assert.doesNotMatch(renderedText(tree), /Scene only:/);
  assert.ok(renderedButton(tree, "▶"));
  assert.equal(audio.currentTime, 6);
  assert.equal(audio.paused, true);
});

for (const slot of ["song", "voiceover"]) {
  for (const scope of ["scene", "full cut"]) {
    test(`${scope} continues on wall time after its shorter ${slot} ends`, async (context) => {
      const { commit, frame, audio } = await setup(context, fixture({ [slot]: true, audioSeconds: 1.5 }));
      let tree = await commit();
      await clickRendered(scope === "scene" ? namedButton(tree, "Play Scene 2 · part 1") : renderedButton(tree, "▶"));
      tree = await commit();
      tree = await frame(1.5);
      assert.equal(audio.ended, true);
      assert.ok(renderedButton(tree, "⏸"), "ending the audio bed must not end the cut transport");
      tree = await frame(1);
      assert.match(renderedText(tree), /0:02\s*\/\s*0:08/, "wall time must advance after the audio stops");
      const end = scope === "scene" ? 4 : 8;
      tree = await frame(end - 2.5);
      assert.ok(renderedButton(tree, "▶"));
      assert.match(renderedText(tree), new RegExp(`0:0${end}\\s*/\\s*0:08`));
      assert.equal(audio.plays, 1, "the ended bed must never loop under the remaining cut");
    });

    test(`${scope} can start beyond its shorter ${slot} without replaying the bed`, async (context) => {
      const { commit, frame, audio } = await setup(context, fixture({ [slot]: true, audioSeconds: 2 }));
      let tree = await commit();
      if (scope === "scene") await clickRendered(namedButton(tree, "Play Scene 1"));
      else {
        scrub(tree, 4);
        tree = await commit();
        await clickRendered(renderedButton(tree, "▶"));
      }
      tree = await commit();
      tree = await frame(1);
      assert.match(renderedText(tree), /0:05\s*\/\s*0:08/, "playback must advance from the requested position beyond the bed");
      assert.equal(audio.plays, 0, "a start after the bed must not restart it from zero");
      tree = await frame(scope === "scene" ? 1 : 3);
      assert.ok(renderedButton(tree, "▶"));
    });
  }
}

test("pause, resume and media refresh preserve wall time after the bed ends", async (context) => {
  const project = fixture({ song: true, audioSeconds: 2 });
  const { commit, frame, audio, elapse } = await setup(context, project);
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  tree = await frame(2);
  tree = await frame(1);
  assert.match(renderedText(tree), /0:03\s*\/\s*0:08/);
  await clickRendered(renderedButton(tree, "⏸"));
  tree = await commit();
  tree = await frame(10);
  assert.match(renderedText(tree), /0:03\s*\/\s*0:08/, "paused wall time must not advance");
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  tree = await frame(1);
  assert.match(renderedText(tree), /0:04\s*\/\s*0:08/, "resume must re-anchor after time spent paused");
  const refreshed = { ...project, shots: project.shots.map((shot) => shot.id === "shot-3"
    ? { ...shot, clip: ref("refreshed.mp4") } : shot) };
  elapse(0.6); // A polling render can land between animation paints.
  tree = await commit(refreshed);
  tree = await frame(0.4);
  assert.match(renderedText(tree), /0:05\s*\/\s*0:08/, "media polling must preserve the handoff clock");
  assert.ok(renderedNodes(tree, (node) => node.type === "video" && node.props["data-clip"] === "refreshed.mp4").length);
  assert.equal(audio.plays, 1, "resume beyond the bed must not replay it");
});

test("pause and resume within the bed resume audio instead of stranding its clock", async (context) => {
  const { commit, frame, audio } = await setup(context, fixture({ song: true, audioSeconds: 6 }));
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 2 · part 1"));
  tree = await commit();
  tree = await frame(1);
  await clickRendered(renderedButton(tree, "⏸"));
  tree = await commit();
  tree = await frame(10);
  assert.equal(audio.currentTime, 1);
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  assert.equal(audio.paused, false, "resume inside the bed must start its audio again");
  tree = await frame(1);
  assert.equal(audio.currentTime, 2);
  assert.match(renderedText(tree), /0:02\s*\/\s*0:08/);
});

for (const action of ["scrub", "filmstrip"]) {
  test(`${action} can seek back into an ended bed and then beyond it during playback`, async (context) => {
    const { commit, frame, audio } = await setup(context, fixture({ song: true, audioSeconds: 3 }));
    let tree = await commit();
    await clickRendered(renderedButton(tree, "▶"));
    tree = await commit();
    tree = await frame(3);
    tree = await frame(1);
    if (action === "scrub") scrub(tree, 1);
    else await clickRendered(shotButton(tree, 1));
    tree = await commit();
    assert.equal(audio.paused, false, "seeking back inside the bed must resume its audio clock");
    tree = await frame(1);
    assert.equal(audio.currentTime, action === "scrub" ? 2 : 1);
    assert.match(renderedText(tree), new RegExp(`0:0${action === "scrub" ? 2 : 1}\\s*/\\s*0:08`));
    if (action === "scrub") scrub(tree, 6);
    else await clickRendered(shotButton(tree, 4));
    tree = await commit();
    assert.equal(audio.paused, true, "seeking beyond the bed must stop its audio clock");
    tree = await frame(1);
    assert.match(renderedText(tree), /0:07\s*\/\s*0:08/, "an active outside seek must re-anchor the wall clock");
  });
}

test("a scene beyond the bed uses its measured duration before browser metadata loads", async (context) => {
  const { commit, frame, audio } = await setup(context, fixture({ song: true, audioSeconds: 2 }));
  audio.duration = NaN;
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 1"));
  tree = await commit();
  tree = await frame(1);
  assert.match(renderedText(tree), /0:05\s*\/\s*0:08/);
  assert.equal(audio.plays, 0, "unknown browser duration cannot replay a bed whose measured length is known");
});

test("loaded audio duration owns the clock boundary when it differs from the stored bed length", async (context) => {
  const { commit, frame, audio } = await setup(context, fixture({ song: true, audioSeconds: 2 }));
  audio.duration = 5;
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 1"));
  tree = await commit();
  assert.equal(audio.currentTime, 4);
  assert.equal(audio.paused, false, "the actual loaded track still has audio at this point");
  tree = await frame(1);
  assert.equal(audio.ended, true);
  tree = await frame(1);
  assert.match(renderedText(tree), /0:06\s*\/\s*0:08/);
  assert.ok(renderedButton(tree, "▶"));
});

test("the animation tick can hand off before the browser dispatches its ended event", async (context) => {
  const { commit, frame } = await setup(context, fixture({ song: true, audioSeconds: 2 }));
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  tree = await frame(2, { emitEnded: false });
  tree = await frame(1);
  assert.match(renderedText(tree), /0:03\s*\/\s*0:08/, "an ended element cannot strand the RAF clock before its event arrives");
});

test("the ended event anchors at the actual audio end and cannot rewind a later outside seek", async (context) => {
  const { commit, frame, audio } = await setup(context, fixture({ song: true, audioSeconds: 2 }));
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  tree = await frame(0.5);
  // The media clock can advance between animation paints; use the event's
  // actual end position, not the last painted time or an inferred wall time.
  audio.currentTime = 2;
  audio.paused = true;
  const [bed] = renderedNodes(tree, (node) => node.type === "audio");
  bed.props.onEnded({ currentTarget: audio });
  tree = await commit();
  tree = await frame(0.5);
  assert.match(renderedText(tree), /0:02\s*\/\s*0:08/, "handoff must use the media clock's end position");
  scrub(tree, 6);
  tree = await commit();
  bed.props.onEnded({ currentTarget: audio });
  tree = await frame(1);
  assert.match(renderedText(tree), /0:07\s*\/\s*0:08/, "a late ended event cannot rewind an explicit seek beyond the bed");
});

test("full song playback parks a looped single-shot draft on the final in-cut frame", async context => {
  const project = fixture({ song: true, audioSeconds: 4 });
  project.shots = [{ ...project.shots[0], durationSeconds: 4 }];
  const { commit, frame, videos } = await setup(context, project);
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));await commit();
  // Actual browser failure: the independent draft video had looped while the
  // song transport reached its end. End handling must deliberately park it.
  videos.get("clip-1.mp4").currentTime = 0.181165;
  tree = await frame(4);
  assert.ok(renderedButton(tree, "▶"));
  assert.match(renderedText(tree), /0:04\s*\/\s*0:04/);
  assert.equal(videos.get("clip-1.mp4").paused, true);
  assert.equal(videos.get("clip-1.mp4").currentTime, 4 - 1 / project.shots[0].fps);
});

test("sequence playback never loops a take, so one that ends before its slot holds its last frame instead of flashing its opening", async context => {
  // Love Has a Shape, 2026-09-25: an 8.71 s pull-back in an 8.80 s slot looped
  // back to its opening close-up for the last frames before the cut.
  const project = fixture();
  const { commit } = await setup(context, project);
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  const drafts = renderedNodes(tree, node => node.type === "video" && typeof node.props["data-clip"] === "string" && node.props.autoPlay === true);
  assert.equal(drafts.length, 1, "one draft plays");
  assert.equal(drafts[0].props.loop, false);
});

test("full cut completion keeps the final shot and frame despite an earlier selected shot", async context => {
  const project = fixture();
  const { commit, frame, videos, selections } = await setup(context, project);
  let tree = await commit();
  await clickRendered(shotButton(tree, 1));tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));await commit();
  await frame(7);
  videos.get("clip-4.mp4").currentTime = 0.18;
  tree = await frame(1);
  assert.equal(selections.at(-1), "shot-4");
  assert.ok(renderedNodes(tree, node => node.type === "video" && node.props["data-clip"] === "clip-4.mp4").length);
  assert.equal(videos.get("clip-4.mp4").currentTime, 2 - 1 / project.shots[3].fps);
  assert.equal(videos.get("clip-4.mp4").paused, true);
});

test("full cut end parking uses the current final clip after a media refresh", async context => {
  const project = fixture();
  const { commit, frame, videos, selections } = await setup(context, project);
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶"));await commit();
  await frame(7);
  await commit({ ...project, shots: project.shots.map(shot => shot.id === "shot-4" ? { ...shot, clip: ref("latest-final.mp4") } : shot) });
  videos.get("latest-final.mp4").currentTime = 0.18;
  tree = await frame(1);
  assert.equal(selections.at(-1), "shot-4");
  assert.ok(renderedNodes(tree, node => node.type === "video" && node.props["data-clip"] === "latest-final.mp4").length);
  assert.equal(videos.get("latest-final.mp4").currentTime, 2 - 1 / project.shots[3].fps);
});

function editedFixture() {
  const project = fixture();
  project.timelineEditMode = { version: 1, fps: 24 };
  project.shots = project.shots.slice(0, 2).map((shot, index) => ({ ...shot,
    sceneNumber: index + 1, durationSeconds: 6, audioStart: 10 + index * 6, audioEnd: 16 + index * 6,
    clipRunId: `clip-run-${index}`, clipEdit: { version: 1,
      source: { ref: shot.clip, clipRunId: `clip-run-${index}`, sha256: "a".repeat(64), byteLength: 100,
        frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 },
      inFrame: index ? 0 : 24, outFrame: index ? 24 : 72, holdFrames: index ? 0 : 24, outputFps: 24,
    },
  }));
  return project;
}

test("edited playback shares contiguous frame timing, source trim and terminal hold without looping", async context => {
  const project = editedFixture();
  const { commit, frame, videos } = await setup(context, project);
  let tree = await commit();
  assert.match(renderedText(tree), /0:00\s*\/\s*0:04/, "edited layout ignores legacy generation windows");
  assert.equal(videos.get("clip-1.mp4").currentTime, 24.5 / 24, "paused preview seeks inside source frame 24, avoiding browser timestamp rounding");
  await clickRendered(renderedButton(tree, "▶"));
  tree = await commit();
  const [draft] = renderedNodes(tree, node => node.type === "video" && node.props["data-clip"] === "clip-1.mp4");
  assert.equal(draft.props.loop, false);
  assert.equal(videos.get("clip-1.mp4").paused, true, "edited pictures follow discrete cut frames, not an independent native video clock");
  tree = await frame(1);
  assert.equal(videos.get("clip-1.mp4").currentTime, 48.5 / 24, "output frame 24 maps to source frame 48");
  tree = await frame(1);
  assert.equal(videos.get("clip-1.mp4").currentTime, 71.5 / 24);
  assert.equal(videos.get("clip-1.mp4").paused, true, "terminal hold parks the final retained source frame");
  tree = await frame(1);
  assert.ok(renderedNodes(tree, node => node.type === "video" && node.props["data-clip"] === "clip-2.mp4").length);
  tree = await frame(1);
  assert.ok(renderedButton(tree, "▶"));
  assert.equal(videos.get("clip-2.mp4").currentTime, 23.5 / 24);
});

test("edited scene play stops on its held frame and scrubbing outside it exits the scene range", async context => {
  const { commit, frame, videos } = await setup(context, editedFixture());
  let tree = await commit();
  await clickRendered(namedButton(tree, "Play Scene 1")); await commit();
  tree = await frame(3);
  assert.ok(renderedButton(tree, "▶"));
  assert.equal(videos.get("clip-1.mp4").currentTime, 71.5 / 24);
  assert.equal(videos.get("clip-1.mp4").paused, true);
  scrub(tree, 3.5); tree = await commit();
  assert.equal(videos.get("clip-2.mp4").currentTime, 12.5 / 24);
  assert.doesNotMatch(renderedText(tree), /Playing Scene 1/);
  await clickRendered(renderedButton(tree, "▶")); await commit();
  tree = await frame(0.5);
  assert.equal(videos.get("clip-2.mp4").currentTime, 23.5 / 24);
});

test("edited preview samples mixed native fps and refuses an unverified replacement instead of legacy timing", async context => {
  const project = editedFixture();
  project.shots[0].clipEdit = { ...project.shots[0].clipEdit, source: { ...project.shots[0].clipEdit.source, fpsNumerator: 30 }, inFrame: 30, outFrame: 90, holdFrames: 24 };
  const { commit, frame, videos } = await setup(context, project);
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶")); await commit();
  tree = await frame(0.5);
  assert.equal(videos.get("clip-1.mp4").currentTime, 45.5 / 30);
  const stale = { ...project, shots: project.shots.map((shot, index) => index ? shot : { ...shot, clipRunId: "new-unverified-run" }) };
  tree = await commit(stale);
  assert.match(renderedText(tree), /Verify current takes/);
  assert.equal(renderedButton(tree, "▶").props.disabled, true);
  assert.equal(videos.get("clip-1.mp4").paused, true);
  assert.doesNotMatch(renderedText(tree), /0:22/);
});

test("mounted edited transport keeps song, narration and trimmed clip audio synchronized across a short bed and hold", async context => {
  const project = editedFixture();
  project.song = { ref: ref("song.wav"), name: "Song", source: "upload", attachedAt: "song", durationSeconds: 1, ambienceGain: 0.2 };
  project.voiceover = { ...project.song, ref: ref("voice.wav"), durationSeconds: 4 };
  project.shots[0].keepAmbience = true;
  const { commit, frame, audio, extraAudio, videos } = await setup(context, project, { editedAudio: true });
  let tree = await commit();
  await clickRendered(renderedButton(tree, "▶")); await commit();
  assert.equal(audio.paused, false);
  assert.equal(extraAudio.get("narration").paused, false);
  assert.equal(extraAudio.get("clip").paused, false);
  assert.equal(extraAudio.get("clip").volume, 0.2);
  tree = await frame(1);
  assert.equal(audio.paused, true);
  assert.equal(extraAudio.get("narration").currentTime, 1);
  tree = await frame(1);
  assert.equal(extraAudio.get("narration").currentTime, 2);
  assert.equal(extraAudio.get("clip").paused, true);
  assert.equal(extraAudio.get("clip").currentTime, 3);
  assert.equal(videos.get("clip-1.mp4").paused, true);
  scrub(tree, 0.5); await commit();
  assert.equal(extraAudio.get("clip").currentTime, 1.5);
  assert.equal(extraAudio.get("narration").currentTime, 0.5);
  await frame(0.5); // Deliver the short song's ended event at its actual boundary.
  tree = await frame(3);
  assert.equal(extraAudio.get("narration").paused, true);
  assert.equal(extraAudio.get("clip").paused, true);
  assert.ok(renderedButton(tree, "▶"));
});

test("scrubbing exactly to an edited cut end selects its final take and final exported frame", async context => {
  const project = editedFixture();
  project.finalCut = { ref: ref("master.mp4"), enhanced: false, clipCount: 2, createdAt: "now",
    timeline: [{ shotId: project.shots[0].id, start: 0, seconds: 3, fps: 24, startFrame: 0, frameCount: 72 },
      { shotId: project.shots[1].id, start: 3, seconds: 1, fps: 24, startFrame: 72, frameCount: 24 }] };
  const { commit, videos, master, selections } = await setup(context, project);
  let tree = await commit();
  await clickRendered(shotButton(tree, 1)); tree = await commit();
  scrub(tree, 4); tree = await commit();
  assert.equal(selections.at(-1), project.shots[1].id);
  assert.equal(videos.get("clip-2.mp4").currentTime, 23.5 / 24);
  assert.equal(master.currentTime, 3 + 23 / 24);
});

test("a one-frame edited master is never sought before its first frame", async context => {
  const project = editedFixture();
  project.shots = [{ ...project.shots[0], clipEdit: { ...project.shots[0].clipEdit, inFrame: 48, outFrame: 49, holdFrames: 0 } }];
  project.finalCut = { ref: ref("one-frame.mp4"), enhanced: false, clipCount: 1, createdAt: "now",
    timeline: [{ shotId: project.shots[0].id, start: 0, seconds: 1 / 24, fps: 24, startFrame: 0, frameCount: 1 }] };
  const { commit, master, videos } = await setup(context, project);
  let tree = await commit();
  scrub(tree, 0); tree = await commit();
  assert.equal(master.currentTime, 0);
  scrub(tree, 1 / 24); await commit();
  assert.equal(master.currentTime, 0);
  assert.equal(videos.get("clip-1.mp4").currentTime, 48.5 / 24);
});

test("edited playback lets a pending native seek finish and then catches up to the latest requested frame", async context => {
  const { commit, frame, videos } = await setup(context, editedFixture(), { memoizeHooks: true, metadataOnlyOnMount: true });
  let tree = await commit();
  const video = videos.get("clip-1.mp4");
  let position = video.currentTime;
  const writes = [];
  Object.defineProperty(video, "currentTime", { get: () => position, set(value) { position = value; writes.push(value); video.seeking = true; } });
  video.seeking = true;
  await clickRendered(renderedButton(tree, "▶")); await commit();
  tree = await frame(0.5); tree = await frame(0.5);
  assert.deepEqual(writes, [], "advancing cut frames must not cancel an already pending native seek");
  video.seeking = false;
  renderedNodes(tree, n => n.type === "video" && n.props["data-clip"] === "clip-1.mp4")[0].props.onSeeked({ currentTarget: video });
  tree = await frame(0);
  assert.deepEqual(writes, [48.5 / 24], "completion catches up to the latest source target, not every skipped target");
  tree = await frame(1);
  assert.deepEqual(writes, [48.5 / 24]);
  video.seeking = false;
  renderedNodes(tree, n => n.type === "video" && n.props["data-clip"] === "clip-1.mp4")[0].props.onSeeked({ currentTarget: video });
  await frame(0);
  assert.equal(writes.at(-1), 71.5 / 24);
});

test("rapid edited scrubs coalesce to the latest cursor and a detached seek cannot cancel current reconciliation", async context => {
  const { commit, frame, videos, runtime, pendingFrames } = await setup(context, editedFixture(), { memoizeHooks: true, metadataOnlyOnMount: true });
  let tree = await commit();
  const video = videos.get("clip-1.mp4");
  let position = video.currentTime;
  const writes = [];
  Object.defineProperty(video, "currentTime", { get: () => position, set(value) { position = value; writes.push(value); video.seeking = true; } });
  video.seeking = true;
  scrub(tree, 0.5); tree = await commit();
  scrub(tree, 1); tree = await commit();
  assert.deepEqual(writes, [], "pointer move uses the same pending native seek authority as playback");
  const complete = renderedNodes(tree, n => n.type === "video" && n.props["data-clip"] === "clip-1.mp4")[0].props.onSeeked;
  video.seeking = false;
  complete({ currentTarget: video });
  complete({ currentTarget: { ...media(), dataset: { clip: "detached.mp4" } } });
  await frame(0);
  assert.deepEqual(writes, [48.5 / 24]);
  video.seeking = false;
  complete({ currentTarget: video });
  assert.equal(pendingFrames(), 1);
  runtime.dispose();
  assert.equal(pendingFrames(), 0, "unmount cancels the pending presentation callback");
});
