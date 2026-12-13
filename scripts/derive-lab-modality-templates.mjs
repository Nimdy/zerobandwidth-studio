#!/usr/bin/env node
/**
 * THE MODALITY-GUIDED AUDIO-TO-VIDEO LAB TEMPLATE IS DERIVED, NEVER HAND-EDITED
 * (2026-11-23, lip-sync U4).
 *
 * Lightricks documents one control for lip sync on LTX 2.5's audio-to-video:
 * cross-modal ("modality") guidance. Their PyTorch `A2VidPipelineTwoStage`
 * (github.com/Lightricks/LTX-2 main, read 2026-11-23,
 * packages/ltx-pipelines/src/ltx_pipelines/a2vid_two_stage.py) runs stage 1
 * through a `GuidedDenoiser` whose video `MultiModalGuider` carries
 * `modality_scale=args.a2v_guidance_scale`. It runs stage 2 with no denoiser
 * argument, so no guider at all, and freezes the audio in both stages
 * (`freeze_audio=True`). The flag's help (utils/args.py) reads: "Higher values
 * may increase lipsync quality. 1.0 means no effect". Lightricks' own ComfyUI
 * A2V example (LTX-2.5_A2V_Two_Stage_Distilled.json) does not carry it, and
 * neither does `ltx25-a2v`, which follows that example.
 *
 * ComfyUI v0.45.0, the build the Spark runs, ships it as a core node,
 * `LTXVModalityGuidance` (comfy_extras/nodes_lt.py:1144, read on the Spark
 * 2026-11-23). It is a model patch. Its post-CFG function runs one extra
 * forward pass per step with the audio-to-video and video-to-audio
 * cross-attention severed (`transformer_options` `a2v_cross_attn` and
 * `v2a_cross_attn` False, which comfy/ldm/lightricks/av_model.py:271-272
 * reads), then adds (modality_scale - 1) x (cond - severed) to the guided
 * result. Its description gives 3.0 as the reference default. ComfyUI runs
 * post-CFG functions after the CFG-1 shortcut as well (comfy/samplers.py
 * `cfg_function`), so the patch acts under our guiders' cfg 1. At
 * modality_scale 1.0 it returns the guided result unchanged before the extra
 * pass. start_percent 0 and end_percent 1 cover every step.
 *
 * The surgery puts the guidance where the vendor's pipeline puts it:
 *
 *   2301   LTXVModalityGuidance  model <- UNETLoader 1002; modality_scale is a
 *                                Declared Slot (3, the reference default),
 *                                start_percent 0, end_percent 1
 *   1022   CFGGuider             model <- 2301 (was 1002)   stage 1, guided
 *   1110   CFGGuider             model <- 1002, unchanged   stage 2, unguided
 *
 * Nothing else moves, so every Declared Slot path of the parent still
 * resolves. `tests/lab-a2v-modality-graph-parity.test.mjs` compiles the fork
 * and its parent at the same values and holds the node-by-node difference to
 * exactly this list, and holds the file on disk to its derivation.
 *
 * UNMEASURED. No upstream graph pairs this node with the DISTILLED
 * transformer at CFG 1 (the PyTorch pipeline runs it on the dev transformer
 * beside CFG 3 and STG), and it costs one extra half-resolution pass per
 * stage-1 step. Whether it helps or harms lip sync here is what the Lab Runs
 * are for.
 *
 *   node scripts/derive-lab-modality-templates.mjs check   # exit 1 if a template drifted
 *   node scripts/derive-lab-modality-templates.mjs write   # (re)write it from its parent
 *
 * Output is the parent's own format: JSON.stringify(graph, null, 2) + "\n".
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(import.meta.dirname, "..");
const TEMPLATES = path.join(REPO, "templates");

export const MODALITY_NODE = "2301";
export const MODALITY_TRANSFORMER_NODE = "1002";
/** The stage-1 guider, which reads the patched model. */
export const MODALITY_STAGE1_GUIDER = "1022";
/** The stage-2 guider, which keeps the plain transformer: the vendor runs stage 2 unguided. */
export const MODALITY_STAGE2_GUIDER = "1110";
/** The reference default (the core node's own description, and the vendor pipeline's). 1.0 disables it. */
export const MODALITY_TEMPLATE_SCALE = 3;

