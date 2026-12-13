import { test } from "node:test";
import assert from "node:assert/strict";
import { trainingAuditPoseHistogram } from "@/lib/training/training-set-audit";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
const item = (yaw, pitch, extra = {}) => ({ role: "train", status: "measured", faces: [{ widthPx: 100, poseDeg: { yaw, pitch, roll: 0 } }], ...extra });

test("trainer angle histograms count signed bounds and keep unmeasured or ambiguous subjects unknown", () => {
  const items = [item(-15, 90), item(15.01, -45), item(-45, 0), item(75, -75), item(90, 15.01),
    item(91, NaN), item(0, 0, { faces: [] }), item(0, 0, { faces: [{ poseDeg: null }] }),
    item(0, 0, { faces: [item(0, 0).faces[0], item(0, 0).faces[0]] }),
    item(0, 0, { status: "measurement-unavailable" }), item(0, 0, { role: "validation" })];
  const result = trainingAuditPoseHistogram(items);
  assert.equal(result.trainItems, 10);
  assert.deepEqual(result.axes.map(row => [row.axis, row.bins.map(bin => bin.count), row.unknown]),
    [["yaw", [1, 2, 1, 1], 5], ["pitch", [1, 2, 1, 1], 5]]);
  assert.ok(result.axes.every(row => row.bins.reduce((n, b) => n + b.count, row.unknown) === result.trainItems));
  assert.ok(Object.isFrozen(result.axes[0].bins[0]));
  assert.deepEqual(trainingAuditPoseHistogram([]).axes.map(row => [row.bins.map(bin => bin.count), row.unknown]), [[[0,0,0,0],0], [[0,0,0,0],0]]);
});

test("the set inspection renders histogram counts from the recorded audit without changing its values", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/train/set-audit-view"] });
  try {
    const { AuditSummary } = await runtime.load("@/components/rnd/lab/train/set-audit-view");
    const audit = { items: [item(0, 0), item(-80, 40), item(0, 0, { status: "no-face", faces: [] }), item(0, 0, { role: "validation" })] };
    const original = structuredClone(audit);
    const tree = runtime.render(AuditSummary, { audit, current: false });
    const rows = renderedNodes(tree, node => node.props["data-audit-angle"]);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => renderedNodes(row, node => node.type === "td").map(node => Number(renderedText(node)))), [[1,0,0,1,1],[1,1,0,0,1]]);
    assert.deepEqual(audit, original);
    assert.ok(renderedNodes(tree, node => node.props["data-set-audit"] === "stale").length);
  } finally { runtime.dispose(); }
});
