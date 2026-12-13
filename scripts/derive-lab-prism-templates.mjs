#!/usr/bin/env node
/**
 * THE PRISM TEMPLATES ARE DERIVED, NEVER HAND-EDITED (2026-09-27).
 *
 * The Counterfactual Prism (lib/comfy/ltx25-lab-prism-packages.ts) needs a
 * graph that samples EXACTLY what its parent samples while cockpit-taps
 * (comfy-nodes/cockpit-taps) watches from inside. So each prism template is
 * its pinned parent with one surgery, made here by code and pinned by
 * `node scripts/hash-workflow-package.mjs verify`:
 *
 *   1022, 1110   CFGGuider            -> CockpitObservingGuider, same model,
 *                                        positive, negative and cfg, labelled
 *                                        "stage1" / "stage2", no arm on
 *   1201, 1202   CockpitLatentTap     wraps each guider; the samplers 1023 and
 *                                        1111 take their guider from it
 *   1210..1214   PrimitiveInt 0|1     the five arm switches, one Declared Slot each
 *   1215..1219   ComfyMathExpression  "a" -> its BOOL output, fed to the same arm
 *                                        widget on BOTH guiders
 *   1220, 1221   CLIPTextEncode "" + LTXVConditioning, the empty-text
 *                                        conditioning UNPROMPTED runs on (the same
 *                                        encoder and frame rate as the prompt)
 *   1230         CockpitTapManifest   re-hashes and declares every tap file once
 *                                        stage 2 has sampled
 *
 * Nothing else moves: every node id the parent had keeps its class and every
 * input but the two sampler `guider` links, so every Declared Slot path the
 * parent has still resolves and a House prism take is its parent's take with
 * observers attached. `tests/lab-prism-graph-parity.test.mjs` compiles both
 * and holds the difference to exactly this list.
 *
 * WHY AN INTEGER AND A MATH NODE FOR A SWITCH. A Lab slot value is a number
 * or a string (lib/lab/lab-modes.ts `LabSlotValue`), never a boolean, and a
 * Declared Slot must target a literal of its own kind. So each switch is an
 * integer literal on a PrimitiveInt, turned into a BOOLEAN by core ComfyUI's
 * own ComfyMathExpression (comfy_extras/nodes_math.py, v0.34.0: it returns
 * `(float, int, bool)` of the expression; "a" of 0 is False, of 1 True). One
 * switch drives both stages, so an arm is on for the whole take or not at all.
 * A string would be wrong here: ComfyUI coerces a BOOLEAN widget with
 * `bool(val)` (execution.py), and bool("false") is True.
 *
 * THE BREAK-TEST TWIN. The parity gate is only worth something if it can
 * fail, so `-breaktest` is the same surgery with both guiders' `real_pass`
 * set to "batched-with-first-text-arm (break-test)" and the NEGATIVE switch
 * on: the real prediction is computed in ONE forward together with the
 * negative-as-prompt arm, the mistake cockpit-taps exists to never make. Its
 * take must NOT decode to its twin's pixels; if it does, the gate is blind.
 * It is its own package id, so no ordinary prism Run can reach it by a knob.
 * Each lane has its own (the house i2v fork's and ltx25-a2v's), because each
 * lane's parity gate is its own.
 *
 *   node scripts/derive-lab-prism-templates.mjs check   # exit 1 if a template drifted
 *   node scripts/derive-lab-prism-templates.mjs write   # (re)write them from their parents
 *
 * Output is the parents' own format: JSON.stringify(graph, null, 2) + "\n"
 * (byte-identical to the Python `json.dumps(indent=2, ensure_ascii=False)`
 * the Lab forks were written with; the parents round-trip through it).
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(import.meta.dirname, "..");
const TEMPLATES = path.join(REPO, "templates");

export const PRISM_GUIDERS = Object.freeze([
  Object.freeze({ guider: "1022", sampler: "1023", tap: "1201", label: "stage1" }),
  Object.freeze({ guider: "1110", sampler: "1111", tap: "1202", label: "stage2" }),
]);

/** The five arms, in cockpit-taps' own order (taps.py `ARMS`), with the node ids of their switch and its BOOL. */
export const PRISM_ARM_SWITCHES = Object.freeze([
  Object.freeze({ arm: "deaf", widget: "arm_deaf", slotId: "prismArmDeaf", value: "1210", bool: "1215" }),
  Object.freeze({ arm: "mute", widget: "arm_mute", slotId: "prismArmMute", value: "1211", bool: "1216" }),
  Object.freeze({ arm: "unprompted", widget: "arm_unprompted", slotId: "prismArmUnprompted", value: "1212", bool: "1217" }),
  Object.freeze({ arm: "negative", widget: "arm_negative", slotId: "prismArmNegative", value: "1213", bool: "1218" }),
  Object.freeze({ arm: "probe", widget: "arm_probe", slotId: "prismArmProbe", value: "1214", bool: "1219" }),
]);

