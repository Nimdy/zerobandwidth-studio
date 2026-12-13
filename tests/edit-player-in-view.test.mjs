import assert from "node:assert/strict";
import { test } from "node:test";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/**
 * THE EDIT STAGE LEADS WITH ITS PLAYER (2026-09-27). On the Spark the draft monitor of Love Has a Shape
 * sat 1,552px down, under the Trim, Manual beat grid, Measured beats and Song reading cards, and at scroll
 * 1500 its top was hidden under the pinned header. From xl it is held in the left column (STICKY_MEDIA)
 * beside the song, the transport, the timeline, the shot's review and then the cut's tools; below xl the
 * same order stacks, player first. With no song, one empty-state card holds the picker, where three bare
 * "Attach a song to…" lines sat outside any card (the Worlds Lab, 2026-09-26).
 */
const SONG_TOOLS = ["@/components/timeline-beat-grid", "@/components/timeline-beat-measure", "@/components/timeline-song-reading", "@/components/timeline-edit-conversion"];

async function mount(t, project) {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime({ clientModules: SONG_TOOLS });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const { STICKY_MEDIA } = await runtime.load("@/components/ui/primitives");
  const tree = runtime.render(TimelineView, { project, selectedShotId: "shot-a", onSelectShot() {}, onProjectUpdated() {} });
  return { tree, STICKY_MEDIA };
}

/** Every element in document order. */
function inOrder(tree) {
  const out = [];
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    out.push(node);
    walk(node.props.children);
  };
  walk(tree);
  return out;
}
const classOf = (node) => node.props.className ?? "";
const shot = () => ({ ...mkShot(), id: "shot-a", label: "Opening", clip: ref("take.mp4"), durationSeconds: 6 });

test("the Edit stage leads with its player, held in view from xl beside the song, the transport and the timeline, then the review and the cut's tools", async (t) => {
  const project = mkProject([shot()]);
  project.song = { ref: ref("song.mp3"), name: "The song", durationSeconds: 60, source: "upload", attachedAt: "2026-09-27T00:00:00.000Z" };
  const { tree, STICKY_MEDIA } = await mount(t, project);
  const nodes = inOrder(tree);
  const player = nodes.find((node) => node.props["data-edit-player"]);
  assert.ok(player, "a player column");
  assert.ok(classOf(player).includes(STICKY_MEDIA), "held in view from xl");
  const monitor = renderedNodes(player, (node) => node.type === "video" && node.props["data-clip"] === "take.mp4")[0];
  assert.ok(monitor, "the draft monitor is in it");
  const grid = nodes.find((node) => [node.props.children].flat(Infinity).includes(player));
  assert.match(classOf(grid), /\bxl:grid-cols-\[minmax\(0,6fr\)_minmax\(0,5fr\)\]/, "beside the rest, from xl, the screen the wider column (2026-11-16)");
  const at = (predicate, label) => { const index = nodes.findIndex(predicate); assert.ok(index >= 0, label); return index; };
  const playerAt = nodes.indexOf(player);
  const songAt = at((node) => node.props.component === "@/components/project-song:ProjectSong", "the song bar");
  const rulerAt = at((node) => typeof node.props.onPointerDown === "function", "the timeline's ruler");
  const reviewAt = at((node) => node.props["aria-label"] === "Start this take further in", "the shot's review");
  const gridToolAt = at((node) => node.props["aria-label"] === "Manual song beat grid", "the manual beat grid");
  assert.ok(playerAt < songAt && songAt < rulerAt && rulerAt < reviewAt && reviewAt < gridToolAt, "player, song, timeline, review, then the tools");
  assert.equal(nodes.filter((node) => node.props["data-empty-song"]).length, 0, "a song: no empty-state card");
});

test("with no song the Edit stage shows one empty-state card with the song picker in it, and no bare 'Attach a song' line", async (t) => {
  const { tree } = await mount(t, mkProject([shot()]));
  assert.doesNotMatch(renderedText(tree), /Attach a song to/, "none of the three bare lines");
  const cards = renderedNodes(tree, (node) => node.props["data-empty-song"]);
  assert.equal(cards.length, 1, "one card");
  assert.match(renderedText(cards[0]), /Cut to a song/, "it says what attaching one is for; the picker beside it says there is none yet");
  assert.equal(renderedNodes(cards[0], (node) => node.props.component === "@/components/project-song:ProjectSong" && node.props.slot === undefined).length, 1, "with the song picker in it");
  assert.equal(renderedNodes(tree, (node) => node.props["aria-label"] === "Manual song beat grid").length, 0, "no beat tools without a song");
});

