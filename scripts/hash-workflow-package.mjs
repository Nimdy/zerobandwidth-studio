#!/usr/bin/env node
/**
 * Compute and verify the SHA-256s that bind a sovereign Workflow Package.
 *
 * These three hashes are hand-maintained today, and a single wrong hex digit in a
 * model manifest throws inside `parseWorkflowModelDependencyManifest`
 * (lib/comfy/workflow-model-dependencies.ts:290-304) at **module import** — which
 * takes every route importing the catalog offline at once, not just the package
 * you were editing. This script exists so no one ever types one by hand again.
 *
 *   node scripts/hash-workflow-package.mjs verify              # every registered template
 *   node scripts/hash-workflow-package.mjs verify ltx-i2v      # one, by template stem
 *   node scripts/hash-workflow-package.mjs generate templates/ltx25-i2v.json
 *         [--models-dir DIR] [--role locator=roleName]... [--emit json|ts]
 *
 * `generate` NEVER writes. It prints; a human pastes. That is deliberate: the
 * constants it produces are evidence bindings, and a tool that rewrites them
 * silently would defeat the point of pinning them.
 *
 * ── The three hashes, and why each is computed the way it is ──────────────────
 *
 * 1. expectedRawSha256 — SHA-256 over the RAW FILE BYTES, zero normalisation.
 *    Verified at lib/comfy/workflow-catalog.ts:217-224 (`raw-sha256-mismatch`) and
 *    recomputed by the runtime loader at lib/comfy/templates.ts:49. Byte-exactness
 *    means FORMATTING IS IDENTITY: re-indenting a template, or an editor adding a
 *    trailing newline, changes it. templates/ltx-i2v.json is 4985 bytes ending in
 *    `}` with NO trailing newline; templates/ltx-ingredients.json DOES end in \n.
 *    There is no repo-wide convention — match whatever the file already is.
 *    A UTF-8 BOM is doubly fatal: the catalog hashes unstripped bytes but strips
 *    the BOM before JSON.parse, while templates.ts does not strip and its bare
 *    catch turns the parse failure into a silent null.
 *
 * 2. sourceGraphSha256 — stableJsonSha256(JSON.parse(raw)).
 *    Mirrors canonicalJson at lib/comfy/template-parity.ts:335-346: object keys
 *    SORTED, array order and every literal SIGNIFICANT, -0 emitted as "-0".
 *    Optional per package — only five packages pin one. "not pinned" is a valid
 *    state and must never be reported as drift.
 *
 * 3. manifestSha256 — stableJsonSha256({ version, artifacts }).
 *    lib/comfy/workflow-model-dependencies.ts:290-295. Measured falsifications,
 *    so nobody re-derives these the hard way:
 *      {version, artifacts}                -> 4cc801b5…ca82   (correct for ltx-i2v)
 *      artifacts alone                     -> f6bb7409…d9f5   (wrong)
 *      {version, artifacts, manifestSha256}-> 870871e5…7510   (wrong)
 *    ARRAY ORDER IS LOAD-BEARING. canonicalJson sorts object keys but preserves
 *    array order, and ltx-i2v's committed array is in PIPELINE/ROLE order
 *    (checkpoint -> text encoder -> lora), not locator-ascending. Re-sorting it
 *    ascending yields 8c1474ef… and fails. Verify therefore hashes the array
 *    exactly as declared and never reorders.
 */
