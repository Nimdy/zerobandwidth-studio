/**
 * THE BRANCH THAT NEVER RAN (Visualize v2, Prism beat 1), in the Spec card.
 *
 * Every house LTX clip binds a negative into node 1008, wired through
 * LTXVConditioning to both CFGGuiders, and both run at cfg 1, where ComfyUI
 * drops the negative before the model is called (comfy/samplers.py:610).
 * Through the real bench model on the Lab's own two-stage template and the
 * real Spec card:
 *
 *   1. the accounting is read from the graph by LINK: each stage's guider, its
 *      cfg, and the text encoder its negative comes from through the
 *      conditioning node's slot 1; 0 negative passes across 8 + 3 steps, one
 *      encoder both stages share; the same answer on the graph with every
 *      node id renumbered;
 *   2. it counts what cfg 1 does NOT cover: cfg 3.5 makes a pass a step; cfg 1
 *      with SelfAttentionGuidance on the model path, or a *_cfg_pp sampler,
 *      makes a pass a step; a cfg that comes from a PrimitiveFloat is
 *      evaluated; a guider of another class is not counted (and the total
 *      says it cannot be);
 *   3. the encode time is the negative encoder's span in the flight record,
 *      and the card says whether the sealed log ring shows a model load in
 *      it, or that this is not recorded;
 *   4. the card shows the count, the steps, the encode seconds and the text's
 *      LENGTH, and never the negative's words.
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, run, restore):
 *   - the encoder found by the fixed id "1008" instead of by link fails
 *     test 1 on the renumbered graph;
 *   - following the conditioning node's positive input for slot 1 fails
 *     test 1 (the encoder is 1007);
 *   - cfg 1 counted as zero passes whatever the model path holds fails test 2;
 *   - the card printing the negative text fails test 4.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { componentRuntime, renderedText } from "./component-runtime.mjs";

const { benchModelFromReceipt } = await import("@/lib/lab/viz/bench-model");
const { negativeBranchAccounting } = await import("@/lib/lab/viz/negative-branch");

const RUN = "a1b2c3d4-0000-4000-8000-00000000000b";
/* A placeholder negative, as a project's preset would be bound. Never shown. */
const NEGATIVE = "placeholder negative preset of blurred smeared lanterns";

function template() {
  const graph = JSON.parse(readFileSync("templates/ltx25-lab-i2v-two-stage.json", "utf8"));
  graph["1008"].inputs.text = NEGATIVE;
  return graph;
}

function modelOf(graph) {
  return benchModelFromReceipt({
    status: "available", runId: RUN, run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
    links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
  });
}

/** Every node id replaced, every link rewritten: an accounting by id would break here. */
function renumbered(graph) {
  const ids = Object.keys(graph);
  const map = new Map(ids.map((id, index) => [id, String(7000 + index * 3)]));
  const out = {};
  for (const [id, node] of Object.entries(graph)) {
    const inputs = {};
    for (const [key, value] of Object.entries(node.inputs ?? {})) {
      inputs[key] = Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && map.has(value[0]) ? [map.get(value[0]), value[1]] : value;
    }
    out[map.get(id)] = { ...node, inputs };
  }
  return { graph: out, map };
}

test("the accounting is read from the graph by link: 0 negative passes across 8 + 3 steps, one shared encoder, the same on a renumbered graph", () => {
  const branch = negativeBranchAccounting(modelOf(template()), null);
  assert.deepEqual(branch.stages.map((stage) => [stage.index, stage.guider.classType, stage.guider.cfg, stage.steps, stage.negativePasses]), [[1, "CFGGuider", 1, 8, 0], [2, "CFGGuider", 1, 3, 0]]);
  assert.equal(branch.totalSteps, 11);
  assert.equal(branch.totalNegativePasses, 0);
  assert.equal(branch.sharedEncoder, true);
  assert.deepEqual(branch.stages.map((stage) => stage.negative.encoderNodeId), ["1008", "1008"]);
  assert.deepEqual(branch.stages[0].negative.via, ["1006 LTXVConditioning"], "through the conditioning node's negative slot");
  assert.equal(branch.stages[0].negative.textChars, [...NEGATIVE].length);
  assert.match(branch.stages[0].rule, /comfy\/samplers\.py:610/);
  assert.deepEqual(branch.stages[0].modelPath.at(-1), "UNETLoader", "the model path ends at its loader");

  const { graph, map } = renumbered(template());
  const moved = negativeBranchAccounting(modelOf(graph), null);
  assert.equal(moved.totalNegativePasses, 0);
  assert.equal(moved.totalSteps, 11);
  assert.deepEqual(moved.stages.map((stage) => stage.negative.encoderNodeId), [map.get("1008"), map.get("1008")], "found by link, whatever its id");
  assert.notEqual(map.get("1008"), "1008");
});