test("each song tool renders nothing without a song: the Edit stage's one card speaks for all three", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime({ clientModules: SONG_TOOLS });
  t.after(() => runtime.dispose());
  for (const [specifier, name] of [["@/components/timeline-beat-grid", "TimelineBeatGrid"], ["@/components/timeline-beat-measure", "TimelineBeatMeasure"], ["@/components/timeline-song-reading", "TimelineSongReading"]]) {
    const component = (await runtime.load(specifier))[name];
    assert.equal(runtime.render(component, { project: mkProject([shot()]), onProjectUpdated() {} }), null, `${name}: no line of its own`);
  }
});

/*
 * NO MONITOR IS SQUEEZED UNDER ITS PICTURE (2026-09-27). The held column is never taller than the screen. Its draft
 * monitor could shrink (`min-h-0`) while the box its video sits in kept a 16:9 height, so with a final cut beneath
 * it the picture ran past the monitor's clipped edge and the native scrub bar went with it: 21px at 1366x768, 23px
 * at 1280x720, 17px at 1536x864 on the Spark's set-pieces project. Neither monitor shrinks; the held column scrolls.
 */
test("with a final cut under the draft, neither monitor in the held column shrinks: the column scrolls instead", async (t) => {
  const project = mkProject([shot()]);
  project.finalCut = { ref: ref("master.mp4"), createdAt: "2026-09-27T00:00:00.000Z", enhanced: false, clipCount: 1 };
  const { tree, STICKY_MEDIA } = await mount(t, project);
  const player = inOrder(tree).find((node) => node.props["data-edit-player"]);
  assert.ok(classOf(player).includes(STICKY_MEDIA), "the held column");
  const monitors = [player.props.children].flat(Infinity).filter((child) => child && typeof child === "object" && child.type !== "opaque-component");
  const draft = monitors.find((node) => renderedNodes(node, (inner) => inner.type === "video" && inner.props["data-clip"] === "take.mp4").length > 0);
  const master = monitors.find((node) => renderedNodes(node, (inner) => inner.type === "video" && String(inner.props.src ?? "").includes("master.mp4")).length > 0);
  assert.ok(draft, "the draft monitor is a child of the held column");
  assert.ok(master, "and so is the final cut");
  for (const [name, monitor] of [["draft", draft], ["final cut", master]]) {
    assert.match(classOf(monitor), /(^|\s)shrink-0(\s|$)/, `the ${name} monitor keeps its height`);
  }
});

/*
 * THE CUT PLAYS LIKE A FILM (2026-11-16). The draft monitor is a screen: its ▶ plays the whole cut through the
 * transport's own toggle (the transport's button turns to ⏸ and the screen's ▶ goes), and a bar under the picture
 * shows each shot as a segment in its own length. Nothing new plays, seeks or writes.
 */
test("the screen's play button plays the whole cut through the transport, and the cut's progress shows each shot in its length", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime({ clientModules: SONG_TOOLS });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const project = mkProject([shot(), { ...mkShot(), id: "shot-b", index: 2, label: "Second", clip: ref("second.mp4"), durationSeconds: 3, status: "approved" }]);
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: "shot-a", onSelectShot() {}, onProjectUpdated() {} });
  let tree = draw();
  const screenPlay = renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Play the whole cut")[0];
  assert.ok(screenPlay, "the screen offers the cut");
  const player = inOrder(tree).find((node) => node.props["data-edit-player"]);
  assert.ok(inOrder(player).includes(screenPlay), "on the draft monitor");
  const progress = renderedNodes(tree, (node) => node.props["data-cut-progress"] !== undefined)[0];
  const segments = [progress.props.children].flat(Infinity).filter((child) => child && typeof child === "object");
  assert.equal(segments.length, 2, "one segment per shot");
  const widths = segments.map((segment) => Number.parseFloat(segment.props.style.width));
  assert.ok(Math.abs(widths[0] / widths[1] - 2) < 0.01, `each in its own length: ${widths.join(", ")}`);
  await screenPlay.props.onClick();
  tree = draw();
  assert.equal(renderedNodes(tree, (node) => node.props["aria-label"] === "Play the whole cut").length, 0, "while the cut plays the screen's ▶ is gone");
  assert.ok(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "⏸").length === 1, "and the transport says it is playing");
});
