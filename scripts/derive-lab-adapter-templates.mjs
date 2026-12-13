#!/usr/bin/env node
/**
 * THE ADAPTER-CAPABLE LAB TEMPLATES ARE DERIVED, NEVER HAND-EDITED
 * (2026-09-28, #181 Phase 3), AND SO IS THE SHOT LANE'S (2026-11-20, Phase 9:
 * `SHOT_ADAPTER_TEMPLATES` below).
 *
 * An adapter (a LoRA the cockpit registered, lib/adapters/) reaches a Lab
 * render through ONE fork per Lab base lane: the Lab fork with one
 * `LoraLoaderModelOnly` spliced between the transformer and BOTH guiders.
 * That is the slow-motion lane's proven splice (templates/ltx25-i2v-speed.json
 * node 2201, feeding CFGGuider 1022 and 1110; docs/FEATURE_MATRIX.md) and the
 * vendor's own instruction for a LoRA on the two-stage graph (docs.ltx.io
 * open-source-model usage-guides lo-ra: the LoRA loader goes after the model
 * loader and feeds every sampler that uses the model). The surgery, made here
 * by code and pinned by `node scripts/hash-workflow-package.mjs verify`:
 *
 *   2201   LoraLoaderModelOnly  model <- UNETLoader 1002; lora_name and
 *                               strength_model are Declared Slots
 *   1022   CFGGuider            model <- 2201 (was 1002)   stage 1
 *   1110   CFGGuider            model <- 2201 (was 1002)   stage 2
 *
 * Nothing else moves, so every Declared Slot path the parent has still
 * resolves. `tests/lab-adapter-graph-parity.test.mjs` compiles each fork and
 * its parent at the same values and holds the node-by-node difference to
 * exactly this list.
 *
 * THE DEV (GUIDED) PARENT (2026-11-13) is the same splice at the same place:
 * there the transformer feeds LTXVSpatioTemporalGuidance 1115 (stage 1, into
 * LTXVDualCFGGuider 1022) and the distilled LoRA 1114 (stage 2, into
 * CFGGuider 1110), so those two read 2201 instead. That is the vendor's
 * `TI2VidTwoStagesPipeline`: stage 1 on the dev model with the artist's LoRAs,
 * stage 2 with the same LoRAs plus the distilled one
 * (ltx_pipelines/ti2vid_two_stages.py: `loras=tuple(loras)` for stage 1,
 * `loras=(*tuple(loras), *distilled_lora)` for stage 2). Adapters trained on
 * the dev transformer, which both trainers here do, are judged on it there:
 * the vendor's trainer docs say to "match the training base checkpoint".
 *
 * THE TEMPLATE'S OWN `lora_name` NAMES NO FILE. It is
 * `cockpit/unbound.safetensors`, which is not an adapter's locator
 * (`cockpit/<sha256>.safetensors`), so the package cannot compile until a Run
 * binds a registered adapter: compile resolves the bound locator in the
 * adapter registry and appends that adapter's row to the Run's model
 * manifest (lib/comfy/workflow-adapter-overlay.ts), and the catalog's check of
 * the SOURCE graph skips only this declared node.
 *
 * AT STRENGTH 0 the fork is its parent: ComfyUI v0.34.0's
 * `LoraLoader.load_lora` returns the model untouched before it opens the file
 * when both strengths are 0 (nodes.py:735-737, read on the Spark). That is a
 * passthrough, not a proof the adapter loads (T0a is that).
 *
 *   node scripts/derive-lab-adapter-templates.mjs check   # exit 1 if a template drifted
 *   node scripts/derive-lab-adapter-templates.mjs write   # (re)write them from their parents
 *
 * Output is the parents' own format: JSON.stringify(graph, null, 2) + "\n".
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(import.meta.dirname, "..");
const TEMPLATES = path.join(REPO, "templates");

export const ADAPTER_LOADER_NODE = "2201";
export const ADAPTER_TRANSFORMER_NODE = "1002";
export const ADAPTER_GUIDER_NODES = Object.freeze(["1022", "1110"]);
/** The template's own lora_name: not an adapter's locator, so nothing compiles unbound. */
export const ADAPTER_UNBOUND_LORA_NAME = "cockpit/unbound.safetensors";
export const ADAPTER_TEMPLATE_STRENGTH = 1;

/** What the transformer feeds in each parent shape, by node id and class: every one of them reads 2201 instead. */
export const DISTILLED_ADAPTER_CONSUMERS = Object.freeze({ "1022": "CFGGuider", "1110": "CFGGuider" });
export const DEV_ADAPTER_CONSUMERS = Object.freeze({ "1115": "LTXVSpatioTemporalGuidance", "1114": "LoraLoaderModelOnly" });