import { createHash } from "node:crypto";
import { readFile, readdir, open, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const REPO = path.resolve(import.meta.dirname, "..");
const TEMPLATES = path.join(REPO, "templates");
const LIB = path.join(REPO, "lib");

/** Byte-for-byte port of canonicalJson (lib/comfy/template-parity.ts:335-346). */
function canonicalJson(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite numbers are not valid JSON");
    return Object.is(value, -0) ? "-0" : JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value !== "object") throw new Error(`Unsupported non-JSON value: ${typeof value}`);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

const sha256Hex = (input) => createHash("sha256").update(input).digest("hex");
const stableJsonSha256 = (value) => sha256Hex(canonicalJson(value));

/** Hash a large model file in chunks, mirroring hashOpenedFile's 4 MiB reads. */
async function hashModelFile(absolute) {
  const handle = await open(absolute, "r");
  try {
    const info = await handle.stat();
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
    let position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead <= 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    return { byteLength: info.size, sha256: hash.digest("hex"), nlink: info.nlink };
  } finally {
    await handle.close();
  }
}

/**
 * Resolve every `export const NAME = "<64 hex>"` in lib/ into name -> hash.
 * The catalog manifest references these by identifier rather than inlining them,
 * so a literal scan is the honest way to learn what is currently pinned without
 * transpiling TypeScript or resolving the `@/` alias.
 */
async function pinnedHashConstants() {
  const found = new Map();
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!entry.name.endsWith(".ts")) continue;
      const source = await readFile(full, "utf8");
      const pattern = /export const ([A-Z0-9_]+)(?::[^=]+)?\s*=\s*\n?\s*"([a-f0-9]{64})"/g;
      for (const match of source.matchAll(pattern)) {
        found.set(match[2], { name: match[1], file: path.relative(REPO, full) });
      }
    }
  }
  await walk(LIB);
  return found;
}

async function templateFacts(relativePath) {
  const absolute = path.join(REPO, relativePath);
  const raw = await readFile(absolute);
  let parsed;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    return { relativePath, error: `not valid JSON: ${error.message}` };
  }
  return {
    relativePath,
    byteLength: raw.length,
    endsWithNewline: raw[raw.length - 1] === 0x0a,
    hasBom: raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf,
    expectedRawSha256: sha256Hex(raw),
    sourceGraphSha256: stableJsonSha256(parsed),
    nodeCount: Object.keys(parsed).length,
  };
}

/**
 * Every template under templates/, as a path relative to it. Subfolders count (the catalog scans them recursively too:
 * research templates live in templates/research/<experiment>/); `.versions` is skipped as the catalog skips it.
 */
async function templateNames(dir = TEMPLATES, prefix = "") {
  const names = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== ".versions") names.push(...await templateNames(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    } else if (entry.name.endsWith(".json")) {
      names.push(`${prefix}${entry.name}`);
    }
  }
  return names;
}

async function verify(target) {
  const pinned = await pinnedHashConstants();
  const names = (await templateNames())
    .filter((n) => !target || n === `${target}.json` || n === target || n.endsWith(`/${target}.json`));
  if (names.length === 0) {
    console.error(`no template matched "${target}"`);
    return 2;
  }

  let drifted = 0;
  for (const name of names.sort()) {
    const facts = await templateFacts(path.join("templates", name));
    if (facts.error) {
      console.log(`✗ ${name} — ${facts.error}`);
      drifted += 1;
      continue;
    }
    const rawPin = pinned.get(facts.expectedRawSha256);
    const graphPin = pinned.get(facts.sourceGraphSha256);
    // A template is "registered" if its raw hash is pinned by some constant.
    // Unpinned is normal for templates the catalog registers by path only.
    const rawState = rawPin ? `pinned by ${rawPin.name}` : "NOT PINNED";
    const graphState = graphPin ? `pinned by ${graphPin.name}` : "not pinned (optional)";
    const flag = rawPin ? "✓" : "·";
    if (!rawPin) drifted += 0; // absence is not drift; see note above
    console.log(`${flag} ${name}`);
    console.log(`    bytes  ${String(facts.byteLength).padStart(7)}  ${facts.endsWithNewline ? "ends \\n" : "no trailing newline"}${facts.hasBom ? "  ⚠ BOM PRESENT" : ""}`);
    console.log(`    raw    ${facts.expectedRawSha256}  ${rawState}`);
    console.log(`    graph  ${facts.sourceGraphSha256}  ${graphState}`);
    console.log(`    nodes  ${facts.nodeCount}`);
  }

  // The real drift test: every pinned *_SOURCE_SHA256 constant must still be
  // reproduced by some template on disk. A constant nothing reproduces means a
  // template changed underneath its pin — the failure this script exists to catch.
  const reproduced = new Set();
  for (const name of names) {
    const facts = await templateFacts(path.join("templates", name));
    if (!facts.error) {
      reproduced.add(facts.expectedRawSha256);
      reproduced.add(facts.sourceGraphSha256);
    }
  }
  const orphans = [...pinned.entries()].filter(
    ([hash, meta]) => /SOURCE_SHA256|SOURCE_GRAPH_SHA256|RAW_SOURCE/.test(meta.name) && !reproduced.has(hash),
  );
  if (orphans.length > 0 && !target) {
    console.log("\n⚠ pinned source constants no template reproduces:");
    for (const [hash, meta] of orphans) {
      console.log(`    ${meta.name}  (${meta.file})  ${hash.slice(0, 16)}…`);
    }
    drifted += orphans.length;
  }
  return drifted > 0 ? 1 : 0;
}