export const MODALITY_TEMPLATES = Object.freeze([
  Object.freeze({ file: "ltx25-lab-a2v-modality.json", parent: "ltx25-a2v.json" }),
]);

const sameLink = (value, id, output) => Array.isArray(value) && value.length === 2 && value[0] === id && value[1] === output;

function refuse(message) {
  throw new Error(`derive-lab-modality-templates: ${message}`);
}

/** The surgery on one parsed parent graph; refuses, by name, a parent not of the shape it was written for. */
export function deriveModalityGraph(parent) {
  const graph = structuredClone(parent);
  if (Object.hasOwn(graph, MODALITY_NODE)) refuse(`the parent already has a node ${MODALITY_NODE}`);
  if (graph[MODALITY_TRANSFORMER_NODE]?.class_type !== "UNETLoader") refuse(`node ${MODALITY_TRANSFORMER_NODE} is not the UNETLoader`);
  const expected = [MODALITY_STAGE1_GUIDER, MODALITY_STAGE2_GUIDER].sort();
  const found = Object.entries(graph)
    .filter(([, node]) => Object.values(node?.inputs ?? {}).some((value) => sameLink(value, MODALITY_TRANSFORMER_NODE, 0)))
    .map(([id]) => id)
    .sort();
  if (found.join(",") !== expected.join(",")) {
    refuse(`the transformer feeds ${found.join(", ") || "nothing"}, not exactly ${expected.join(" and ")}`);
  }
  for (const id of expected) {
    const node = graph[id];
    if (node?.class_type !== "CFGGuider") refuse(`node ${id} is ${node?.class_type ?? "missing"}, not a CFGGuider`);
    if (!sameLink(node.inputs.model, MODALITY_TRANSFORMER_NODE, 0)) refuse(`CFGGuider ${id} does not take its model from ${MODALITY_TRANSFORMER_NODE}`);
  }
  /* The audio has to be GIVEN and held, or this is not the lane the guidance was written for. */
  const frozen = Object.values(graph).filter((node) => node?.class_type === "LTXVAudioVAEEncode");
  if (frozen.length !== 1) refuse(`the parent has ${frozen.length} LTXVAudioVAEEncode nodes, not exactly one: it is not an audio-to-video graph`);
  const stage1 = graph[MODALITY_STAGE1_GUIDER];
  graph[MODALITY_STAGE1_GUIDER] = { ...stage1, inputs: { ...stage1.inputs, model: [MODALITY_NODE, 0] } };
  graph[MODALITY_NODE] = {
    class_type: "LTXVModalityGuidance",
    inputs: {
      modality_scale: MODALITY_TEMPLATE_SCALE,
      start_percent: 0,
      end_percent: 1,
      model: [MODALITY_TRANSFORMER_NODE, 0],
    },
  };
  return graph;
}

/** The bytes the modality template must hold, from its parent's bytes. */
export function deriveModalityTemplateText(parentText) {
  if (`${JSON.stringify(JSON.parse(parentText), null, 2)}\n` !== parentText) {
    refuse("the parent does not round-trip through JSON.stringify(graph, null, 2) + newline, so its format is not the one written here");
  }
  return `${JSON.stringify(deriveModalityGraph(JSON.parse(parentText)), null, 2)}\n`;
}

function main(argv) {
  const mode = argv[2];
  if (mode !== "check" && mode !== "write") {
    process.stderr.write("usage: derive-lab-modality-templates.mjs check|write\n");
    return 2;
  }
  let drifted = 0;
  for (const template of MODALITY_TEMPLATES) {
    const expected = deriveModalityTemplateText(readFileSync(path.join(TEMPLATES, template.parent), "utf8"));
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
