import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";

for (const scene of [1, undefined]) {
  test(`Edit opens the exact still editor for the selected ${scene === undefined ? "ungrouped" : "numbered"} scene`, async (context) => {
    context.mock.method(globalThis, "fetch", async () => assert.fail("opening a saved shot must not submit a request"));
    const scrolls = [];
    context.mock.method(globalThis, "setTimeout", (callback) => { scrolls.push(callback); return 0; });
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "guided", setItem() {} } });
    try {
      const target = { ...mkShot({ id: "target", index: 1, keyframe: ref("accepted.png"), clip: ref("current.mp4"), stage: "done", status: "completed" }), sceneNumber: scene };
      const other = mkShot({ id: "other", index: 2, sceneNumber: 2, keyframe: ref("other.png"), clip: ref("other.mp4"), stage: "done", status: "completed" });
      const project = mkProject([target, other], { castPolicy: "none", kind: "visual" });
      const runtime = await componentRuntime();
      const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
      const props = { initialProject: project, ltxWorkflowPackages: await readLtxShotWorkflowPackages() };
      let tree = runtime.render(ProjectWorkspace, props);
      await clickRendered(renderedButton(tree, "Edit"));
      tree = runtime.render(ProjectWorkspace, props);
      await clickRendered(renderedButton(tree, "Edit still direction"));
      tree = runtime.render(ProjectWorkspace, props);
      const editors = renderedNodes(tree, node => node.props.component === "@/components/shot-creative-editor:ShotCreativeEditor");
      assert.equal(editors.length, 1, "there is one creative editor, not a card hidden inside each scene");
      assert.equal(editors[0].props.shot.id, "target");
      assert.equal(renderedNodes(tree, node => node.props["data-stage"] === "still").length, 1);
      assert.equal(scrolls.length, 0, "selection does not depend on a delayed scroll into a collapsed scene");
    } finally {
      if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
      else delete globalThis.localStorage;
    }
  });
}
