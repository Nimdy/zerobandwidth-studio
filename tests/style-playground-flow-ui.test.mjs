/**
 * THE STYLES PAGE AS A FLOW (2026-11-16, the owner: "it just feels off it was
 * never really completed").
 *
 * The page was reshaped into five numbered stages beside a held preview, with
 * the library under them, and the promise of that rework is that NOTHING THAT
 * IS SENT CHANGED. So these mount the real component with only HTTP stubbed and
 * hold the parts a presentation change could quietly break: the stages and the
 * library are drawn from the stored styles, an example fills the boxes and sends
 * nothing, nothing draws until Render preview is pressed, Render sends the scene
 * the producer can see, and Save and Delete send the bodies they always sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { STYLE_REFERENCE_SUBJECT, STYLE_SHOWCASE_SUBJECTS } from "@/lib/projects/style-input";
import { STYLE_PREVIEW_REFERENCE_SEED } from "@/lib/projects/style-preview-seed";

const listOf = (value) => (Array.isArray(value) ? value : String(value ?? "").split(",").map((tag) => tag.trim()).filter(Boolean));
/** A library entry as GET /api/styles returns it, from the words a writer was sent. */
const stored = (input) => ({
  note: "", motionBias: "", kind: "style", proof: null, proofPrompt: null, proofSeed: null, previews: [],
  previewRunId: null, previewError: null, demo: null, behaviour: null, builtin: false, proofStale: false,
  createdAt: "2026-11-16T09:00:00.000Z", updatedAt: "2026-11-16T09:00:00.000Z",
  ...input, tags: listOf(input.tags), styleTags: listOf(input.styleTags),
});
const ref = (filename) => ({ filename, subfolder: "style-library/inked", type: "output" });
const inked = stored({ id: "inked", name: "Saved lines", tags: ["Ink"], styleTags: ["fine lines"], note: "Quiet scenes." });
const far = stored({ id: "far", name: "Far away", kind: "shot", tags: ["Extreme Wide Shot"], styleTags: ["seen from far away"] });
const twoRenders = stored({
  ...inked,
  previews: [
    { runId: "run-new", ref: ref("new.png"), seed: 77001, prompt: "p2", subject: { ...STYLE_REFERENCE_SUBJECT }, createdAt: "2026-11-16T10:00:00.000Z" },
    { runId: "run-old", ref: ref("old.png"), seed: 77001, prompt: "p1", subject: { ...STYLE_REFERENCE_SUBJECT }, createdAt: "2026-11-16T09:30:00.000Z" },
  ],
});

/** The style routes, answered the way they answer, and every request recorded. */
function styleRoutes(t, initial) {
  const calls = [];
  let styles = initial.map((entry) => ({ ...entry }));
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "clearInterval", () => {});
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url === "/api/gpu/busy") return Response.json({ busy: null });
    if (url === "/api/styles") {
      if (method === "GET") return Response.json({ styles });
      assert.equal(method, "POST", "the library route takes a GET or a create");
      const style = stored({ ...body, id: `created-${styles.length + 1}` });
      styles = [style, ...styles];
      return Response.json({ style }, { status: 201 });
    }
    const match = /^\/api\/styles\/([^/]+)(\/[a-z]+)?$/.exec(url);
    assert.ok(match, `unexpected ${method} ${url}`);
    const [, id, tail] = match;
    const entry = styles.find((candidate) => candidate.id === id);
    if (tail === "/demo" && method === "GET") return Response.json({ style: entry, run: null, seconds: 16, openings: [] });
    if (tail === "/preview" && method === "POST") return Response.json({ phase: "queued", style: entry, runId: "preview-run", error: null });
    if (!tail && method === "PATCH") {
      const style = stored({ ...entry, ...body });
      styles = styles.map((candidate) => (candidate.id === id ? style : candidate));
      return Response.json({ style });
    }
    if (!tail && method === "DELETE") {
      styles = styles.filter((candidate) => candidate.id !== id);
      return Response.json({ ok: true });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  return { calls, sent: () => calls.filter((call) => call.method !== "GET") };
}

async function mount(t, styles) {
  const http = styleRoutes(t, styles);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/style-playground", "@/components/style-demo-review", "@/components/use-media-render-poll"] });
  t.after(() => runtime.dispose());
  const { StylePlayground } = await runtime.load("@/components/style-playground");
  const draw = () => runtime.render(StylePlayground, {});
  for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); }
  return { ...http, draw };
}

