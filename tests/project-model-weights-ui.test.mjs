/**
 * THE WEIGHTS, WHERE THE ARTIST SEES THEM (owner, 2026-12-09): the project's setting beside its video size, the
 * choice on a new piece on a machine that runs BF16, and the badge on a take that reads which weights made it. HTTP is
 * intercepted; no project is written.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { studioCapability } from "../lib/studio/kernel/capability.ts";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { forgetHostProfileReading } from "@/lib/system/host-profile-client";

const INT8 = "ltx25-i2v-two-stage";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const settle = async () => { for (let tick = 0; tick < 12; tick += 1) await new Promise((resolve) => setImmediate(resolve)); };

function systemAnswer(profileId) {
  return async (url) => String(url) === "/api/system"
    ? Response.json({ platform: { profileId } })
    : new Response("not here", { status: 404 });
}

async function weightsField(t, profileId, project) {
  t.mock.method(globalThis, "fetch", systemAnswer(profileId));
  forgetHostProfileReading();
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/project-model-weights"] });
  t.after(() => runtime.dispose());
  const { ProjectModelWeightsField } = await runtime.load("@/components/project-model-weights");
  const changes = [];
  const draw = () => runtime.render(ProjectModelWeightsField, { project, disabled: false, onChange: (value) => changes.push(value) });
  draw();
  await runtime.flushEffects();
  await settle();
  return { draw, changes };
}

const select = (tree) => renderedNodes(tree, (node) => node.type === "select" && node.props.id === "project-model-weights")[0];
const options = (tree) => renderedNodes(select(tree), (node) => node.type === "option");

test("on the Spark the setting offers BF16 and saves the choice; a BF16 project says how many shots it moves and what stays INT8", async (t) => {
  const shots = [{ id: "a", ltxPackageId: INT8 }, { id: "b", ltxPackageId: null }, { id: "c", ltxPackageId: "ltx25-i2v-bridge" }];
  const int8 = await weightsField(t, "dgx-spark", { shots, ltxPackageId: null, ltxModelWeights: "int8" });
  let tree = int8.draw();
  assert.equal(select(tree).props.value, "int8");
  assert.deepEqual(options(tree).map((node) => [node.props.value, node.props.disabled]), [["int8", false], ["bf16", false]]);
  select(tree).props.onChange({ target: { value: "bf16" } });
  assert.deepEqual(int8.changes, ["bf16"], "the choice goes to the project's owner");
  select(tree).props.onChange({ target: { value: "int8" } });
  assert.deepEqual(int8.changes, ["bf16"], "the value already saved writes nothing");

  const bf16 = await weightsField(t, "dgx-spark", { shots, ltxPackageId: null, ltxModelWeights: "bf16" });
  tree = bf16.draw();
  assert.equal(select(tree).props.value, "bf16");
  assert.match(text(tree), /2 of 3 shots render with BF16; the other 1 are on a lane with no BF16 weights/);
  assert.match(text(tree), /A Retake or an Extend of a take is INT8 either way, and clips already rendered keep the weights they were made with/);
});

test("off the Spark BF16 is shown and not offered; a project already on BF16 keeps showing what it is", async (t) => {
  const { draw } = await weightsField(t, "rtx5090", { shots: [], ltxPackageId: null, ltxModelWeights: null });
  const tree = draw();
  assert.equal(select(tree).props.value, "int8", "no stored weights reads as INT8");
  const bf16 = options(tree).find((node) => node.props.value === "bf16");
  assert.equal(bf16.props.disabled, true);
  assert.match(text(bf16), /not on this machine/);
});

test("a new piece asks for the weights only where they run, and sends the choice with the piece", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url, body: init?.body ? JSON.parse(init.body) : null }); return Response.json({ project: { id: "made" } }); });
  const runtime = await componentRuntime({ clientModules: ["@/components/studio/new-piece"] });
  t.after(() => runtime.dispose());
  const { NewPiece } = await runtime.load("@/components/studio/new-piece");
  const sections = (tree) => renderedNodes(tree, (node) => node.props?.["data-new-piece-weights"] !== undefined);

  assert.equal(sections(runtime.render(NewPiece, { capability: studioCapability() })).length, 0, "not asked where BF16 cannot run");

  const draw = () => runtime.render(NewPiece, { capability: studioCapability(), modelWeightsOffered: true });
  assert.equal(sections(draw())[0].props["data-new-piece-weights"], "int8", "INT8 until the artist picks");
  const choice = (id) => renderedNodes(draw(), (node) => node.props?.["data-model-weights"] === id)[0];
  await clickRendered(choice("bf16"));
  assert.equal(choice("bf16").props["aria-pressed"], true);
  renderedNodes(draw(), (node) => node.type === "input" && node.props.placeholder === "The Long Way Down")[0].props.onChange({ target: { value: "A BF16 piece" } });
  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && node.props.title?.startsWith("Creates the piece"))[0]);
  const created = calls.find((call) => call.url === "/api/projects");
  assert.ok(created, "the piece was posted");
  assert.equal(created.body.ltxModelWeights, "bf16");
});

test("a take's badge reads its own receipt: INT8 or BF16 from the files it loaded, and nothing while unread", async (t) => {
  const receipts = {
    "int8-run": { links: { "workflow-package": { latestEvent: { payload: { modelManifest: { artifacts: [
      { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors" },
      { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors" },
    ] } } } } } },
    "bf16-run": { links: { "workflow-package": { latestEvent: { payload: { modelManifest: { artifacts: [
      { role: "ltx-transformer", locator: "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors" },
      { role: "text-encoder", locator: "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors" },
    ] } } } } } },
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    const id = decodeURIComponent(String(url).replace("/api/receipts/", ""));
    return receipts[id] ? Response.json(receipts[id]) : new Response("no receipt", { status: 404 });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/take-weights-badge"] });
  t.after(() => runtime.dispose());
  const { TakeWeightsBadge } = await runtime.load("@/components/take-weights-badge");
  const badge = async (runId) => {
    runtime.render(TakeWeightsBadge, { runId });
    await runtime.flushEffects();
    await settle();
    return renderedNodes(runtime.render(TakeWeightsBadge, { runId }), (node) => node.props?.["data-take-weights"] !== undefined)[0] ?? null;
  };
  const int8 = await badge("int8-run");
  assert.equal(int8.props["data-take-weights"], "int8");
  assert.equal(text(int8), "INT8 weights");
  assert.match(int8.props.title, /comfy-int8-convrot/);
  assert.equal((await badge("bf16-run")).props["data-take-weights"], "bf16");
  assert.equal(await badge("missing-run"), null, "an unread receipt says nothing");
  assert.equal(await badge(null), null);
});