export const ADAPTER_TEMPLATES = Object.freeze([
  Object.freeze({ file: "ltx25-lab-i2v-two-stage-adapter.json", parent: "ltx25-lab-i2v-two-stage.json", consumers: DISTILLED_ADAPTER_CONSUMERS }),
  Object.freeze({ file: "ltx25-lab-i2v-two-stage-bf16-adapter.json", parent: "ltx25-lab-i2v-two-stage-bf16.json", consumers: DISTILLED_ADAPTER_CONSUMERS }),
  Object.freeze({ file: "ltx25-lab-t2v-two-stage-adapter.json", parent: "ltx25-lab-t2v-two-stage.json", consumers: DISTILLED_ADAPTER_CONSUMERS }),
  Object.freeze({ file: "ltx25-lab-t2v-two-stage-bf16-adapter.json", parent: "ltx25-lab-t2v-two-stage-bf16.json", consumers: DISTILLED_ADAPTER_CONSUMERS }),
  Object.freeze({ file: "ltx25-lab-dev-t2v-two-stage-adapter.json", parent: "ltx25-lab-dev-t2v-two-stage.json", consumers: DEV_ADAPTER_CONSUMERS }),
  /*
   * AUDIO TO VIDEO (2026-11-23, lip-sync U5): the production a2v lane plus the same splice, so a supplied line can be
   * spoken by a character with a trained adapter in the Lab. Its transformer feeds exactly CFGGuider 1022 and 1110, the
   * Lab i2v parent's shape, which this script checks before it splices. The parent is the production package
   * (there is no Lab fork of a2v), as the shot lane's fork below derives from the production two-stage package.
   */
  Object.freeze({ file: "ltx25-lab-a2v-adapter.json", parent: "ltx25-a2v.json", consumers: DISTILLED_ADAPTER_CONSUMERS }),
]);

/*
 * THE SHOT LANE'S ADAPTER FORK (2026-11-20, #181 Phase 9). The owner: "Bandwidth trained Lora only this is why we are
 * using Lora training". A Film clip renders on the SHOT package `ltx25-i2v-two-stage`, not on a Lab fork, so its
 * adapter fork is that package plus the very same splice: node 2201 on UNETLoader 1002, feeding CFGGuider 1022 and 1110
 * (the shot package's transformer feeds exactly those two, like the Lab's i2v parent). Listed apart from the Lab's own
 * (`ADAPTER_TEMPLATES` above), which stay exactly as they are and are counted against the Lab registry by
 * tests/lab-adapter-graph-parity.test.mjs; tests/shot-adapter-graph-parity.test.mjs holds this one.
 */
export const SHOT_ADAPTER_TEMPLATES = Object.freeze([
  Object.freeze({ file: "ltx25-i2v-two-stage-adapter.json", parent: "ltx25-i2v-two-stage.json", consumers: DISTILLED_ADAPTER_CONSUMERS }),
]);

/*
 * AND ITS SPARK MASTER-ENCODE REVISION (2026-11-20). The live Spark runs with COCKPIT_ENCODE_PROFILE=spark-master, so
 * every two-stage Film clip saves through `ltx25-i2v-two-stage-crf12`; an adapter shot without its own revision would
 * save at x264's CRF 23 beside CRF-12 shots in the same film. The revision is made exactly as every other `-crf12` is
 * (lib/comfy/ltx25-master-encode-packages.ts): its parent's bytes with SaveVideo's `codec: "auto"` replaced, in place, by
 * `codec: "h264", "codec.encoding": "re-encode", "codec.encoding.crf": 12`, and nothing else. Derived here from the
 * adapter fork rather than typed, because that fork is itself derived; tests/spark-master-encode.test.mjs holds it to
 * its parent like the other six. Written AFTER the adapter fork, which is its parent.
 */
export const MASTER_ENCODE_CRF = 12;
export const SHOT_ADAPTER_MASTER_ENCODE_TEMPLATES = Object.freeze([
  Object.freeze({ file: "ltx25-i2v-two-stage-adapter-crf12.json", parent: "ltx25-i2v-two-stage-adapter.json" }),
]);

/** The master-encode revision's bytes, from its parent's: SaveVideo's codec expanded in place, every other key kept in order. */
export function deriveMasterEncodeTemplateText(parentText) {
  if (`${JSON.stringify(JSON.parse(parentText), null, 2)}\n` !== parentText) {
    refuse("the master-encode parent does not round-trip through JSON.stringify(graph, null, 2) + newline");
  }
  const graph = JSON.parse(parentText);
  const saves = Object.entries(graph).filter(([, node]) => node?.class_type === "SaveVideo");
  if (saves.length !== 1) refuse(`the parent has ${saves.length} SaveVideo nodes, not exactly one`);
  const [id, node] = saves[0];
  if (node.inputs?.codec !== "auto" || Object.hasOwn(node.inputs, "codec.encoding")) refuse(`SaveVideo ${id} does not leave the codec at "auto"`);
  const inputs = {};
  for (const [key, value] of Object.entries(node.inputs)) {
    if (key !== "codec") { inputs[key] = value; continue; }
    inputs.codec = "h264";
    inputs["codec.encoding"] = "re-encode";
    inputs["codec.encoding.crf"] = MASTER_ENCODE_CRF;
  }
  graph[id] = { ...node, inputs };
  return `${JSON.stringify(graph, null, 2)}\n`;
}

