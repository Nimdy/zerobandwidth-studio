import { test } from "node:test";
import assert from "node:assert/strict";
import { renderedNodes } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

for (const sceneNumber of [1, null]) {
  test(`a shot query opens the exact ${sceneNumber === null ? "ungrouped" : "numbered"} shot in Still after hydration`, async context => {
    const project = mkProject([{ ...mkShot({ id: "first" }), sceneNumber }, { ...mkShot({ id: "target", index: 2 }), sceneNumber }]);
    const client = await mountedArtistWorkspace(context, { search: "?shot=target", handle: (url, options) => {
      assert.equal(options.method ?? "GET", "GET", "deep-link hydration is read-only");
      if (url === "/api/projects/p/planning") return Response.json({ stages: [] });
      assert.equal(url, "/api/projects/p/active-work", "only the existing planning and job-ledger owners are read");
      return Response.json({ shots: [] });
    } });
    client.draw(project); await client.runtime.flushEffects();
    const tree = client.draw(project);
    const editors = renderedNodes(tree, node => node.props.component === "@/components/shot-creative-editor:ShotCreativeEditor");
    assert.equal(editors.length, 1);
    assert.equal(editors[0].props.shot.id, "target");
    assert.equal(renderedNodes(tree, node => node.props["data-stage"] === "still").length, 1);
    assert.deepEqual(client.requests.map(row => row.url).sort(), ["/api/projects/p/active-work", "/api/projects/p/planning"],
      "hydration reads each current planning and job-ledger owner once, without generation or project writes");
  });
}
test("a stale shot deep link keeps the existing project usable", async context => {
  const project = mkProject([mkShot({ id: "present" })]);
  const client = await mountedArtistWorkspace(context, { search: "?shot=deleted&stage=still" });
  client.draw(project); await client.runtime.flushEffects();
  const editor = renderedNodes(client.draw(project), node => node.props.component === "@/components/shot-creative-editor:ShotCreativeEditor")[0];
  assert.equal(editor.props.shot.id, "present");
});
