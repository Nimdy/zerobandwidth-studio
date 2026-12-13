/**
 * ADD SOUND, MOUNTED (owner, 2026-12-08): the editor's Add sound popover asks what the sound is, where it comes from and
 * where it starts, then hands exactly that to the cut's own add (`onAdd`); it reads the ZB Radio list and writes nothing
 * itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

async function mount(context) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method ?? "GET" });
    if (String(url) === "/api/radio") return Response.json({ tracks: [{ file: "Closer Than Air.mp3", title: "Closer Than Air", url: "/x" }] });
    throw new Error(`no request expected: ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-add-sound"] });
  context.after(() => runtime.dispose());
  const { EditAddSound } = await runtime.load("@/components/editor/edit-add-sound");
  const asks = [];
  const draw = () => runtime.render(EditAddSound, { frame: 240, fps: 24, busy: false, onAdd: async (input) => { asks.push(input); return "Closer Than Air is on A3 · Narration from 10.0 s."; } });
  const settle = async () => { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  return { draw, settle, asks, requests };
}

test("Add sound: music from ZB Radio starts with the film; a voice starts at the playhead; the press hands exactly that to the cut", async (context) => {
  const f = await mount(context);
  await clickRendered(renderedButton(f.draw(), "♫ Add sound ▸"));
  await f.settle();
  assert.ok(renderedNodes(f.draw(), (node) => node.props["data-add-sound"] === "").length, "the popover opens");
  assert.deepEqual(f.requests.map((row) => row.url), ["/api/radio"], "it reads the radio list, and nothing else");
  assert.equal(renderedButton(f.draw(), "Add to A2 · Music").props.disabled, true, "nothing chosen yet");
  assert.equal(renderedButton(f.draw(), "With the film").props["aria-pressed"], true, "music starts with the film");
  await clickRendered(renderedButton(f.draw(), "Voice"));
  await f.settle();
  assert.equal(renderedButton(f.draw(), "At the playhead · 0:10").props["aria-pressed"], true, "a voice starts at the playhead");
  renderedNodes(f.draw(), (node) => node.props["aria-label"] === "A track from ZB Radio")[0].props.onChange({ target: { value: "Closer Than Air.mp3" } });
  await clickRendered(renderedButton(f.draw(), "Add to A3 · Narration"));
  await f.settle();
  assert.deepEqual(f.asks, [{ role: "voice", atFrame: 240, radio: "Closer Than Air.mp3" }]);
  assert.match(renderedText(f.draw()), /Closer Than Air is on A3 · Narration from 10\.0 s\./);
  assert.equal(f.requests.length, 1, "the popover itself wrote nothing");
});

test("Add sound: a file of the artist's own (a speech, a recording) is handed over as the file", async (context) => {
  const f = await mount(context);
  await clickRendered(renderedButton(f.draw(), "♫ Add sound ▸"));
  await f.settle();
  await clickRendered(renderedButton(f.draw(), "A file of mine"));
  const file = new File([new Uint8Array([1, 2, 3])], "My speech.wav");
  renderedNodes(f.draw(), (node) => node.props["aria-label"] === "A sound file of mine")[0].props.onChange({ target: { files: [file], value: "" } });
  await clickRendered(renderedButton(f.draw(), "Add to A2 · Music"));
  await f.settle();
  assert.equal(f.asks.length, 1);
  assert.equal(f.asks[0].file, file);
  assert.deepEqual([f.asks[0].role, f.asks[0].atFrame, f.asks[0].radio], ["music", 0, undefined]);
});