test("it counts what cfg 1 does not cover, and says when it cannot count", () => {
  const withGraph = (edit) => { const graph = template(); edit(graph); return negativeBranchAccounting(modelOf(graph), null); };
  const guided = withGraph((graph) => { graph["1022"].inputs.cfg = 3.5; });
  assert.deepEqual(guided.stages.map((stage) => stage.negativePasses), [8, 0]);
  assert.equal(guided.totalNegativePasses, 8);
  assert.match(guided.stages[0].rule, /cfg 3\.5/);

  const sag = withGraph((graph) => {
    graph["9001"] = { class_type: "SelfAttentionGuidance", inputs: { model: graph["1022"].inputs.model, scale: 0.5, blur_sigma: 2 } };
    graph["1022"].inputs.model = ["9001", 0];
  });
  assert.equal(sag.stages[0].negativePasses, 8, "cfg 1, but SelfAttentionGuidance turns the shortcut off");
  assert.match(sag.stages[0].rule, /SelfAttentionGuidance on the model path/);

  const cfgpp = withGraph((graph) => { graph["1113"].inputs.sampler_name = "euler_ancestral_cfg_pp"; });
  assert.deepEqual(cfgpp.stages.map((stage) => stage.negativePasses), [0, 3], "a *_cfg_pp sampler runs the negative at every step");

  const linked = withGraph((graph) => {
    graph["9002"] = { class_type: "PrimitiveFloat", inputs: { value: 1 } };
    graph["1110"].inputs.cfg = ["9002", 0];
  });
  assert.equal(linked.stages[1].guider.cfg, 1, "a cfg from a primitive is evaluated");
  assert.equal(linked.stages[1].negativePasses, 0);

  const other = withGraph((graph) => { graph["1022"].class_type = "MultimodalGuider"; });
  assert.equal(other.stages[0].negativePasses, null);
  assert.match(other.stages[0].rule, /MultimodalGuider has its own guidance rules/);
  assert.equal(other.totalNegativePasses, null, "one stage it cannot count makes the total uncountable");
});

function flightWith(spans, seal) {
  return { label: "flight record · live", t0: "2026-09-27T02:10:00.000Z", record: "sealed", projection: { spans }, seal };
}

test("the encode time is the negative encoder's span, and a sealed load line inside it is named", () => {
  const T0 = Date.parse("2026-09-27T02:10:00.000Z");
  const spans = [
    { nodeId: "1007", startMs: 100, endMs: 91_100, durationMs: 91_000, cached: false },
    { nodeId: "1008", startMs: 91_100, endMs: 93_400, durationMs: 2_300, cached: false },
  ];
  const plain = negativeBranchAccounting(modelOf(template()), flightWith(spans, null));
  assert.equal(plain.encode.nodeId, "1008");
  assert.equal(plain.encode.durationMs, 2_300);
  assert.equal(plain.encode.load.kind, "not recorded");
  const quiet = negativeBranchAccounting(modelOf(template()), flightWith(spans, { log: [{ tMs: T0 + 500, kind: "load-requested", line: "Requested to load LTXAVTEModel_" }] }));
  assert.equal(quiet.encode.load.kind, "none-in-log", "the load was in the positive's span, not this one");
  const loaded = negativeBranchAccounting(modelOf(template()), flightWith(spans, { log: [{ tMs: T0 + 91_300, kind: "load-requested", line: "Requested to load LTXAVTEModel_" }] }));
  assert.deepEqual(loaded.encode.load, { kind: "held", line: "Requested to load LTXAVTEModel_" });
  const cached = negativeBranchAccounting(modelOf(template()), flightWith([{ nodeId: "1008", startMs: 0, endMs: 0, durationMs: 0, cached: true }], null));
  assert.equal(cached.encode.cached, true);
  assert.match(negativeBranchAccounting(modelOf(template()), null).encode.source, /no flight record/);
});

test("the Spec card shows the count, the steps, the seconds and the negative's length, never its words", async () => {
  const bench = {
    runId: RUN, mode: "i2v", packageId: "ltx25-i2v-two-stage", revisionId: null, status: "succeeded", runSeed: 424242, createdAt: "2026-09-27T00:00:00Z", startedAt: null, finishedAt: null,
    model: modelOf(template()),
    manifest: { sha256: null, artifacts: [], totalBytes: null }, output: null,
    telemetry: { memory: null, engine: { comfyuiVersion: "0.34.0", pytorchVersion: null, pythonVersion: null, device: null, argv: null }, source: "x" },
    floors: null, memoryPolicy: null, receiptWindow: null,
  };
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/spec-card", "@/components/rnd/lab/viz/negative-branch-card"] });
  try {
    const { SpecCard } = await runtime.load("@/components/rnd/lab/viz/spec-card");
    const flight = flightWith([{ nodeId: "1008", startMs: 91_100, endMs: 93_400, durationMs: 2_300, cached: false }], null);
    const atlas = { tileWidth: 240, tileHeight: 128, columns: 15, rows: 9, frames: 121, stride: 1, quality: 85, width: 3600, height: 1152 };
    const card = renderedText(runtime.render(SpecCard, { bench, flight, take: { atlasUrl: `/api/lab/runs/${RUN}/pixels?kind=atlas&v=1`, atlas } })).replace(/\s+/g, " ");
    assert.match(card, /The branch that never ran/);
    assert.match(card, /negative branch 0 negative passes across 11 steps/);
    assert.match(card, /the take/);
    /* The test renderer puts a space around every element's text; the words and their order are what is held. */
    assert.match(card, /Yet its text encoder ran: node 1008 \( ?CLIPTextEncode ?\) ?, the one negative both stages read, spent 2\.3 s encoding the bound negative \(55 characters\)/);
    assert.match(card, /Whether the span holds a model load is not recorded/);
    assert.equal(card.includes("lanterns"), false, "the negative's words are never on the card");
    assert.equal(card.includes(NEGATIVE), false);
    assert.match(card, /Both stages: cfg 1: ComfyUI drops the negative before the model is called/, "one rule, said once for both stages");

    /* The Lab's own template binds no negative: the encode is of an empty text, and the card says so. */
    const empty = JSON.parse(readFileSync("templates/ltx25-lab-i2v-two-stage.json", "utf8"));
    const emptyCard = renderedText(runtime.render(SpecCard, { bench: { ...bench, model: modelOf(empty) }, flight, take: null })).replace(/\s+/g, " ");
    assert.match(emptyCard, /spent 2\.3 s encoding an EMPTY negative \(this graph binds no negative text\)/);
    assert.match(emptyCard, /the take's frames are not read yet/);
  } finally {
    runtime.dispose();
  }
});
