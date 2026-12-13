#!/usr/bin/env node
/**
 * THE MULTI-SHOT LAB TEMPLATES ARE DERIVED, NEVER HAND-EDITED (2026-12-09).
 *
 * Owner, 2026-12-09: "let's build native multi-shot into the director". LTX 2.5's
 * native multi-shot (one generation, several connected shots) obeys the ORDER of
 * the shots a paragraph asks for and ignores the TIMING (MEASURED_REFERENCE §8bi:
 * both cuts 2.5-3 s late), and it holds a subject of its own choosing across its
 * cuts rather than the start picture's (§8bf). A picture conditioned at a frame
 * lands there (§8at; the bridge lands its end picture exactly). So these graphs
 * condition EACH shot's still at the frame where that shot should begin: the
 * question the Lab Runs answer is whether a still at frame k makes the model cut
 * there, and keeps that shot's people.
 *
 * Parent: `templates/ltx25-i2v-bridge.json`, the production first-and-last graph,
 * which already writes two pictures IN PLACE with `LTXVImgToVideoInplaceKJ` on
 * both stages (1017 on the empty half-size latent, 1106 on the upscaled one). The
 * surgery, for N = 2, 3 or 4 pictures:
 *
 *   1017, 1106  num_images "N"; image_k <- shot k's preprocessed still; strength_k
 *               0.8 (the vendor flf2v value the bridge carries) for every k;
 *               index_1 stays 0; index_k for k >= 2 becomes a template literal
 *               (24 x (k - 1)) that a Declared Slot always replaces (the bridge's
 *               end picture at -1 is gone: nothing pins the clip's last frame)
 *   1200/1210/1218  unchanged: shot 2's still, resize and preprocess (the bridge's
 *               end-picture path, renamed by the package, not by the bytes)
 *   1300/1310/1318, 1400/1410/1418  shots 3 and 4: copies of 1200/1210/1218
 *               (LoadImage "", the same lanczos resize at 1536, LTXVPreprocess 18),
 *               present only when N reaches them
 *
 * `LTXVImgToVideoInplaceKJ` (ComfyUI-KJNodes nodes/ltxv_nodes.py, read on the
 * Spark 2026-12-09) offers 1 to 20 images; each is VAE-encoded to one latent
 * frame and written at latent index `index // 8` (the video VAE's time scale),
 * negative indices counted from the end, clamped into the latent. So a pixel
 * index that is a multiple of 8 names its latent frame exactly; the Lab binds
 * only such indices (lib/lab/lab-multishot.ts refuses any other).
 *
 *   node scripts/derive-lab-multishot-templates.mjs check   # exit 1 if a template drifted
 *   node scripts/derive-lab-multishot-templates.mjs write   # (re)write them from the parent
 *
 * Output: JSON.stringify(graph, null, 1) + "\n", the parent's own indent and
 * ending. (JSON.parse orders integer keys ascending, so the derived files list
 * nodes in id order where the parent does not; the check compares a file with
 * its derivation, never with the parent's layout.)
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(import.meta.dirname, "..");
const TEMPLATES = path.join(REPO, "templates");

export const MULTISHOT_PARENT = "ltx25-i2v-bridge.json";
/** The in-place insert on the half-size stage-1 latent, and again on the upscaled stage-2 latent. */
export const MULTISHOT_STAGE1_INSERT = "1017";
export const MULTISHOT_STAGE2_INSERT = "1106";
/** The preprocessed still of shot k feeds image_k; shot 1's is the parent's 1018, shot 2's the bridge's 1218. */
export const MULTISHOT_PREPROCESS = Object.freeze({ 1: "1018", 2: "1218", 3: "1318", 4: "1418" });
/** Shot k's LoadImage, and its resize. */
export const MULTISHOT_LOAD = Object.freeze({ 1: "1000", 2: "1200", 3: "1300", 4: "1400" });
export const MULTISHOT_RESIZE = Object.freeze({ 1: "1010", 2: "1210", 3: "1310", 4: "1410" });
/** The vendor flf2v strength the bridge carries on both of its pictures. */
export const MULTISHOT_STRENGTH = 0.8;
/** The template literal at index_k (k >= 2); a Declared Slot always replaces it. A multiple of 8. */
export const multishotTemplateIndex = (k) => 24 * (k - 1);

export const MULTISHOT_TEMPLATES = Object.freeze([2, 3, 4].map((count) => Object.freeze({ count, file: `ltx25-lab-i2v-multishot-${count}.json` })));

const sameLink = (value, id, output) => Array.isArray(value) && value.length === 2 && value[0] === id && value[1] === output;

function refuse(message) {
  throw new Error(`derive-lab-multishot-templates: ${message}`);
}

