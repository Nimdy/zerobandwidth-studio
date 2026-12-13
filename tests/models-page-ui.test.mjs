/**
 * THE MODELS PAGE, BY WHAT EACH MODEL DOES IN A FILM (components/models-browser.tsx, 2026-11-17), rendered with the
 * REAL workflow catalog: its manifests decide which installed file a workflow on this machine loads, so the answer at
 * the top, a card's status and the open model all come from the declarations every gate reads, never from a fixture.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { getWorkflowCatalog } from "@/lib/comfy/workflow-catalog";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const SPARK = { profile: "dgx-spark", label: "DGX Spark" };
const RTX5090 = { profile: "rtx5090", label: "RTX 5090" };
const KLEIN_BASE = "diffusion_models/flux-2-klein-base-4b.safetensors";

/** Every file any catalog manifest names, listed as ComfyUI lists them, by folder. */
function everyManifestFile(catalog, without = []) {
  const folders = {};
  for (const artifact of catalog.artifacts) {
    for (const model of artifact.modelManifest?.artifacts ?? []) {
      if (without.includes(model.locator)) continue;
      const [folder, ...rest] = model.locator.split("/");
      (folders[folder] ??= new Set()).add(rest.join("/"));
    }
  }
  return Object.fromEntries(Object.entries(folders).map(([folder, files]) => [folder, [...files]]));
}

async function page(t, props) {
  const runtime = await componentRuntime({ clientModules: ["@/components/models-browser", "@/components/workflow-catalog-browser"] });
  t.after(() => runtime.dispose());
  const { ModelsBrowser } = await runtime.load("@/components/models-browser");
  return { draw: (more = {}) => runtime.render(ModelsBrowser, { online: true, comfyUrl: "http://comfy.invalid", ...props, ...more }) };
}

const card = (tree, locator) => renderedNodes(tree, (node) => node.type === "button" && node.props["data-model"] === locator)[0];
const hero = (tree) => renderedNodes(tree, (node) => node.props["data-model-hero"] !== undefined)[0];

test("the answer names a model a workflow on this machine needs and ComfyUI does not list, and the page opens on it", async (t) => {
  const catalog = await getWorkflowCatalog();
  const { draw } = await page(t, { initialModels: everyManifestFile(catalog, [KLEIN_BASE]), catalog: catalog.artifacts, adapters: [], machine: SPARK });
  const tree = draw();
  const answer = renderedText(renderedNodes(tree, (node) => node.props["data-models-answer"] !== undefined)[0]);
  assert.match(answer, /1 model this DGX Spark needs\s+is missing/);
  assert.match(answer, /FLUX\.2 klein Base 4B/);
  assert.equal(renderedNodes(tree, (node) => node.props["data-missing-model"] !== undefined).length, 1);
  assert.equal(hero(tree).props["data-model-hero"], KLEIN_BASE, "the open model is the one that needs you");
  assert.match(renderedText(hero(tree)), /Needed but missing/);
  assert.match(renderedText(hero(tree)), /Still from words/, "it names the workflows that load it, by their Templates names");

  /* The same files on the RTX 5090: klein runs only on the DGX Spark, so nothing that machine needs is missing. */
  const other = draw({ machine: RTX5090 });
  assert.match(renderedText(renderedNodes(other, (node) => node.props["data-models-answer"] !== undefined)[0]), /Everything this RTX 5090 needs\s+is installed/);
  assert.equal(renderedNodes(other, (node) => node.props["data-missing-model"] !== undefined).length, 0);
});

test("a card says what the model does, which workflows load it and a calm status, with its file name still on it", async (t) => {
  const catalog = await getWorkflowCatalog();
  const installed = everyManifestFile(catalog);
  installed.diffusion_models.push("qwen_image_2512_fp8_e4m3fn.safetensors");
  const { draw } = await page(t, { initialModels: installed, catalog: catalog.artifacts, adapters: [], machine: SPARK });
  const tree = draw();

  const encoder = renderedText(card(tree, "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"));
  assert.match(encoder, /Gemma 4 12B/);
  assert.match(encoder, /Reads your words for LTX 2\.5/);
  assert.match(encoder, /Used by /);
  assert.match(encoder, /Used by your workflows/);
  assert.match(encoder, /gemma4-12b-with-proj-ltx-2\.5-comfy-int8-convrot\.safetensors/);

  assert.match(renderedText(card(tree, "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors")), /Used by “Animate a still”, “Animate a still, one pass” and \d+ more\./,
    "the workflows read in the Templates page's order, the default first, and a name holding a comma stays one name");
  assert.match(renderedText(card(tree, "diffusion_models/qwen_image_2512_fp8_e4m3fn.safetensors")), /Installed, not used by any workflow/);
  const qwen = renderedText(card(tree, "diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors"));
  assert.match(qwen, /Its workflows run on the RTX 5090 or a generic NVIDIA machine, not here\./, "the Qwen graphs are scoped off the Spark while their weights sit installed there");
  assert.match(qwen, /Used on another machine/);
});