const sameLink = (value, id, output) => Array.isArray(value) && value.length === 2 && value[0] === id && value[1] === output;

function refuse(message) {
  throw new Error(`derive-lab-adapter-templates: ${message}`);
}

/**
 * The splice on one parsed parent graph; refuses, by name, a parent not of the shape it was written for.
 * `consumers` names every node the transformer feeds and its class: all of them, and only through `model`.
 */
export function deriveAdapterGraph(parent, consumers = DISTILLED_ADAPTER_CONSUMERS) {
  const graph = structuredClone(parent);
  if (Object.hasOwn(graph, ADAPTER_LOADER_NODE)) refuse(`the parent already has a node ${ADAPTER_LOADER_NODE}`);
  if (graph[ADAPTER_TRANSFORMER_NODE]?.class_type !== "UNETLoader") refuse(`node ${ADAPTER_TRANSFORMER_NODE} is not the UNETLoader`);
  const expected = Object.keys(consumers).sort();
  const found = Object.entries(graph)
    .filter(([, node]) => Object.values(node?.inputs ?? {}).some((value) => sameLink(value, ADAPTER_TRANSFORMER_NODE, 0)))
    .map(([id]) => id)
    .sort();
  if (found.join(",") !== expected.join(",")) {
    refuse(`the transformer feeds ${found.join(", ") || "nothing"}, not exactly ${expected.join(" and ")}`);
  }
  for (const id of expected) {
    const node = graph[id];
    if (node?.class_type !== consumers[id]) refuse(`node ${id} is ${node?.class_type ?? "missing"}, not a ${consumers[id]}`);
    if (!sameLink(node.inputs.model, ADAPTER_TRANSFORMER_NODE, 0)) refuse(`${consumers[id]} ${id} does not take its model from ${ADAPTER_TRANSFORMER_NODE}`);
    graph[id] = { ...node, inputs: { ...node.inputs, model: [ADAPTER_LOADER_NODE, 0] } };
  }
  graph[ADAPTER_LOADER_NODE] = {
    class_type: "LoraLoaderModelOnly",
    inputs: {
      lora_name: ADAPTER_UNBOUND_LORA_NAME,
      strength_model: ADAPTER_TEMPLATE_STRENGTH,
      model: [ADAPTER_TRANSFORMER_NODE, 0],
    },
  };
  return graph;
}

/** The bytes an adapter template must hold, from its parent's bytes. */
export function deriveAdapterTemplateText(parentText, consumers = DISTILLED_ADAPTER_CONSUMERS) {
  if (`${JSON.stringify(JSON.parse(parentText), null, 2)}\n` !== parentText) {
    refuse("the parent does not round-trip through JSON.stringify(graph, null, 2) + newline, so its format is not the one written here");
  }
  return `${JSON.stringify(deriveAdapterGraph(JSON.parse(parentText), consumers), null, 2)}\n`;
}

function main(argv) {
  const mode = argv[2];
  if (mode !== "check" && mode !== "write") {
    process.stderr.write("usage: derive-lab-adapter-templates.mjs check|write\n");
    return 2;
  }
  let drifted = 0;
  /* In order: a master-encode revision reads its parent (the shot fork) from disk after the fork is written. */
  for (const template of [...ADAPTER_TEMPLATES, ...SHOT_ADAPTER_TEMPLATES, ...SHOT_ADAPTER_MASTER_ENCODE_TEMPLATES]) {
    const parentText = readFileSync(path.join(TEMPLATES, template.parent), "utf8");
    const expected = template.consumers ? deriveAdapterTemplateText(parentText, template.consumers) : deriveMasterEncodeTemplateText(parentText);
    const target = path.join(TEMPLATES, template.file);
    let current = null;
    try { current = readFileSync(target, "utf8"); } catch { current = null; }
    if (current === expected) {
      process.stdout.write(`ok       ${template.file}\n`);
      continue;
    }
    if (mode === "write") {
      writeFileSync(target, expected);
      process.stdout.write(`written  ${template.file} (re-pin its hashes: node scripts/hash-workflow-package.mjs generate templates/${template.file})\n`);
    } else {
      drifted += 1;
      process.stdout.write(`DRIFTED  ${template.file} is not its derivation from ${template.parent}\n`);
    }
  }
  return drifted === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exit(main(process.argv));