const byId = (tree, id) => {
  const found = renderedNodes(tree, (node) => node.props.id === id);
  assert.equal(found.length, 1, `one element #${id}`);
  return found[0];
};
const type = (draw, id, value) => byId(draw(), id).props.onChange({ target: { value } });
const composed = (tree) => renderedText(renderedNodes(tree, (node) => node.type === "pre")[0]);
const chosenKind = (tree) => renderedNodes(tree, (node) => node.props.role === "radio" && node.props["aria-checked"] === true).map(renderedText);
const cards = (tree) => renderedNodes(tree, (node) => node.type === "li" && renderedNodes(node, (child) => child.props["data-row"] === "actions").length === 1);
const cardTitle = (card) => renderedNodes(card, (node) => node.props["data-row"] === "title")[0];
const cardName = (card) => renderedText(renderedNodes(cardTitle(card), (node) => node.type === "p")[0]).trim();

test("the Styles page reads as five numbered stages beside the preview, and its library is drawn from the stored styles", async (t) => {
  const { draw, calls } = await mount(t, [inked, far]);
  const tree = draw();
  const stages = renderedNodes(tree, (node) => node.props["data-stage"] !== undefined)
    .map((node) => [node.props["data-stage"], renderedText(renderedNodes(node, (child) => child.type === "h3")[0]).trim()]);
  assert.deepEqual(stages, [[1, "Name it"], [2, "Describe how it looks"], [3, "Try it on a scene"], [4, "See it"], [5, "Keep it"]]);
  /* Four and five are inside the held Preview, the payoff column. */
  const preview = renderedNodes(tree, (node) => node.type === "section" && renderedNodes(node, (child) => child.type === "h2" && renderedText(child).trim() === "Preview").length === 1)[0];
  assert.deepEqual(renderedNodes(preview, (node) => node.props["data-stage"] !== undefined).map((node) => node.props["data-stage"]), [4, 5]);
  assert.match(renderedText(renderedNodes(tree, (node) => node.type === "a" && node.props.href === "#style-library")[0]), /Your library\s+·\s+2/);

  assert.deepEqual(cards(tree).map(cardName), ["Saved lines", "Far away"]);
  assert.match(renderedText(cardTitle(cards(tree)[1])), /Shot/, "every axis shown: each card says which it is");
  await clickRendered(renderedButton(draw(), "How it is shot 1"));
  assert.deepEqual(cards(draw()).map(cardName), ["Far away"]);
  await clickRendered(renderedButton(draw(), "Everything 2"));
  renderedNodes(draw(), (node) => node.props["aria-label"] === "Find a style")[0].props.onChange({ target: { value: "quiet" } });
  assert.deepEqual(cards(draw()).map(cardName), ["Saved lines"], "found by its note");
  renderedNodes(draw(), (node) => node.props["aria-label"] === "Find a style")[0].props.onChange({ target: { value: "nothing like it" } });
  assert.deepEqual(cards(draw()), []);
  assert.match(renderedText(draw()), /No style here matches\s+“nothing like it”/);
  assert.equal(calls.every((call) => call.method === "GET"), true, "reading and filtering the library sends nothing");
});

test("an example fills the visible boxes and sends nothing", async (t) => {
  const { draw, calls } = await mount(t, [inked]);
  await clickRendered(renderedButton(draw(), "Neon Street"));
  let tree = draw();
  assert.equal(byId(tree, "style-name").props.value, "Neon Street");
  assert.equal(byId(tree, "style-tags").props.value, "Cyberpunk, Neon Noir, Cinematic Photography");
  assert.equal(byId(tree, "style-treatment").props.value, "saturated magenta and cyan neon, anamorphic flare, deep blacks");
  assert.equal(byId(tree, "style-note").props.value, "Night exteriors where the city should feel awake.");
  assert.deepEqual(chosenKind(tree), ["How it is rendered"]);
  assert.match(composed(tree), /^\[Tags\]: Cyberpunk, Neon Noir, Cinematic Photography$/m);
  assert.match(composed(tree), /^\[Style\]: saturated magenta and cyan neon, anamorphic flare, deep blacks$/m);
  /* An untouched example is swapped for another without a question; the axis comes with it. */
  await clickRendered(renderedButton(draw(), "Far and Small"));
  tree = draw();
  assert.equal(byId(tree, "style-name").props.value, "Far and Small");
  assert.deepEqual(chosenKind(tree), ["How it is shot"]);
  assert.match(composed(tree), /\[Target\]:[^\n]*Extreme Wide Shot, seen from far away/);
  assert.doesNotMatch(composed(tree), /\[Style\]|\[Tags\]/);
  /* Typed words are not replaced without asking. */
  type(draw, "style-note", "My own note.");
  globalThis.confirm = () => false;
  t.after(() => { delete globalThis.confirm; });
  await clickRendered(renderedButton(draw(), "Neon Street"));
  assert.equal(byId(draw(), "style-note").props.value, "My own note.");
  assert.equal(calls.every((call) => call.method === "GET"), true, "an example writes nothing and draws nothing");
});