test("the filters narrow the cards already read: a status, what a model does, and search", async (t) => {
  const catalog = await getWorkflowCatalog();
  const installed = everyManifestFile(catalog);
  installed.diffusion_models.push("qwen_image_2512_fp8_e4m3fn.safetensors");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => { requests.push(url); throw new Error("no request expected"); });
  const { draw } = await page(t, { initialModels: installed, catalog: catalog.artifacts, adapters: [], machine: SPARK });
  const cards = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props["data-model"] !== undefined);

  await clickRendered(renderedNodes(draw(), (node) => node.props["data-status-filter"] === "unused")[0]);
  assert.ok(cards(draw()).length > 0);
  assert.ok(cards(draw()).every((node) => node.props["data-status"] === "unused"));

  await clickRendered(renderedNodes(draw(), (node) => node.props["data-status-filter"] === "all")[0]);
  await clickRendered(renderedNodes(draw(), (node) => node.props["data-job-filter"] === "words")[0]);
  const words = cards(draw());
  assert.ok(words.length > 0);
  assert.ok(words.every((node) => node.props["data-model"].startsWith("text_encoders/")));

  const search = renderedNodes(draw(), (node) => node.props["aria-label"] === "Search models")[0];
  search.props.onChange({ target: { value: "qwen_3" } });
  assert.deepEqual(cards(draw()).map((node) => node.props["data-model"]), ["text_encoders/qwen_3_4b.safetensors"]);
  assert.deepEqual(requests, [], "filtering requests nothing");
});

test("trained adapters read as the cast member and training run they came from, and a checkpoint opens its record", async (t) => {
  const sha = (letter) => letter.repeat(64);
  const adapter = (letter, step, state, at) => ({
    sha256: sha(letter), subject: "Bandwidth", trigger: "bndwdth", state, stateReason: null, byteLength: 327287336,
    locator: `loras/cockpit/${sha(letter)}.safetensors`, trainingRunId: "091c2437-0ce0-4023-89c6-ae920286d840", checkpointStep: step, importedAt: at,
    baseLocator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors", sourcePath: "runs/091c2437/output/lora/lora.safetensors",
    licence: "LTX-2.x Community License Agreement",
  });
  const catalog = await getWorkflowCatalog();
  const installed = everyManifestFile(catalog);
  installed.loras.push(`cockpit/${sha("a")}.safetensors`, `cockpit/${sha("b")}.safetensors`, `cockpit/${sha("f")}.safetensors`);
  const { draw } = await page(t, {
    initialModels: installed, catalog: catalog.artifacts, machine: SPARK,
    adapters: [adapter("a", 2000, "available", "2026-11-15T19:53:31.875Z"), adapter("b", 200, "candidate", "2026-11-15T18:12:32.269Z")],
  });
  const run = renderedNodes(draw(), (node) => node.props["data-adapter-run"] === "091c2437-0ce0-4023-89c6-ae920286d840")[0];
  const runText = renderedText(run);
  assert.match(runText, /Bandwidth adapter/);
  assert.match(runText, /Training run 091c2437/);
  assert.match(runText, /steps 200 to 2,000/);
  assert.match(runText, /added\s+15 Nov 2026/);
  assert.doesNotMatch(runText, /aaaaaaaa/, "a checkpoint is named by its step, not its hash");
  assert.match(renderedText(renderedNodes(draw(), (node) => node.props["data-adapter-run"] === "unregistered")[0]), /Not in the adapter registry/);

  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && node.props["data-adapter"] === sha("a"))[0]);
  const open = renderedText(hero(draw()));
  assert.match(open, /Bandwidth adapter/);
  assert.match(open, /step 2,000/);
  assert.match(open, /Kept/);
  assert.match(open, new RegExp(sha("a")), "the full hash is still on the page, under Advanced");
});

test("node packs are named once each with their files under them, and configs and fonts fold into other files", async (t) => {
  const { draw } = await page(t, {
    initialModels: {
      custom_nodes: ["ComfyUI-KJNodes/README.md", "ComfyUI-KJNodes/.github/workflows/publish.yml", "ComfyUI-KJNodes/nodes/image_nodes.py", "cockpit-taps/taps.py"],
      configs: ["v1-inference.yaml"],
      kjnodes_fonts: ["FreeMono.ttf"],
      vae: ["ae.safetensors"],
    },
    catalog: [], adapters: [], machine: SPARK,
  });
  const tree = draw();
  const packs = renderedNodes(tree, (node) => node.props["data-node-pack"] !== undefined).map((node) => node.props["data-node-pack"]);
  assert.deepEqual(packs, ["cockpit-taps", "ComfyUI-KJNodes"]);
  const kj = renderedText(renderedNodes(tree, (node) => node.props["data-node-pack"] === "ComfyUI-KJNodes")[0]);
  assert.match(kj, /3 files/);
  assert.match(kj, /ComfyUI-KJNodes\/\.github\/workflows\/publish\.yml/, "every file is still listed, under the pack");
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && node.props["data-model"] !== undefined).length, 1, "a node pack's file is never a model card");
  const other = renderedText(renderedNodes(tree, (node) => node.props["data-models-other"] !== undefined)[0]);
  assert.match(other, /v1-inference\.yaml/);
  assert.match(other, /FreeMono\.ttf/);
});

test("a Lab attention graph is named by its own version, never by the ComfyUI port's suffix", async (t) => {
  /* The greedy `/-attention-.*-v(\d)/` read "-v045" off "…-adapter-v1-comfy-v045" and named all four ports "sparse attention v0". */
  const runtime = await componentRuntime({ clientModules: ["@/components/workflow-catalog-browser"] });
  t.after(() => runtime.dispose());
  const { templateFacts } = await runtime.load("@/components/workflow-catalog-browser");
  const catalog = await getWorkflowCatalog();
  const named = (id) => templateFacts(catalog.artifacts.find((row) => row.id === id), SPARK).name;
  for (const version of [1, 2, 3, 4]) {
    assert.match(named(`ltx25-lab-prism-attention-t2v-adapter-v${version}-comfy-v045`), new RegExp(`sparse attention v${version}$`));
    assert.match(named(`ltx25-lab-prism-attention-t2v-adapter-v${version}`), new RegExp(`sparse attention v${version}$`));
  }
});
