/**
 * THE ANIMATIC AS A FILE (#77's second pass): the ffmpeg plan, read without a
 * disk; and the export against the sandboxed store with the renderer scripted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";

const { animaticFfmpegArgs } = await import("@/lib/comfy/ffmpeg");
const { OUTPUT_DIR } = await import("@/lib/comfy/comfy-io");
const server = await import("@/lib/projects/storyboard-animatic-server");
const store = await import("@/lib/projects/store");
const { STORYBOARD_PANEL_HEIGHT, STORYBOARD_PANEL_WIDTH } = await import("@/lib/projects/storyboard-board-types");

const CANVAS = { width: 1440, height: 816, fps: 24 };

test("the ffmpeg plan: a looped still per sketch, a colour card per blank, the song last, cut to the holds", () => {
  const args = animaticFfmpegArgs(
    {
      frames: [
        { ref: { filename: "a.png", subfolder: "s", type: "output" }, seconds: 2, width: 1440, height: 816 },
        { ref: null, seconds: 3.5 },
        { ref: { filename: "c.png", subfolder: "s", type: "output" }, seconds: 1, width: 800, height: 800 },
      ],
      audio: { filename: "song.mp3", subfolder: "songs/p", type: "output" },
      ...CANVAS,
    },
    { frames: ["/out/s/a.png", null, "/out/s/c.png"], audio: "/out/songs/p/song.mp3", out: "/out/export/p/animatic-p.mp4" },
  );
  const joined = args.join("\n");
  assert.match(joined, /-loop\n1\n-framerate\n24\n-t\n2\.000\n-i\n\/out\/s\/a\.png/, "a sketch is a looped still held for its hold");
  assert.match(joined, /-f\nlavfi\n-t\n3\.500\n-i\ncolor=c=0x14181d:s=1440x816:r=24/, "a blank is a colour card of the same hold");
  assert.match(joined, /\[0:v\]scale=1440:816:force_original_aspect_ratio=increase,crop=1440:816,setsar=1,fps=24,format=yuv420p\[v0\]/, "matching art covers the canvas");
  assert.match(joined, /\[2:v\]scale=1440:816:force_original_aspect_ratio=decrease,pad=1440:816/, "off-aspect art is fitted, not cropped");
  assert.match(joined, /\[v0\]\[v1\]\[v2\]concat=n=3:v=1:a=0\[outv\]/);
  assert.match(joined, /-i\n\/out\/songs\/p\/song\.mp3/);
  assert.match(joined, /-map\n3:a\n-c:a\naac/, "the song is the last input and the only audio");
  assert.match(joined, /-t\n6\.500\n/, "the output is cut to the SUM OF THE HOLDS");
  assert.doesNotMatch(joined, /-shortest/, "never -shortest: an over- or under-run against the music must stay visible");
  assert.equal(args[args.length - 1], "/out/export/p/animatic-p.mp4");

  const silent = animaticFfmpegArgs(
    { frames: [{ ref: null, seconds: 2 }], audio: null, ...CANVAS },
    { frames: [null], audio: null, out: "/out/x.mp4" },
  ).join("\n");
  assert.doesNotMatch(silent, /-map\n\d+:a/, "no song, no audio map");
  assert.match(silent, /concat=n=1:v=1:a=0\[outv\]/);
});

test("the export plans every panel in order, uses the project song, stores the pointer, and counts blanks", async () => {
  const project = await store.createProject({ name: "Animatic export" });
  await store.createStoryboardBoard(project.id, "Board");
  const first = await store.addStoryboardPanel(project.id, { beat: "open", sketchPrompt: "a hall", holdSeconds: 2 });
  const second = await store.addStoryboardPanel(project.id, { beat: "close", sketchPrompt: "a door", holdSeconds: 3.5 });
  assert.ok(first && second);
  const songRef = { filename: "song_1.mp3", subfolder: `songs/${project.id}`, type: "output" };
  await store.setProjectSong(project.id, { ref: songRef, name: "Pulse Below", durationSeconds: 187.5, source: "radio", attachedAt: "t" });

  const calls = [];
  const deps = {
    render: async (input) => {
      calls.push(input);
      return {
        ref: { filename: `animatic-${input.slug}.mp4`, subfolder: `export/${input.slug}`, type: "output" },
        seconds: input.frames.reduce((s, f) => s + f.seconds, 0),
        blankFrames: input.frames.filter((f) => !f.ref).length,
      };
    },
    now: () => "2026-09-02T00:00:00.000Z",
  };

  const result = await server.exportStoryboardAnimatic(project.id, deps);
  assert.equal(result.outcome, "rendered", JSON.stringify(result));
  assert.equal(calls.length, 1);
  const plan = calls[0];
  assert.deepEqual(plan.frames.map((f) => [f.ref, f.seconds]), [[null, 2], [null, 3.5]], "panels in order, holds as planned, no art yet");
  assert.deepEqual(plan.audio, songRef, "the project song is the bed");
  assert.deepEqual([plan.width, plan.height, plan.fps, plan.slug], [STORYBOARD_PANEL_WIDTH, STORYBOARD_PANEL_HEIGHT, project.fps, project.slug]);

  assert.deepEqual(result.animatic, {
    ref: { filename: `animatic-${project.slug}.mp4`, subfolder: `export/${project.slug}`, type: "output" },
    createdAt: "2026-09-02T00:00:00.000Z",
    seconds: 5.5,
    panelCount: 2,
    blankPanels: 2,
    song: "Pulse Below",
  });
  assert.deepEqual(result.board.animatic, result.animatic, "the pointer is on the returned board");
  assert.deepEqual((await store.getStoryboardBoard(project.id)).animatic, result.animatic, "and persisted");

  /* A re-time changes the plan and nothing about the stored art. */
  await store.updateStoryboardPanel(project.id, first.id, { holdSeconds: 4 });
  const again = await server.exportStoryboardAnimatic(project.id, deps);
  assert.equal(again.animatic.seconds, 7.5);
  assert.deepEqual(calls[1].frames.map((f) => f.seconds), [4, 3.5]);

  /* Without a song the animatic is silent, and says so. */
  await store.setProjectSong(project.id, null);
  const silent = await server.exportStoryboardAnimatic(project.id, deps);
  assert.equal(calls[2].audio, null);
  assert.equal(silent.animatic.song, null);
});