/** The bridge's two in-place inserts, exactly as the surgery expects them; refuses any other shape by name. */
function checkParent(graph) {
  for (const id of [MULTISHOT_STAGE1_INSERT, MULTISHOT_STAGE2_INSERT]) {
    const node = graph[id];
    if (node?.class_type !== "LTXVImgToVideoInplaceKJ") refuse(`node ${id} is ${node?.class_type ?? "missing"}, not LTXVImgToVideoInplaceKJ`);
    const inputs = node.inputs;
    if (inputs.num_images !== "2") refuse(`node ${id} inserts ${inputs.num_images} images, not the bridge's 2`);
    if (!sameLink(inputs["num_images.image_1"], MULTISHOT_PREPROCESS[1], 0)) refuse(`node ${id}'s image_1 is not ${MULTISHOT_PREPROCESS[1]}`);
    if (!sameLink(inputs["num_images.image_2"], MULTISHOT_PREPROCESS[2], 0)) refuse(`node ${id}'s image_2 is not ${MULTISHOT_PREPROCESS[2]}`);
    if (inputs["num_images.index_1"] !== 0) refuse(`node ${id}'s index_1 is not 0`);
    if (inputs["num_images.index_2"] !== -1) refuse(`node ${id}'s index_2 is not the bridge's -1`);
  }
  for (const [k, kind] of [[2, "LoadImage"]]) {
    if (graph[MULTISHOT_LOAD[k]]?.class_type !== kind) refuse(`node ${MULTISHOT_LOAD[k]} is not shot ${k}'s ${kind}`);
  }
  if (graph[MULTISHOT_RESIZE[2]]?.class_type !== "ResizeImageMaskNode" || !sameLink(graph[MULTISHOT_RESIZE[2]].inputs.input, MULTISHOT_LOAD[2], 0)) refuse(`node ${MULTISHOT_RESIZE[2]} is not the resize of ${MULTISHOT_LOAD[2]}`);
  if (graph[MULTISHOT_PREPROCESS[2]]?.class_type !== "LTXVPreprocess" || !sameLink(graph[MULTISHOT_PREPROCESS[2]].inputs.image, MULTISHOT_RESIZE[2], 0)) refuse(`node ${MULTISHOT_PREPROCESS[2]} is not the preprocess of ${MULTISHOT_RESIZE[2]}`);
  for (const k of [3, 4]) {
    for (const id of [MULTISHOT_LOAD[k], MULTISHOT_RESIZE[k], MULTISHOT_PREPROCESS[k]]) {
      if (Object.hasOwn(graph, id)) refuse(`the parent already has a node ${id}`);
    }
  }
}

/** The surgery on one parsed parent graph, for `count` pictures (2 to 4). */
export function deriveMultishotGraph(parent, count) {
  if (!Number.isInteger(count) || count < 2 || count > 4) refuse(`${count} pictures: the Lab's multi-shot graphs carry 2 to 4`);
  const graph = structuredClone(parent);
  checkParent(graph);
  for (let k = 3; k <= count; k += 1) {
    graph[MULTISHOT_LOAD[k]] = structuredClone(graph[MULTISHOT_LOAD[2]]);
    const resize = structuredClone(graph[MULTISHOT_RESIZE[2]]);
    resize.inputs.input = [MULTISHOT_LOAD[k], 0];
    graph[MULTISHOT_RESIZE[k]] = resize;
    const preprocess = structuredClone(graph[MULTISHOT_PREPROCESS[2]]);
    preprocess.inputs.image = [MULTISHOT_RESIZE[k], 0];
    graph[MULTISHOT_PREPROCESS[k]] = preprocess;
  }
  for (const id of [MULTISHOT_STAGE1_INSERT, MULTISHOT_STAGE2_INSERT]) {
    const { vae, latent } = graph[id].inputs;
    const inputs = { vae, latent, num_images: String(count) };
    for (let k = 1; k <= count; k += 1) inputs[`num_images.strength_${k}`] = MULTISHOT_STRENGTH;
    for (let k = 1; k <= count; k += 1) {
      inputs[`num_images.image_${k}`] = [MULTISHOT_PREPROCESS[k], 0];
      inputs[`num_images.index_${k}`] = k === 1 ? 0 : multishotTemplateIndex(k);
    }
    graph[id] = { ...graph[id], inputs };
  }
  return graph;
}

/** The bytes a multi-shot template must hold, from the parent's bytes. */
export function deriveMultishotTemplateText(parentText, count) {
  return `${JSON.stringify(deriveMultishotGraph(JSON.parse(parentText), count), null, 1)}\n`;
}

function main(argv) {
  const mode = argv[2];
  if (mode !== "check" && mode !== "write") {
    process.stderr.write("usage: derive-lab-multishot-templates.mjs check|write\n");
    return 2;
  }
  const parentText = readFileSync(path.join(TEMPLATES, MULTISHOT_PARENT), "utf8");
  let drifted = 0;
  for (const template of MULTISHOT_TEMPLATES) {
    const expected = deriveMultishotTemplateText(parentText, template.count);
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
      process.stdout.write(`DRIFTED  ${template.file} is not its derivation from ${MULTISHOT_PARENT}\n`);
    }
  }
  return drifted === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exit(main(process.argv));