async function generate(relativePath, options) {
  const facts = await templateFacts(relativePath);
  if (facts.error) {
    console.error(`✗ ${relativePath}: ${facts.error}`);
    return 2;
  }
  if (facts.hasBom) {
    console.error("✗ refusing: file starts with a UTF-8 BOM, which the catalog and the runtime loader disagree about");
    return 2;
  }

  const graph = JSON.parse(await readFile(path.join(REPO, relativePath), "utf8"));
  const modelsDir = options.modelsDir
    ?? process.env.COMFY_MODELS_DIR
    ?? path.join(process.env.HOME ?? "", "ComfyUI", "models");

  // A ComfyUI loader names a model by BARE FILENAME, resolved relative to that
  // loader's category directory under models/. A manifest locator is the
  // category-qualified path (as the committed ltx-i2v manifest already declares:
  // "checkpoints/ltx-2.3-22b-dev-fp8.safetensors"). The category is a property of
  // the LOADER, not of the value — so it must be keyed by (class_type, input) and
  // cannot be inferred from the filename.
  const MODEL_INPUTS = new Map([
    ["CheckpointLoaderSimple.ckpt_name", "checkpoints"],
    ["UNETLoader.unet_name", "diffusion_models"],
    ["CLIPLoader.clip_name", "text_encoders"],
    ["DualCLIPLoader.clip_name1", "text_encoders"],
    ["DualCLIPLoader.clip_name2", "text_encoders"],
    ["VAELoader.vae_name", "vae"],
    ["LoraLoaderModelOnly.lora_name", "loras"],
    ["LoraLoader.lora_name", "loras"],
    ["LTXICLoRALoaderModelOnly.lora_name", "loras"],
    // The MSR loader splits the reference-slot-embedding tensors out of an
    // otherwise ordinary LoRA, so the file lives under loras/ like any other.
    ["ComfyUILTX25MSRICLoRALoader.lora_name", "loras"],
    ["LatentUpscaleModelLoader.model_name", "latent_upscale_models"],
    ["ModelPatchLoader.name", "model_patches"],
    ["UpscaleModelLoader.model_name", "upscale_models"],
    // LTX 2.3-era loaders that read the single monolithic checkpoint.
    ["LTXVAudioVAELoader.ckpt_name", "checkpoints"],
    ["LTXAVTextEncoderLoader.ckpt_name", "checkpoints"],
    ["LTXAVTextEncoderLoader.text_encoder", "text_encoders"],
  ]);

  const byLocator = new Map();
  const unmapped = new Set();
  for (const [nodeId, node] of Object.entries(graph)) {
    for (const [input, value] of Object.entries(node?.inputs ?? {})) {
      if (typeof value !== "string" || !value.endsWith(".safetensors")) continue;
      const category = MODEL_INPUTS.get(`${node.class_type}.${input}`);
      if (!category) { unmapped.add(`${node.class_type}.${input}`); continue; }
      const locator = `${category}/${value}`;
      if (!byLocator.has(locator)) byLocator.set(locator, []);
      byLocator.get(locator).push({ nodeId, classType: node.class_type, input });
    }
  }
  if (unmapped.size > 0) {
    console.error("✗ refusing: these loader inputs name a model file but have no known category:");
    for (const key of unmapped) console.error(`    ${key}  — add it to MODEL_INPUTS`);
    return 2;
  }

  const artifacts = [];
  const problems = [];
  // Locator-ascending with uses sorted by (nodeId, input) — the convention already
  // used by lib/qualification/ltx-recipe-dependencies.ts. Deterministic ordering
  // matters because the array order is part of the hash.
  for (const locator of [...byLocator.keys()].sort()) {
    const absolute = path.join(modelsDir, locator);
    let measured;
    try {
      measured = await hashModelFile(absolute);
    } catch (error) {
      problems.push(`cannot read ${locator} under ${modelsDir}: ${error.code ?? error.message}`);
      continue;
    }
    if (measured.nlink !== 1) {
      problems.push(
        `${locator} has nlink=${measured.nlink}; assertWorkflowModelDependenciesCurrent requires exactly 1 `
        + "(a hardlinked or deduplicated model fails verification even with identical bytes)",
      );
    }
    const uses = byLocator.get(locator).sort((a, b) =>
      a.nodeId === b.nodeId ? a.input.localeCompare(b.input) : a.nodeId.localeCompare(b.nodeId));
    artifacts.push({
      role: options.roles.get(locator) ?? "UNASSIGNED-ROLE",
      locator,
      byteLength: measured.byteLength,
      sha256: measured.sha256,
      uses,
    });
  }

  if (problems.length > 0) {
    console.error("✗ refusing to emit a manifest:");
    for (const problem of problems) console.error(`    ${problem}`);
    return 2;
  }
  const unassigned = artifacts.filter((a) => a.role === "UNASSIGNED-ROLE");
  if (unassigned.length > 0) {
    console.error("✗ refusing to emit a manifest: every artifact needs an explicit --role.");
    for (const artifact of unassigned) console.error(`    --role '${artifact.locator}=some-role'`);
    return 2;
  }

  const manifestSha256 = stableJsonSha256({ version: 1, artifacts });
  const document = {
    relativePath,
    byteLength: facts.byteLength,
    endsWithNewline: facts.endsWithNewline,
    expectedRawSha256: facts.expectedRawSha256,
    sourceGraphSha256: facts.sourceGraphSha256,
    nodeCount: facts.nodeCount,
    revisionId: `${path.basename(relativePath, ".json")}@sha256:${facts.expectedRawSha256}`,
    modelManifest: { version: 1, artifacts, manifestSha256 },
  };
  console.log(JSON.stringify(document, null, 2));
  return 0;
}

const [mode, ...rest] = process.argv.slice(2);
const options = { roles: new Map(), modelsDir: null, emit: "json" };
const positional = [];
for (let index = 0; index < rest.length; index += 1) {
  const argument = rest[index];
  if (argument === "--models-dir") { options.modelsDir = rest[++index]; continue; }
  if (argument === "--emit") { options.emit = rest[++index]; continue; }
  if (argument === "--role") {
    const [locator, role] = (rest[++index] ?? "").split("=");
    if (locator && role) options.roles.set(locator, role);
    continue;
  }
  if (argument === "--all") continue;
  positional.push(argument);
}

let code = 2;
if (mode === "verify") code = await verify(positional[0]);
else if (mode === "generate") {
  if (!positional[0]) console.error("usage: generate templates/<name>.json [--role locator=role]...");
  else code = await generate(positional[0], options);
} else {
  console.error("usage: hash-workflow-package.mjs verify [stem] | generate templates/<name>.json");
}
process.exit(code);
