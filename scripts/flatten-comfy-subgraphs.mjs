#!/usr/bin/env node
/**
 * Flatten a ComfyUI *Visual* workflow that uses subgraph definitions into a single
 * flat node namespace, so it can be converted to the API format this app submits.
 *
 *   node scripts/flatten-comfy-subgraphs.mjs <visual.json> [--json] [--quiet]
 *
 * Read-only. Prints a report, and with --json the flattened graph.
 *
 * ── Why this cannot be done by hand, or naively ───────────────────────────────
 *
 * The LTX 2.5 blueprints keep most of their graph inside `definitions.subgraphs`.
 * The I2V one has 18 root nodes but 59 total. A converter that walks the flat
 * `nodes` array drops 41 of them and still emits syntactically valid JSON.
 *
 * Six traps, each of which silently produces a wrong-but-valid graph:
 *
 *  T1  Two link serializations in one file. Root links are ARRAYS
 *      [id, origin_id, origin_slot, target_id, target_slot, type]; subgraph
 *      interior links are OBJECTS with those same field names. Normalize first.
 *
 *  T2  A subgraph instance's promoted widget values OVERRIDE the interior node's
 *      own widgets_values, and the interiors are stale. In the I2V blueprint the
 *      `Load Models` interiors still say `ltx-2.5-22b-dev-transformer-bf16` and
 *      `ViT-B-32.pt`. Precedence: inbound link > instance promotion > interior widget.
 *
 *  T3  THE DANGEROUS ONE. Deciding which definition inputs are "widget-backed"
 *      (and therefore consume a promoted value) must use ANY, not ALL, of the
 *      interior targets. `Load Models` input `gemma_path_1` targets both
 *      UNETLoader.unet_name (widget marker present) and a Reroute (marker absent).
 *      Under an ALL reading it is judged NOT widget-backed, producing 4 names for
 *      5 values — zip() truncates silently, the transformer loses its filename and
 *      falls back to the dev model, and a CLIPLoader receives a transformer name.
 *      The same bug scrambles `Input Parameters`, dropping the POSITIVE PROMPT
 *      into a boolean switch and a seed integer into a string field.
 *      Reconciled across all nine 2.5 blueprints: ANY = 47/47 instances exact;
 *      ALL = every file corrupts. Invariant I3 below is what catches it.
 *
 *  T4  `Reroute` is frontend-only — /object_info has no such class on v0.33.1. It
 *      must be rewired THROUGH, never emitted. Distinct from `extra.reroutes` and
 *      per-subgraph `reroutes[]`, which are cosmetic waypoints to ignore entirely.
 *
 *  T5  Two index spaces per node: a link's target_slot indexes the INSTANCE's
 *      inputs[]; widgets_values map onto the DEFINITION's inputs[] in definition
 *      order. These diverge (Preprocess: 9 vs 10, Decode: 5 vs 10). Resolve
 *      boundary inputs by NAME, never by index.
 *
 *  T6  Key nodes by instance path (`5514/3159`), not bare id. Definitions are
 *      reusable across files, so bare ids are not globally unique.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

/** Frontend-only or non-executable node types that must never reach the API graph. */
const DROP_TYPES = new Set([
  "MarkdownNote", "Note", "PreviewAny",
  // Cloud API nodes. This repo's baseline is local-only ComfyUI, and these call out.
  "GemmaAPITextEncode", "TextGenerateLTX2Prompt",
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** T1: root links are arrays, subgraph links are objects. One shape out. */
function normalizeLinks(links) {
  const out = [];
  for (const link of links ?? []) {
    if (Array.isArray(link)) {
      const [id, origin_id, origin_slot, target_id, target_slot, type] = link;
      out.push({ id, origin_id, origin_slot, target_id, target_slot, type });
    } else if (link && typeof link === "object") {
      const { id, origin_id, origin_slot, target_id, target_slot, type } = link;
      out.push({ id, origin_id, origin_slot, target_id, target_slot, type });
    }
  }
  return out;
}

const indexLinks = (links) => {
  const byTarget = new Map();
  for (const link of links) byTarget.set(`${link.target_id}:${link.target_slot}`, link);
  return byTarget;
};

/**
 * T3: a definition input is widget-backed if ANY interior target carries a widget
 * marker. Using ALL silently mis-zips promoted values onto the wrong inputs.
 */
function widgetBackedInputs(definition, interiorLinks) {
  const names = [];
  for (let slot = 0; slot < (definition.inputs ?? []).length; slot += 1) {
    const input = definition.inputs[slot];
    let backed = false;
    for (const link of interiorLinks) {
      if (link.origin_id !== -10 || link.origin_slot !== slot) continue;
      const target = (definition.nodes ?? []).find((n) => n.id === link.target_id);
      const targetInput = target?.inputs?.[link.target_slot];
      if (targetInput && targetInput.widget !== undefined) { backed = true; break; }
    }
    if (backed) names.push({ name: input.name, slot });
  }
  return names;
}

async function flatten(file) {
  const doc = JSON.parse(await readFile(file, "utf8"));
  const definitions = new Map(
    ((doc.definitions?.subgraphs) ?? []).map((d) => [String(d.id).toLowerCase(), d]),
  );
  const rootLinks = normalizeLinks(doc.links);
  const report = {
    file: path.basename(file),
    rootNodes: (doc.nodes ?? []).length,
    subgraphDefinitions: definitions.size,
    totalNodes: (doc.nodes ?? []).length
      + [...definitions.values()].reduce((sum, d) => sum + (d.nodes ?? []).length, 0),
    instances: 0, reroutes: 0, dropped: [], widgetCounts: {}, emitted: 0,
    inDegree: { link: 0, lit: 0, drop: 0, unres: 0 },
    modeViolations: [], errors: [],
  };

  /** Build a context for a subgraph instance: its definition, links, promoted map. */
  function contextFor(instanceNode, parentCtx) {
    const definition = definitions.get(String(instanceNode.type).toLowerCase());
    const links = normalizeLinks(definition.links);
    const backed = widgetBackedInputs(definition, links);
    const values = instanceNode.widgets_values ?? [];

    // I3 — the invariant that actually catches T3. In-degree conservation does NOT.
    report.widgetCounts[definition.name ?? definition.id] = backed.length;
    if (backed.length !== values.length) {
      report.errors.push(
        `I3 widget-count mismatch on instance ${instanceNode.id} (${definition.name}): `
        + `${backed.length} widget-backed definition inputs vs ${values.length} promoted values`,
      );
    }
    const promoted = new Map();
    backed.forEach((entry, index) => { if (index < values.length) promoted.set(entry.name, values[index]); });

    return {
      path: parentCtx ? `${parentCtx.path}/${instanceNode.id}` : String(instanceNode.id),
      definition,
      links,
      byTarget: indexLinks(links),
      nodes: new Map((definition.nodes ?? []).map((n) => [n.id, n])),
      instanceNode,
      parent: parentCtx,
      promoted,
    };
  }

  const rootCtx = {
    path: "", definition: null, links: rootLinks, byTarget: indexLinks(rootLinks),
    nodes: new Map((doc.nodes ?? []).map((n) => [n.id, n])),
    instanceNode: null, parent: null, promoted: new Map(),
  };

  const memo = new Map();

  /** Resolve what feeds (node_id, slot) within ctx, crossing boundaries as needed. */
  function resolve(ctx, nodeId, slot, depth = 0) {
    if (depth > 32) return { kind: "unres", why: "recursion depth" };
    const key = `${ctx.path}|${nodeId}|${slot}`;
    if (memo.has(key)) return memo.get(key);
    const answer = resolveUncached(ctx, nodeId, slot, depth);
    memo.set(key, answer);
    return answer;
  }

  function resolveUncached(ctx, nodeId, slot, depth) {
    // T5 — boundary out of a subgraph. Resolve by NAME; index spaces differ.
    if (nodeId === -10) {
      const name = ctx.definition?.inputs?.[slot]?.name;
      if (name === undefined) return { kind: "unres", why: `no def input at slot ${slot}` };
      const instance = ctx.instanceNode;
      const instanceSlot = (instance.inputs ?? []).findIndex((i) => i.name === name);
      const inbound = instanceSlot >= 0
        ? ctx.parent.byTarget.get(`${instance.id}:${instanceSlot}`)
        : undefined;
      if (inbound) return resolve(ctx.parent, inbound.origin_id, inbound.origin_slot, depth + 1);
      if (ctx.promoted.has(name)) return { kind: "lit", value: ctx.promoted.get(name) };
      return { kind: "unres", why: `boundary input "${name}" neither linked nor promoted` };
    }

    const node = ctx.nodes.get(nodeId);
    if (!node) return { kind: "unres", why: `no node ${nodeId} in ${ctx.path || "root"}` };
    if (node.mode !== undefined && node.mode !== 0) {
      report.modeViolations.push(`${ctx.path}/${node.id} mode=${node.mode}`);
    }

    // Descend into a subgraph instance: find the interior link feeding output `slot`.
    if (definitions.has(String(node.type).toLowerCase())) {
      const childCtx = contextFor(node, ctx);
      const outbound = childCtx.links.find((l) => l.target_id === -20 && l.target_slot === slot);
      if (!outbound) return { kind: "unres", why: `subgraph ${node.id} has no output ${slot}` };
      return resolve(childCtx, outbound.origin_id, outbound.origin_slot, depth + 1);
    }

    // T4 — Reroute is frontend-only: pass straight through.
    if (node.type === "Reroute") {
      const inbound = ctx.byTarget.get(`${node.id}:0`);
      if (!inbound) return { kind: "unres", why: `Reroute ${node.id} has no input` };
      return resolve(ctx, inbound.origin_id, inbound.origin_slot, depth + 1);
    }

    if (DROP_TYPES.has(node.type)) return { kind: "drop", type: node.type, id: `${ctx.path}/${node.id}` };
    return { kind: "node", ctx, node, slot };
  }

  // Walk every context, classify every real node, and resolve every inbound edge.
  const emitted = new Map();
  function walk(ctx) {
    for (const node of ctx.nodes.values()) {
      if (node.mode !== undefined && node.mode !== 0) report.modeViolations.push(`${ctx.path}/${node.id} mode=${node.mode}`);
      if (definitions.has(String(node.type).toLowerCase())) {
        report.instances += 1;
        walk(contextFor(node, ctx));
        continue;
      }
      if (node.type === "Reroute") { report.reroutes += 1; continue; }
      if (DROP_TYPES.has(node.type)) { report.dropped.push(`${node.type}#${node.id}`); continue; }

      const flatKey = ctx.path ? `${ctx.path}/${node.id}` : String(node.id);
      emitted.set(flatKey, { type: node.type, ctx, node });

      // I2 — every inbound edge on a real node must resolve to exactly one outcome.
      for (let slot = 0; slot < (node.inputs ?? []).length; slot += 1) {
        const link = ctx.byTarget.get(`${node.id}:${slot}`);
        if (!link) continue;
        const resolved = resolve(ctx, link.origin_id, link.origin_slot);
        const bucket = resolved.kind === "node" ? "link" : resolved.kind;
        report.inDegree[bucket] = (report.inDegree[bucket] ?? 0) + 1;
        if (resolved.kind === "unres") {
          report.errors.push(`I2 unresolved edge into ${flatKey}.${node.inputs[slot]?.name ?? slot}: ${resolved.why}`);
        }
      }
    }
  }
  walk(rootCtx);
  report.emitted = emitted.size;

  // I1 — node conservation.
  const expected = report.totalNodes - report.instances - report.reroutes - report.dropped.length;
  report.i1 = { expected, actual: emitted.size, ok: expected === emitted.size };
  return { report, emitted };
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: flatten-comfy-subgraphs.mjs <visual.json> [--json]");
  process.exit(2);
}
const { report, emitted } = await flatten(file);

console.log(`${report.file}`);
console.log(`  root nodes            ${report.rootNodes}`);
console.log(`  subgraph definitions  ${report.subgraphDefinitions}`);
console.log(`  total nodes           ${report.totalNodes}`);
console.log(`  subgraph instances    ${report.instances}`);
console.log(`  Reroute (rewired)     ${report.reroutes}`);
console.log(`  dropped types         ${report.dropped.length}  ${report.dropped.join(" ")}`);
console.log("");
console.log(`  I1 node conservation  ${report.i1.expected} expected / ${report.i1.actual} emitted  ${report.i1.ok ? "OK" : "FAIL"}`);
console.log(`  I2 in-degree          ${JSON.stringify(report.inDegree)}  total ${Object.values(report.inDegree).reduce((a, b) => a + b, 0)}`);
console.log(`  I3 widget counts      ${JSON.stringify(report.widgetCounts)}`);
console.log(`  mode!==0 violations   ${report.modeViolations.length}`);
if (report.errors.length > 0) {
  console.log(`\n  ✗ ${report.errors.length} invariant failure(s):`);
  for (const error of report.errors.slice(0, 12)) console.log(`      ${error}`);
}
if (args.includes("--json")) {
  console.log(JSON.stringify([...emitted.keys()], null, 1));
}
process.exit(report.errors.length === 0 && report.i1.ok ? 0 : 1);
