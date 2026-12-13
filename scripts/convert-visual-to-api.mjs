#!/usr/bin/env node
/**
 * Convert a flattened ComfyUI *Visual* workflow into the API format this app
 * submits, resolving widget values against a live /object_info.
 *
 *   node scripts/convert-visual-to-api.mjs <visual.json> [--object-info URL]
 *        [--substitute old=new]... [--force NODEID.input=value]... [--out FILE]
 *
 * Prints the API graph and an assertion report. Writes only with --out.
 *
 * ── Why widget mapping cannot be guessed ──────────────────────────────────────
 *
 * `widgets_values` is a positional array against the BACKEND widget order from
 * /object_info `input_order`, NOT the node's litegraph `inputs[]` order. Those two
 * genuinely disagree: LTXVEmptyLatentAudio is (frames_number, frame_rate, batch_size)
 * in the backend but (audio_vae, frames_number, frame_rate) in litegraph;
 * ComfySwitchNode is (switch, on_false, on_true) vs (on_false, on_true, switch).
 *
 * ComfyUI 0.33.x also uses a v3 input schema this must understand:
 *   COMBO                  -> a widget, given as ["COMBO", {options:[...]}]
 *   COMFY_DYNAMICCOMBO_V3  -> a widget, and the SELECTED option contributes nested
 *                             children addressed as "<key>.<child>" (flat dotted
 *                             keys, never nested objects — finalize_prefix joins
 *                             segments with ".")
 *   COMFY_AUTOGROW_V3      -> socket container; satisfied by dotted children
 *   COMFY_MATCHTYPE_V3     -> polymorphic socket, not a widget
 *
 * And three frontend-only widget kinds INFLATE widgets_values, so the zip must be
 * lenient rather than asserting equal lengths:
 *   - control_after_generate (RandomNoise: [43,'fixed'] vs schema ['noise_seed'])
 *   - the LoadImage upload button (['', 'image'] vs ['image'])
 *   - genuinely malformed upstream data
 */
import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";

const DROP_TYPES = new Set([
  "MarkdownNote", "Note", "PreviewAny",
  "GemmaAPITextEncode",        // cloud API node; this repo is local-only
  "TextGenerateLTX2Prompt",    // local, but non-deterministic prompt rewriting
]);

const SOCKET_ONLY = new Set(["COMFY_AUTOGROW_V3", "COMFY_MATCHTYPE_V3"]);

const normalizeLinks = (links) => (links ?? []).map((l) => Array.isArray(l)
  ? { id: l[0], origin_id: l[1], origin_slot: l[2], target_id: l[3], target_slot: l[4], type: l[5] }
  : { id: l.id, origin_id: l.origin_id, origin_slot: l.origin_slot, target_id: l.target_id, target_slot: l.target_slot, type: l.type });