test("nothing renders on mount, and Render preview saves the unnamed draft then sends the scene the page shows", async (t) => {
  const { draw, calls, sent } = await mount(t, [twoRenders]);
  assert.equal(calls.some((call) => /\/preview$/.test(call.url)), false, "mounting draws nothing and reads no preview lane");
  assert.deepEqual(sent(), []);
  /* UI review 2026-12-12: with no words in step 2 the route refuses the style, and the page says so beside the button;
     the button no longer stays pressable to earn that refusal. */
  assert.equal(renderedButton(draw(), "Render preview").props.disabled, true, "no tags: nothing to render");
  type(draw, "style-tags", "Ink, Wash");
  assert.equal(renderedButton(draw(), "Render preview").props.disabled, false);
  const portrait = STYLE_SHOWCASE_SUBJECTS.find((scene) => scene.id === "portrait");
  await clickRendered(renderedButton(draw(), portrait.name));
  assert.equal(byId(draw(), "style-scene").props.value, portrait.design, "the scene button fills the visible Scene box");
  assert.deepEqual(sent(), [], "choosing a scene sends nothing");
  await clickRendered(renderedButton(draw(), "Render preview"));
  assert.deepEqual(sent(), [
    { url: "/api/styles", method: "POST", body: { name: "Ink", tags: "Ink, Wash", styleTags: "", note: "", motionBias: "", kind: "style" } },
    { url: "/api/styles/created-2/preview", method: "POST", body: { seed: STYLE_PREVIEW_REFERENCE_SEED, target: portrait.target, design: portrait.design } },
  ]);
});

test("Save and Delete send exactly the requests the page always sent", async (t) => {
  const { draw, sent } = await mount(t, [inked]);
  type(draw, "style-name", "Ink Study");
  type(draw, "style-tags", "Ink, Wash");
  type(draw, "style-treatment", "soft grey washes");
  await clickRendered(renderedButton(draw(), "Save style"));
  assert.deepEqual(sent(), [
    { url: "/api/styles", method: "POST", body: { name: "Ink Study", tags: "Ink, Wash", styleTags: "soft grey washes", note: "", motionBias: "", kind: "style" } },
  ]);
  assert.equal(byId(draw(), "style-name").props.value, "", "a saved new style clears the form");

  const saved = cards(draw()).find((card) => cardName(card) === "Saved lines");
  await clickRendered(renderedNodes(saved, (node) => node.type === "button" && renderedText(node).trim() === "Edit")[0]);
  assert.equal(byId(draw(), "style-name").props.value, "Saved lines");
  type(draw, "style-note", "Changed note.");
  await clickRendered(renderedButton(draw(), "Save changes"));
  assert.deepEqual(sent()[1], {
    url: "/api/styles/inked", method: "PATCH",
    body: { name: "Saved lines", tags: "Ink", styleTags: "fine lines", note: "Changed note.", motionBias: "", kind: "style" },
  });

  let answer = false;
  globalThis.confirm = () => answer;
  t.after(() => { delete globalThis.confirm; });
  const deleteOf = () => renderedNodes(cards(draw()).find((card) => cardName(card) === "Saved lines"), (node) => node.type === "button" && renderedText(node).trim() === "Delete")[0];
  await clickRendered(deleteOf());
  assert.equal(sent().length, 2, "a declined confirm deletes nothing");
  answer = true;
  await clickRendered(deleteOf());
  assert.deepEqual(sent()[2], { url: "/api/styles/inked", method: "DELETE", body: null });
  assert.deepEqual(cards(draw()).map(cardName), ["Ink Study"]);
});

test("Before / after puts the render drawn before the shown one beside it, and draws nothing", async (t) => {
  const { draw, calls } = await mount(t, [twoRenders]);
  await clickRendered(renderedButton(draw(), "Edit"));
  const pictures = () => renderedNodes(renderedNodes(draw(), (node) => node.props["data-stage"] === 4)[0], (node) => node.type === "figure")
    .map((figure) => [renderedText(renderedNodes(figure, (node) => node.type === "figcaption")[0]).replace(/\s+/g, " ").trim().split(" · ")[0], renderedNodes(figure, (node) => node.type === "img")[0].props.src]);
  assert.equal(pictures().length, 1);
  assert.match(pictures()[0][1], /new\.png/, "the newest render fills the frame");
  await clickRendered(renderedButton(draw(), "Before / after"));
  assert.deepEqual(pictures().map(([label]) => label), ["Before", "After"]);
  assert.match(pictures()[0][1], /old\.png/);
  assert.match(pictures()[1][1], /new\.png/);
  assert.equal(calls.every((call) => call.method === "GET"), true);
});