test("an empty board and a project without a board are refused before anything renders", async () => {
  const calls = [];
  const deps = { render: async (input) => { calls.push(input); throw new Error("must not render"); }, now: () => "t" };
  const noBoard = await store.createProject({ name: "No board" });
  assert.deepEqual(await server.exportStoryboardAnimatic(noBoard.id, deps), { outcome: "not-found" });
  const emptyBoard = await store.createProject({ name: "Empty board" });
  await store.createStoryboardBoard(emptyBoard.id, "Board");
  assert.deepEqual(await server.exportStoryboardAnimatic(emptyBoard.id, deps), { outcome: "empty" });
  assert.deepEqual(await server.exportStoryboardAnimatic("00000000-0000-0000-0000-000000000000", deps), { outcome: "not-found" });
  assert.equal(calls.length, 0);
  assert.equal(Object.hasOwn(await store.getStoryboardBoard(emptyBoard.id), "animatic"), false, "nothing stored");
});

test("the board with an animatic pointer is still invisible to the panel source digest", async () => {
  const { storyboardPanelSourceSha256, storyboardPanelSourceSnapshot } = await import("@/lib/projects/storyboard-panel-contract");
  const { storyboardBoardStyleContract, storyboardBoardSketchFidelity, storyboardBoardSketchMedium, storyboardSceneSetting } = await import("@/lib/projects/storyboard-board-types");
  const project = await store.createProject({ name: "Digest" });
  await store.createStoryboardBoard(project.id, "Board");
  const panel = await store.addStoryboardPanel(project.id, { beat: "b", sketchPrompt: "p", holdSeconds: 2 });
  const before = await store.getStoryboardBoard(project.id);
  const digest = (board) => storyboardPanelSourceSha256(storyboardPanelSourceSnapshot(
    { id: project.id, width: project.width, height: project.height },
    board.panels.find((p) => p.id === panel.id),
    storyboardBoardStyleContract(board), storyboardBoardSketchFidelity(board), storyboardBoardSketchMedium(board),
    storyboardSceneSetting(board, 1),
  ));
  const after = await store.setStoryboardAnimatic(project.id, {
    ref: { filename: "a.mp4", subfolder: "export/x", type: "output" }, createdAt: "t", seconds: 2, panelCount: 1, blankPanels: 1, song: null,
  });
  assert.ok(after.animatic);
  assert.equal(digest(after), digest(before), "rendering the animatic moves no panel digest");
  await fs.rm(path.join(OUTPUT_DIR, "export"), { recursive: true, force: true });
});
