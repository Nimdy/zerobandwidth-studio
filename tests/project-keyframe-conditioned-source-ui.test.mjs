import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";

const ref = (filename) => ({ filename, subfolder: "characters", type: "output" });
const sourceRef = ref("zero-headshot.png");
const bodyRef = ref("zero-full-body.png");
const ltxWorkflowPackages = await readLtxShotWorkflowPackages();
function fixture({ body = true, selected, cast = ["c1"] } = {}) {
  const shot = { ...mkShot({ id: "s1", index: 1 }), castMemberIds: cast, conditionedReferenceView: selected };
  return {
    ...mkProject([shot]), castPolicy: "single",
    castDescriptors: { c1: {
      name: "Zero", description: "A being made of filament and ribbons", image: sourceRef, turnarounds: [],
      sourceArtifact: {
        ref: sourceRef, artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64), byteLength: 4321,
        provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-04T00:00:00.000Z",
      },
      ...(body ? { viewArtifacts: { body: { ref: bodyRef, sha256: "b".repeat(64), byteLength: 9876 } } } : {}),
    } },
  };
}
function http(initial) {
  let project = structuredClone(initial);
  const requests = [];
  const admissions = [];
  return {
    requests, admissions,
    get project() { return project; },
    async fetch(url, options = {}) {
      const method = options.method ?? "GET";
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, method, body });
      const shot = project.shots[0];
      const root = `/api/projects/${project.id}/shots/${shot.id}`;
      if (url === root && method === "PATCH") {
        project = { ...project, shots: [{ ...shot, ...body }] };
        return Response.json({ shot: project.shots[0], project });
      }
      assert.equal(url, `${root}/keyframe/render/conditioned`);
      assert.equal(method, "POST");
      admissions.push({ ...shot });
      return Response.json({ runId: "conditioned-control", shot, project });
    },
  };
}
function propsFor(project) {
  return { project, shot: project.shots[0], artistMotionOnly: true, ltxWorkflowPackages, onUpdated() {}, onDeleted() {}, onProjectUpdated() {} };
}

// The former source/body picker was replaced by ShotCreativeEditor. Its exact
// image selection, missing-view recovery, pending/failed acceptance and reload
// properties execute in shot-creative-editor.test.mjs. Retain legacy editability.
test("Artist Motion Save changes edits a caption while an unchanged Full Body is missing", async (context) => {
  const server = http(fixture({ body: false, selected: "body" }));
  context.mock.method(globalThis, "fetch", server.fetch);
  const runtime = await componentRuntime();
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const props = propsFor(server.project);
  let tree = runtime.render(ShotCard, props);
  const [label] = renderedNodes(tree, (node) => node.type === "input" && node.props.value === props.shot.label);
  assert.ok(label);
  label.props.onChange({ target: { value: "Still editable with an unavailable body" } });
  tree = runtime.render(ShotCard, props);
  await clickRendered(renderedButton(tree, "Save changes"));
  assert.equal(server.requests.length, 1);
  assert.deepEqual(server.requests[0].body, { label: "Still editable with an unavailable body" });
  assert.equal(server.project.shots[0].conditionedReferenceView, "body");
  assert.equal(server.admissions.length, 0);
});