export const PRISM_UNPROMPTED_TEXT = "1220";
export const PRISM_UNPROMPTED_CONDITIONING = "1221";
export const PRISM_MANIFEST = "1230";
/** Parent nodes the unprompted conditioning reuses: the text encoder and the frame rate. */
const CLIP_LOADER = "1005";
const FRAME_RATE = "1011";
const CONDITIONING = "1006";
const LAST_SAMPLER = "1111";

/** cockpit-taps' STG default (ComfyUI-LTXVideo stg.py: "[29], ..."). */
export const PRISM_PROBE_BLOCKS = "29";
export const PRISM_REAL_PASS_ALONE = "alone";
export const PRISM_REAL_PASS_BREAK_TEST = "batched-with-first-text-arm (break-test)";

export const PRISM_TEMPLATES = Object.freeze([
  Object.freeze({ file: "ltx25-lab-prism-t2v-two-stage.json", parent: "ltx25-lab-t2v-two-stage.json", breakTest: false }),
  Object.freeze({ file: "ltx25-lab-prism-t2v-two-stage-breaktest.json", parent: "ltx25-lab-t2v-two-stage.json", breakTest: true }),
  Object.freeze({ file: "ltx25-lab-prism-t2v-two-stage-adapter.json", parent: "ltx25-lab-t2v-two-stage-adapter.json", breakTest: false }),
  Object.freeze({ file: "ltx25-lab-prism-t2v-two-stage-adapter-breaktest.json", parent: "ltx25-lab-t2v-two-stage-adapter.json", breakTest: true }),
  Object.freeze({ file: "ltx25-lab-prism-i2v-two-stage.json", parent: "ltx25-lab-i2v-two-stage.json", breakTest: false }),
  Object.freeze({ file: "ltx25-lab-prism-i2v-two-stage-breaktest.json", parent: "ltx25-lab-i2v-two-stage.json", breakTest: true }),
  Object.freeze({ file: "ltx25-lab-prism-a2v.json", parent: "ltx25-a2v.json", breakTest: false }),
  /* The a2v lane's own break-test (2026-09-27): its graph is not the i2v fork's (the song pinned by SetLatentNoiseMask, a different latent), so an i2v gate says nothing about it. */
  Object.freeze({ file: "ltx25-lab-prism-a2v-breaktest.json", parent: "ltx25-a2v.json", breakTest: true }),
]);

const PRISM_NODE_IDS = Object.freeze([
  ...PRISM_GUIDERS.map((entry) => entry.tap),
  ...PRISM_ARM_SWITCHES.flatMap((entry) => [entry.value, entry.bool]),
  PRISM_UNPROMPTED_TEXT,
  PRISM_UNPROMPTED_CONDITIONING,
  PRISM_MANIFEST,
]);

const link = (id, output = 0) => [id, output];
const sameLink = (value, id, output) => Array.isArray(value) && value.length === 2 && value[0] === id && value[1] === output;

function refuse(message) {
  throw new Error(`derive-lab-prism-templates: ${message}`);
}

/**
 * The prism surgery on one parsed parent graph. Refuses, by name, a parent
 * that is not the shape it was written for, rather than guessing.
 */
