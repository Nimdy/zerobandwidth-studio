/**
 * THE BRIEF STEP'S SOUND AND LENGTH, MOUNTED (components/project-sound-card.tsx; owner, 2026-11-16: "looks sloppy on
 * the sound and length"). GET /api/radio, PATCH /api/projects/:id and POST /api/projects/:id/song are intercepted.
 *
 * Held here:
 *   1. a length typed as 2:30, 150 or 2.5m is saved as seconds, and one outside 0:10 to the maximum is refused before
 *      anything is sent;
 *   2. the shelf's Use button appears only once a track is picked, is named after it, and posts exactly that file;
 *   3. once a song is attached, the length row says the song sets it and offers no edit that would not count.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { parseLengthInput } from "@/lib/projects/film-length";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const TRACKS = [{ file: "Ghost Tide.mp3", title: "Ghost Tide", url: "/ZeroBandwidth_Radio/Ghost%20Tide.mp3" }, { file: "Underwave.mp3", title: "Underwave", url: "/ZeroBandwidth_Radio/Underwave.mp3" }];

async function card(t, project) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/project-sound-card", "@/components/project-song"] });
  t.after(() => runtime.dispose());
  const calls = [];
  let current = project;
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    if (call.url === "/api/radio") return Response.json({ tracks: TRACKS });
    if (call.method === "PATCH" && call.url === `/api/projects/${project.id}`) { current = { ...current, ...call.body }; return Response.json({ project: current }); }
    if (call.method === "POST" && call.url === `/api/projects/${project.id}/song`) {
      current = { ...current, song: { name: "Ghost Tide", durationSeconds: 192, source: "radio" } };
      return Response.json({ project: current });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  const { ProjectSoundCard } = await runtime.load("@/components/project-sound-card");
  const draw = () => runtime.render(ProjectSoundCard, { project: current, onChanged: (next) => { current = next; } });
  const settle = async () => { for (let i = 0; i < 3; i++) { draw(); await runtime.flushEffects(); } return draw(); };
  await settle();
  return { draw, settle, calls, writes: () => calls.filter((call) => call.method !== "GET") };
}
const row = (tree, title) => renderedNodes(tree, (node) => node.props?.["data-sound-row"] === title)[0];

test("a length is read as a clock, plain seconds or minutes, and anything else is not a length", () => {
  assert.equal(parseLengthInput("2:30"), 150);
  assert.equal(parseLengthInput("150"), 150);
  assert.equal(parseLengthInput("2.5m"), 150);
  assert.equal(parseLengthInput("3 minutes"), 180);
  assert.equal(parseLengthInput("45s"), 45);
  for (const text of ["", "abc", "1:75", "3:00:00"]) assert.equal(parseLengthInput(text), null, text);
});

test("the length row saves a new target in seconds and refuses one outside the film's range before sending it", async (t) => {
  const view = await card(t, { ...mkProject([]), kind: "visual", targetDurationSeconds: 180 });
  assert.match(flat(row(view.draw(), "Length")), /3:00 target/);
  await clickRendered(renderedButton(row(view.draw(), "Length"), "Change"));
  const input = () => renderedNodes(view.draw(), (node) => node.props?.["aria-label"] === "Film length")[0];
  input().props.onChange({ target: { value: "5" } }); await view.settle();
  assert.equal(renderedButton(row(view.draw(), "Length"), "Save length").props.disabled, true);
  assert.match(flat(row(view.draw(), "Length")), /0:10 to/);
  input().props.onChange({ target: { value: "2:30" } }); await view.settle();
  await clickRendered(renderedButton(row(view.draw(), "Length"), "Save length")); await view.settle();
  assert.deepEqual(view.writes().map((call) => [call.method, call.url, call.body]), [["PATCH", "/api/projects/p", { targetDurationSeconds: 150 }]]);
  assert.match(flat(row(view.draw(), "Length")), /2:30 target/);
});

test("the shelf's Use button appears only once a track is picked, is named after it, and attaches exactly that file", async (t) => {
  const view = await card(t, { ...mkProject([]), kind: "visual", targetDurationSeconds: 180 });
  const song = () => row(view.draw(), "Music · optional");
  assert.equal(renderedNodes(song(), (node) => node.type === "button" && /^Use /.test(flat(node))).length, 0);
  const select = renderedNodes(song(), (node) => node.props?.["aria-label"] === "Pick a track from the radio shelf")[0];
  assert.match(flat(select), /Pick from the radio shelf \(2\)/);
  select.props.onChange({ target: { value: "Ghost Tide.mp3" } }); await view.settle();
  await clickRendered(renderedButton(song(), "Use “Ghost Tide”")); await view.settle();
  assert.deepEqual(view.writes().map((call) => [call.method, call.url, call.body]), [["POST", "/api/projects/p/song", { radio: "Ghost Tide.mp3" }]]);
  /* With a song attached the film is as long as the song, and the row says so instead of offering an edit. */
  const length = row(view.draw(), "Length");
  assert.match(flat(length), /3:12 · set by the song/);
  assert.equal(renderedNodes(length, (node) => node.type === "button").length, 0);
});

test("a Film leads with its length and offers music as optional; a music video leads with its song", async (t) => {
  const film = await card(t, { ...mkProject([]), kind: "visual", targetDurationSeconds: 180 });
  const filmRows = renderedNodes(film.draw(), (node) => node.props?.["data-sound-row"] !== undefined).map((node) => node.props["data-sound-row"]);
  assert.deepEqual(filmRows, ["Length", "Music · optional", "Voiceover · optional"]);
  assert.match(flat(film.draw()), /Length and sound/);
  const video = await card(t, { ...mkProject([]), kind: "music-video", targetDurationSeconds: 120 });
  const videoRows = renderedNodes(video.draw(), (node) => node.props?.["data-sound-row"] !== undefined).map((node) => node.props["data-sound-row"]);
  assert.deepEqual(videoRows, ["Song", "Length", "Voiceover · optional"]);
  assert.match(flat(video.draw()), /Song and length/);
});