/** Backend widget-name sequence for a class, expanding dynamic combos by selection. */
function widgetSequence(schema, values) {
  const spec = schema.input ?? {};
  const order = schema.input_order ?? {};
  const names = [];
  let cursor = 0;
  for (const section of ["required", "optional"]) {
    for (const name of order[section] ?? Object.keys(spec[section] ?? {})) {
      const entry = (spec[section] ?? {})[name];
      if (!entry) continue;
      const type = entry[0];
      if (Array.isArray(type)) { names.push(name); cursor += 1; continue; }
      if (type === "COMFY_DYNAMICCOMBO_V3") {
        const selected = values[cursor];
        names.push(name); cursor += 1;
        const option = (entry[1]?.options ?? []).find((o) => o.key === selected);
        for (const sub of ["required", "optional"]) {
          for (const child of Object.keys((option?.inputs ?? {})[sub] ?? {})) {
            names.push(`${name}.${child}`); cursor += 1;
          }
        }
        continue;
      }
      if (type === "COMBO") { names.push(name); cursor += 1; continue; }
      if (SOCKET_ONLY.has(type)) continue;
      if (typeof type === "string" && /^(INT|FLOAT|STRING|BOOLEAN)(,|$)/.test(type)) {
        names.push(name); cursor += 1; continue;
      }
      // Anything else is a socket (MODEL, LATENT, IMAGE, …) — not a widget.
    }
  }
  return names;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  const objectInfoUrl = args.includes("--object-info")
    ? args[args.indexOf("--object-info") + 1]
    : "http://127.0.0.1:8188";
  const outPath = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
  const substitutions = new Map();
  const forced = new Map();
  args.forEach((a, i) => {
    if (a === "--substitute") { const [k, v] = (args[i + 1] ?? "").split("="); if (k) substitutions.set(k, v); }
    if (a === "--force") {
      const raw = args[i + 1] ?? "";
      const eq = raw.indexOf("=");
      if (eq > 0) forced.set(raw.slice(0, eq), raw.slice(eq + 1));
    }
  });
  if (!file) { console.error("usage: convert-visual-to-api.mjs <visual.json> [--out FILE]"); process.exit(2); }

  const objectInfo = await (await fetch(`${objectInfoUrl}/object_info`)).json();
  const doc = JSON.parse(await readFile(file, "utf8"));
  const definitions = new Map(((doc.definitions?.subgraphs) ?? []).map((d) => [String(d.id).toLowerCase(), d]));

  // ── flatten (see scripts/flatten-comfy-subgraphs.mjs for the full rationale) ──
  const contexts = [];
  function makeCtx(instanceNode, parent) {
    const definition = definitions.get(String(instanceNode.type).toLowerCase());
    const links = normalizeLinks(definition.links);
    const backed = [];
    for (let slot = 0; slot < (definition.inputs ?? []).length; slot += 1) {
      // ANY interior target with a widget marker, never ALL — see T3.
      const any = links.some((l) => l.origin_id === -10 && l.origin_slot === slot
        && (definition.nodes ?? []).find((n) => n.id === l.target_id)?.inputs?.[l.target_slot]?.widget !== undefined);
      if (any) backed.push(definition.inputs[slot].name);
    }
    const values = instanceNode.widgets_values ?? [];
    if (backed.length !== values.length) {
      throw new Error(`I3 widget-count mismatch on ${instanceNode.id} (${definition.name}): ${backed.length} vs ${values.length}`);
    }
    const promoted = new Map(backed.map((n, i) => [n, values[i]]));
    const ctx = {
      path: parent?.path ? `${parent.path}/${instanceNode.id}` : String(instanceNode.id),
      definition, links, byTarget: new Map(links.map((l) => [`${l.target_id}:${l.target_slot}`, l])),
      nodes: new Map((definition.nodes ?? []).map((n) => [n.id, n])),
      instanceNode, parent, promoted,
    };
    contexts.push(ctx);
    return ctx;
  }
  const rootLinks = normalizeLinks(doc.links);
  const root = {
    path: "", definition: null, links: rootLinks,
    byTarget: new Map(rootLinks.map((l) => [`${l.target_id}:${l.target_slot}`, l])),
    nodes: new Map((doc.nodes ?? []).map((n) => [n.id, n])),
    instanceNode: null, parent: null, promoted: new Map(),
  };
  contexts.push(root);

  const keyOf = (ctx, id) => (ctx.path ? `${ctx.path}/${id}` : String(id));

  function resolve(ctx, nodeId, slot, depth = 0) {
    if (depth > 32) return { kind: "unres" };
    if (nodeId === -10) {
      const name = ctx.definition?.inputs?.[slot]?.name;
      const instanceSlot = (ctx.instanceNode.inputs ?? []).findIndex((i) => i.name === name);
      const inbound = instanceSlot >= 0 ? ctx.parent.byTarget.get(`${ctx.instanceNode.id}:${instanceSlot}`) : undefined;
      if (inbound) return resolve(ctx.parent, inbound.origin_id, inbound.origin_slot, depth + 1);
      if (ctx.promoted.has(name)) return { kind: "lit", value: ctx.promoted.get(name) };
      return { kind: "unres", why: `boundary "${name}"` };
    }
    const node = ctx.nodes.get(nodeId);
    if (!node) return { kind: "unres", why: `node ${nodeId}` };
    if (definitions.has(String(node.type).toLowerCase())) {
      const child = makeCtx(node, ctx);
      const out = child.links.find((l) => l.target_id === -20 && l.target_slot === slot);
      if (!out) return { kind: "unres", why: `subgraph out ${slot}` };
      return resolve(child, out.origin_id, out.origin_slot, depth + 1);
    }
    if (node.type === "Reroute") {
      const inbound = ctx.byTarget.get(`${node.id}:0`);
      return inbound ? resolve(ctx, inbound.origin_id, inbound.origin_slot, depth + 1) : { kind: "unres" };
    }
    if (DROP_TYPES.has(node.type)) return { kind: "drop", type: node.type };
    return { kind: "node", key: keyOf(ctx, node.id), ctx, node, slot };
  }

  // Collect every real node across all contexts.
  const real = new Map();
  function collect(ctx) {
    for (const node of ctx.nodes.values()) {
      if (definitions.has(String(node.type).toLowerCase())) { collect(makeCtx(node, ctx)); continue; }
      if (node.type === "Reroute" || DROP_TYPES.has(node.type)) continue;
      real.set(keyOf(ctx, node.id), { ctx, node });
    }
  }
  collect(root);

  // ── build API inputs ────────────────────────────────────────────────────────
  const api = new Map();
  const problems = [];
  for (const [key, { ctx, node }] of real) {
    const schema = objectInfo[node.type];
    if (!schema) { problems.push(`unregistered class_type ${node.type} (${key})`); continue; }
    const inputs = {};

    // widgets, positional against the backend order
    const values = node.widgets_values ?? [];
    const names = widgetSequence(schema, values);
    names.forEach((name, index) => { if (index < values.length) inputs[name] = values[index]; });

    // links override widgets
    for (let slot = 0; slot < (node.inputs ?? []).length; slot += 1) {
      const link = ctx.byTarget.get(`${node.id}:${slot}`);
      if (!link) continue;
      const port = node.inputs[slot];
      const name = port?.widget?.name ?? port?.name;
      if (!name) continue;
      const resolved = resolve(ctx, link.origin_id, link.origin_slot);
      if (resolved.kind === "node") inputs[name] = [resolved.key, resolved.slot];
      else if (resolved.kind === "lit") inputs[name] = resolved.value;
      else if (resolved.kind === "drop") { delete inputs[name]; problems.push(`dropped-source edge into ${key}.${name} (${resolved.type})`); }
      else problems.push(`unresolved edge into ${key}.${name}: ${resolved.why ?? ""}`);
    }
    api.set(key, { class_type: node.type, inputs });
  }

  // forced literals (constant folding decisions the operator makes explicit)
  for (const [target, value] of forced) {
    const dot = target.lastIndexOf(".");
    const key = target.slice(0, dot);
    const input = target.slice(dot + 1);
    if (!api.has(key)) { problems.push(`--force target not in graph: ${target}`); continue; }
    let parsed = value;
    if (value === "true") parsed = true; else if (value === "false") parsed = false;
    else if (/^-?\d+$/.test(value)) parsed = Number(value);
    else if (/^\[.*\]$/.test(value)) parsed = JSON.parse(value);
    api.get(key).inputs[input] = parsed;
  }

  // ── constant-fold the switch lattice, then DCE ──────────────────────────────
  // Dropping the enhancer nodes leaves ComfySwitchNode inputs dangling. These are
  // `experimental: true` logic nodes and do not belong in a hash-registered render
  // path at all: fold them to the branch their literal `switch` selects, rewire
  // consumers, then delete. Leaving them unfolded is the sharp edge — the blueprint
  // routes the positive prompt through the enhancer BY DEFAULT, so an unfolded
  // graph either fails validation or silently renders unconditioned.
  const isRef = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === "string";
  const rewire = (fromKey, replacement) => {
    for (const entry of api.values()) {
      for (const [name, value] of Object.entries(entry.inputs)) {
        if (isRef(value) && value[0] === fromKey) entry.inputs[name] = replacement;
      }
    }
  };
  let folded = 0;
  for (let pass = 0; pass < 8; pass += 1) {
    let changed = false;
    for (const [key, entry] of [...api]) {
      const { class_type: cls, inputs } = entry;
      if (cls === "ComfySwitchNode" && typeof inputs.switch === "boolean") {
        const chosen = inputs.switch ? inputs.on_true : inputs.on_false;
        if (chosen === undefined) continue;
        rewire(key, chosen); api.delete(key); folded += 1; changed = true;
      } else if (cls === "ComfyNotNode" && typeof inputs.value === "boolean") {
        rewire(key, !inputs.value); api.delete(key); folded += 1; changed = true;
      } else if (cls === "StringContains"
        && typeof inputs.string === "string" && typeof inputs.substring === "string") {
        rewire(key, inputs.string.includes(inputs.substring)); api.delete(key); folded += 1; changed = true;
      } else if (/^Primitive(StringMultiline|String|Boolean)$/.test(cls)
        && inputs.value !== undefined && !isRef(inputs.value)) {
        // Inline prompt strings so CLIPTextEncode.text is a LITERAL — a Declared
        // Slot must name a concrete input the render core can overwrite, not a
        // link to another node. Numeric primitives are deliberately NOT inlined:
        // they are the patch points for frames / fps / seed, and folding them away
        // would leave the control map with nothing to bind to.
        rewire(key, inputs.value); api.delete(key); folded += 1; changed = true;
      }
    }
    if (!changed) break;
  }

  // Dead-code elimination from the terminal node, so nothing unreachable is pinned.
  const terminals = [...api].filter(([, e]) => /^(SaveVideo|SaveImage|SaveAudio)/.test(e.class_type)).map(([k]) => k);
  if (terminals.length > 0) {
    const live = new Set();
    const stack = [...terminals];
    while (stack.length > 0) {
      const key = stack.pop();
      if (live.has(key) || !api.has(key)) continue;
      live.add(key);
      for (const value of Object.values(api.get(key).inputs)) {
        if (isRef(value)) stack.push(value[0]);
      }
    }
    for (const key of [...api.keys()]) if (!live.has(key)) api.delete(key);
  }

  // model filename substitution (the blueprint names bf16 files that are not installed)
  let substituted = 0;
  for (const entry of api.values()) {
    for (const [name, value] of Object.entries(entry.inputs)) {
      if (typeof value === "string" && substitutions.has(value)) {
        entry.inputs[name] = substitutions.get(value); substituted += 1;
      }
    }
  }

  // A dangling edge on a node that folding later removed is not a defect — it is
  // exactly what folding exists to resolve. Only edges on SURVIVING nodes count.
  const surviving = problems.filter((p) => {
    const match = /into ([^.]+)\./.exec(p);
    return !match || api.has(match[1]);
  });

  // ── final assertions against live /object_info ──────────────────────────────
  const dangling = [];
  const unregistered = [];
  const missingRequired = [];
  for (const [key, entry] of api) {
    const schema = objectInfo[entry.class_type];
    if (!schema) { unregistered.push(`${key}:${entry.class_type}`); continue; }
    for (const [name, value] of Object.entries(entry.inputs)) {
      if (isRef(value) && !api.has(value[0])) dangling.push(`${key}.${name} -> ${value[0]}`);
    }
    // Required completeness, expanding dynamic combos by the SELECTED key and
    // treating an autogrow container as satisfied by its dotted children.
    for (const name of schema.input_order?.required ?? []) {
      const declared = (schema.input?.required ?? {})[name];
      const type = declared?.[0];
      if (SOCKET_ONLY.has(type)) {
        if (!Object.keys(entry.inputs).some((k) => k === name || k.startsWith(`${name}.`))) {
          missingRequired.push(`${key}.${name}`);
        }
        continue;
      }
      if (!(name in entry.inputs)) missingRequired.push(`${key}.${name}`);
    }
  }
  const reroutes = [...api.values()].filter((e) => e.class_type === "Reroute").length;
  const uuidTypes = [...api.values()].filter((e) => /^[0-9a-f-]{36}$/i.test(e.class_type)).length;

  console.log(`flattened real nodes : ${real.size}`);
  console.log(`folded / DCE'd away  : ${real.size - api.size}  (${folded} constant-folded)`);
  console.log(`emitted API nodes    : ${api.size}`);
  console.log(`substitutions applied: ${substituted}`);
  console.log("");
  console.log(`  unresolved edges     ${surviving.length}`);
  console.log(`  dangling refs        ${dangling.length}  ${dangling.slice(0, 3).join(" ")}`);
  console.log(`  unregistered classes ${unregistered.length}  ${unregistered.slice(0, 3).join(" ")}`);
  console.log(`  missing required     ${missingRequired.length}  ${missingRequired.slice(0, 4).join(" ")}`);
  console.log(`  Reroute / subgraph   ${reroutes} / ${uuidTypes}`);
  for (const problem of surviving.slice(0, 10)) console.log(`    ${problem}`);
  problems.length = 0;
  problems.push(...surviving, ...dangling, ...unregistered, ...missingRequired);
  if (reroutes > 0 || uuidTypes > 0) problems.push("Reroute or subgraph type leaked into output");

  if (outPath) {
    // Allocate stable API ids. Instance paths ("5004/5569") are the right KEY while
    // flattening — definitions are reusable, so a bare id is not globally unique —
    // but the emitted template should carry ordinary numeric ids like every other
    // template in this repo. Sorted for determinism: the same input must always
    // produce byte-identical output, or expectedRawSha256 is not reproducible.
    const order = [...api.keys()].sort((a, b) => a.localeCompare(b, "en"));
    const idFor = new Map(order.map((key, index) => [key, String(1000 + index)]));
    const flat = {};
    for (const key of order) {
      const entry = api.get(key);
      const inputs = {};
      for (const [name, value] of Object.entries(entry.inputs)) {
        inputs[name] = isRef(value) && idFor.has(value[0]) ? [idFor.get(value[0]), value[1]] : value;
      }
      flat[idFor.get(key)] = { class_type: entry.class_type, inputs };
    }
    await writeFile(outPath, JSON.stringify(flat, null, 1), "utf8");
    console.log(`\nwrote ${outPath}`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}

await main();