export function derivePrismGraph(parent, { breakTest }) {
  const graph = structuredClone(parent);
  for (const id of PRISM_NODE_IDS) {
    if (Object.hasOwn(graph, id)) refuse(`the parent already has a node ${id}`);
  }
  for (const { guider, sampler, tap, label } of PRISM_GUIDERS) {
    const node = graph[guider];
    if (node?.class_type !== "CFGGuider") refuse(`node ${guider} is ${node?.class_type ?? "missing"}, not a CFGGuider`);
    if (node.inputs.cfg !== 1) refuse(`CFGGuider ${guider} runs cfg ${node.inputs.cfg}; the prism's parity story is written for production's cfg 1`);
    if (!sameLink(node.inputs.positive, CONDITIONING, 0) || !sameLink(node.inputs.negative, CONDITIONING, 1)) {
      refuse(`CFGGuider ${guider} is not fed by LTXVConditioning ${CONDITIONING}`);
    }
    if (graph[sampler]?.class_type !== "SamplerCustomAdvanced" || !sameLink(graph[sampler].inputs.guider, guider, 0)) {
      refuse(`sampler ${sampler} does not take its guider from ${guider}`);
    }
    graph[guider] = {
      class_type: "CockpitObservingGuider",
      inputs: {
        model: node.inputs.model,
        positive: node.inputs.positive,
        negative: node.inputs.negative,
        cfg: node.inputs.cfg,
        label,
        ...Object.fromEntries(PRISM_ARM_SWITCHES.map((entry) => [entry.widget, link(entry.bool, 2)])),
        probe_blocks: PRISM_PROBE_BLOCKS,
        record_real: true,
        real_pass: breakTest ? PRISM_REAL_PASS_BREAK_TEST : PRISM_REAL_PASS_ALONE,
        unprompted: link(PRISM_UNPROMPTED_CONDITIONING, 0),
      },
    };
    graph[tap] = { class_type: "CockpitLatentTap", inputs: { guider: link(guider, 0), label } };
    graph[sampler] = { ...graph[sampler], inputs: { ...graph[sampler].inputs, guider: link(tap, 0) } };
  }
  if (graph[CLIP_LOADER]?.class_type !== "CLIPLoader") refuse(`node ${CLIP_LOADER} is not the text encoder`);
  if (graph[FRAME_RATE]?.class_type !== "PrimitiveFloat") refuse(`node ${FRAME_RATE} is not the frame-rate primitive`);
  if (graph[LAST_SAMPLER]?.class_type !== "SamplerCustomAdvanced") refuse(`node ${LAST_SAMPLER} is not the stage-2 sampler`);
  for (const entry of PRISM_ARM_SWITCHES) {
    const on = breakTest && entry.arm === "negative";
    graph[entry.value] = { class_type: "PrimitiveInt", inputs: { value: on ? 1 : 0 } };
    graph[entry.bool] = { class_type: "ComfyMathExpression", inputs: { expression: "a", "values.a": link(entry.value, 0) } };
  }
  graph[PRISM_UNPROMPTED_TEXT] = { class_type: "CLIPTextEncode", inputs: { text: "", clip: link(CLIP_LOADER, 0) } };
  graph[PRISM_UNPROMPTED_CONDITIONING] = {
    class_type: "LTXVConditioning",
    inputs: {
      frame_rate: link(FRAME_RATE, 0),
      positive: link(PRISM_UNPROMPTED_TEXT, 0),
      negative: link(PRISM_UNPROMPTED_TEXT, 0),
    },
  };
  graph[PRISM_MANIFEST] = { class_type: "CockpitTapManifest", inputs: { samples: link(LAST_SAMPLER, 0) } };
  return graph;
}

/** The bytes a prism template must hold, from its parent's bytes. */
export function derivePrismTemplateText(parentText, options) {
  if (`${JSON.stringify(JSON.parse(parentText), null, 2)}\n` !== parentText) {
    refuse("the parent does not round-trip through JSON.stringify(graph, null, 2) + newline, so its format is not the one written here");
  }
  return `${JSON.stringify(derivePrismGraph(JSON.parse(parentText), options), null, 2)}\n`;
}

function main(argv) {
  const mode = argv[2];
  if (mode !== "check" && mode !== "write") {
    process.stderr.write("usage: derive-lab-prism-templates.mjs check|write\n");
    return 2;
  }
  let drifted = 0;
  for (const template of PRISM_TEMPLATES) {
    const expected = derivePrismTemplateText(readFileSync(path.join(TEMPLATES, template.parent), "utf8"), template);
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
