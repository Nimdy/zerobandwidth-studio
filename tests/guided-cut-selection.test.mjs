import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { viewUrl } from "@/lib/api-client";

function fixture() {
  const shots = [
    { ...mkShot({ id: "opening", index: 1 }), label: "Opening ring", keyframe: ref("opening.png") },
    { ...mkShot({ id: "closer", index: 2 }), label: "Closer ring", keyframe: ref("closer.png") },
  ];
  return mkProject(shots);
}
function filmstripShot(tree, index) {
  const nodes = renderedNodes(tree, (node) => node.type === "button" && node.props.title?.startsWith(`#${index} `));
  assert.equal(nodes.length, 1, "the actual timeline filmstrip must contain the requested shot button");
  return nodes[0];
}

test("selecting a shot on Guided Cut stays in Guided and previews that shot", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("selecting a shot must not make a request"));
  const runtime = await componentRuntime();
  const { GuidedTable } = await runtime.load("@/components/guided/guided-table");
  const project = fixture();
  const navigation = [];
  const props = { stage: { table: "cut" }, project, onProjectUpdated() {}, onOpenWorkshop: (...args) => navigation.push(args) };
  let tree = runtime.render(GuidedTable, props);
  await clickRendered(filmstripShot(tree, 2));
  tree = runtime.render(GuidedTable, props);
  assert.deepEqual(navigation, [], "a filmstrip click is selection, not a request to leave Guided");
  assert.match(filmstripShot(tree, 2).props.className, /ring-2 ring-accent/);
  const [preview] = renderedNodes(tree, (node) => node.type === "img" && node.props.alt === "Closer ring");
  assert.ok(preview, "the selected shot must be in the draft monitor");
  assert.equal(preview.props.src, viewUrl(project.shots[1].keyframe));
});

test("Guided Cut opens Workshop only from its explicit door and carries the selected shot", async () => {
  const runtime = await componentRuntime();
  const { GuidedTable } = await runtime.load("@/components/guided/guided-table");
  const project = fixture();
  const navigation = [];
  const props = { stage: { table: "cut" }, project, onProjectUpdated() {}, onOpenWorkshop: (...args) => navigation.push(args) };
  let tree = runtime.render(GuidedTable, props);
  await clickRendered(filmstripShot(tree, 2));
  tree = runtime.render(GuidedTable, props);
  await clickRendered(renderedButton(tree, "Open cut in Workshop ↗"));
  assert.deepEqual(navigation, [["timeline", "closer"]]);
});
