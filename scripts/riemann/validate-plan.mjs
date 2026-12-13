#!/usr/bin/env node
/**
 * Validates the Riemann Engine task ledger (docs/riemann/implementation-plan.json) against its schema and the
 * ledger's own semantic rules. Read-only; no network; no dependencies.
 *
 * Schema: a small JSON-Schema subset evaluator covering exactly the keywords the ledger schema uses (type, enum,
 * const, pattern, required, properties, additionalProperties:false, items, uniqueItems, minLength, minimum, $ref to
 * #/$defs, minItems, format:date). An unsupported keyword is an error, so the subset cannot silently skip a rule.
 *
 * Semantics: 18 unique phases × 8 unique tasks; every depends_on / hard_task_dependencies / gate reference exists;
 * the task graph (depends_on + phase dependencies expanded to their tasks + hard task dependencies) is acyclic;
 * BASELINE_ENGINEERING does not depend on optional research phases; a passed or complete_no_useful_candidate task
 * carries at least one evidence record with every evidence_required field; relative Markdown links under
 * docs/riemann/ and docs/RIEMANN_ENGINE_PLAN.md resolve.
 *
 * Usage: node scripts/riemann/validate-plan.mjs [repoRoot]   → prints a JSON summary; exit 0 valid, 1 invalid.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SUPPORTED = new Set([
  "$schema", "$id", "title", "description", "type", "enum", "const", "pattern", "required", "properties",
  "additionalProperties", "items", "uniqueItems", "minItems", "minLength", "minimum", "format", "$ref", "$defs",
]);

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
}

export function validateSchema(schema, value, root = schema, path = "$", errors = []) {
  for (const key of Object.keys(schema)) if (!SUPPORTED.has(key)) errors.push(`${path}: unsupported schema keyword ${key}`);
  if (schema.$ref) {
    const m = /^#\/\$defs\/(.+)$/.exec(schema.$ref);
    if (!m || !root.$defs?.[m[1]]) { errors.push(`${path}: unresolvable $ref ${schema.$ref}`); return errors; }
    return validateSchema(root.$defs[m[1]], value, root, path, errors);
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typeOf(value);
    if (!types.includes(t) && !(t === "integer" && types.includes("number"))) {
      errors.push(`${path}: expected ${types.join("|")}, got ${t}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.some((e) => e === value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
  if ("const" in schema && schema.const !== value) errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  if (typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) errors.push(`${path}: does not match ${schema.pattern}`);
    if (schema.minLength != null && [...value].length < schema.minLength) errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.format === "date") {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
      if (!d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) errors.push(`${path}: not a calendar date`);
    } else if (schema.format) errors.push(`${path}: unsupported format ${schema.format}`);
  }
  if (typeof value === "number" && schema.minimum != null && value < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errors.push(`${path}: items not unique`);
    if (schema.items) value.forEach((v, i) => validateSchema(schema.items, v, root, `${path}[${i}]`, errors));
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const r of schema.required ?? []) if (!(r in value)) errors.push(`${path}: missing ${r}`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) validateSchema(schema.properties[k], v, root, `${path}.${k}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: unexpected property ${k}`);
    }
  }
  return errors;
}

export function validatePlan(plan, repoRoot) {
  const errors = [];
  const phases = plan.phases ?? [];
  const phaseIds = phases.map((p) => p.id);
  if (phases.length !== 18) errors.push(`expected 18 phases, found ${phases.length}`);
  if (new Set(phaseIds).size !== phaseIds.length) errors.push("duplicate phase ids");
  const tasks = new Map();
  for (const p of phases) {
    if (p.tasks.length !== 8) errors.push(`${p.id}: expected 8 tasks, found ${p.tasks.length}`);
    for (const t of p.tasks) {
      if (tasks.has(t.id)) errors.push(`duplicate task ${t.id}`);
      if (!t.id.startsWith(`${p.id}-`)) errors.push(`${t.id} is listed under ${p.id}`);
      tasks.set(t.id, { ...t, phase: p.id });
    }
  }
  if (tasks.size !== 144) errors.push(`expected 144 tasks, found ${tasks.size}`);
  const edges = new Map([...tasks.keys()].map((id) => [id, new Set()]));
  const phaseTasks = (pid) => phases.find((p) => p.id === pid)?.tasks.map((t) => t.id) ?? null;
  for (const p of phases) {
    for (const d of p.dependencies) if (!phaseIds.includes(d)) errors.push(`${p.id}: unknown phase dependency ${d}`);
    for (const d of p.optional_phase_dependencies) if (!phaseIds.includes(d)) errors.push(`${p.id}: unknown optional phase ${d}`);
    for (const d of p.hard_task_dependencies) if (!tasks.has(d)) errors.push(`${p.id}: unknown hard task ${d}`);
    for (const g of p.entry_gate_ids) if (!plan.release_gates.some((x) => x.id === g)) errors.push(`${p.id}: unknown gate ${g}`);
    const hard = [...p.dependencies.flatMap((d) => phaseTasks(d) ?? []), ...p.hard_task_dependencies];
    for (const t of p.tasks) {
      for (const d of t.depends_on) {
        if (!tasks.has(d)) errors.push(`${t.id}: unknown dependency ${d}`);
        else edges.get(t.id).add(d);
      }
      for (const d of hard) if (tasks.has(d)) edges.get(t.id).add(d);
    }
  }
  // Cycle check (iterative DFS, three colours).
  const colour = new Map();
  for (const start of edges.keys()) {
    if (colour.get(start)) continue;
    const stack = [[start, [...edges.get(start)]]];
    colour.set(start, 1);
    while (stack.length) {
      const [node, rest] = stack[stack.length - 1];
      if (!rest.length) { colour.set(node, 2); stack.pop(); continue; }
      const next = rest.pop();
      if (colour.get(next) === 1) { errors.push(`dependency cycle through ${node} -> ${next}`); continue; }
      if (!colour.get(next)) { colour.set(next, 1); stack.push([next, [...edges.get(next)]]); }
    }
  }
  for (const g of plan.release_gates) for (const t of g.required_tasks) if (!tasks.has(t)) errors.push(`gate ${g.id}: unknown task ${t}`);
  const baseline = plan.release_gates.find((g) => g.id === "BASELINE_ENGINEERING");
  const research = new Set(["P07", "P08", "P09", "P10", "P11", "P12", "P13", "P14"]);
  for (const t of baseline?.required_tasks ?? []) if (research.has(t.slice(0, 3))) errors.push(`BASELINE_ENGINEERING requires research task ${t}`);
  // Baseline closure must not reach a research phase through hard dependencies.
  const reach = new Set(); const todo = [...(baseline?.required_tasks ?? [])];
  while (todo.length) { const id = todo.pop(); if (reach.has(id)) continue; reach.add(id); for (const d of edges.get(id) ?? []) todo.push(d); }
  for (const id of reach) if (research.has(id.slice(0, 3))) errors.push(`BASELINE_ENGINEERING hard-depends on research task ${id}`);
  // Evidence.
  for (const t of tasks.values()) {
    if (t.status === "passed" || t.status === "complete_no_useful_candidate") {
      if (!t.evidence.length) errors.push(`${t.id} is ${t.status} without evidence`);
      for (const e of t.evidence) for (const f of t.evidence_required) if (e[f] == null || (Array.isArray(e[f]) && f !== "limitations" && !e[f].length)) errors.push(`${t.id}: evidence lacks ${f}`);
    }
    if (t.status === "resource_blocked" && !t.evidence.some((e) => (e.limitations ?? []).length)) errors.push(`${t.id} is resource_blocked without a recorded cause`);
  }
  // Links.
  if (repoRoot) {
    const files = [join(repoRoot, "docs/RIEMANN_ENGINE_PLAN.md"), ...readdirSync(join(repoRoot, "docs/riemann")).filter((f) => f.endsWith(".md")).map((f) => join(repoRoot, "docs/riemann", f))];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/\]\(([^)\s#]+)(#[^)\s]*)?\)/g)) {
        const target = m[1];
        if (/^[a-z]+:/i.test(target)) continue;
        if (!existsSync(resolve(dirname(f), target))) errors.push(`${f.slice(repoRoot.length + 1)}: broken link ${target}`);
      }
    }
  }
  const counts = {};
  for (const t of tasks.values()) counts[t.status] = (counts[t.status] ?? 0) + 1;
  return { errors, counts, phases: phases.length, tasks: tasks.size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../.."));
  const plan = JSON.parse(readFileSync(join(root, "docs/riemann/implementation-plan.json"), "utf8"));
  const schema = JSON.parse(readFileSync(join(root, "docs/riemann/implementation-plan.schema.json"), "utf8"));
  const schemaErrors = validateSchema(schema, plan);
  const result = validatePlan(plan, root);
  const errors = [...schemaErrors, ...result.errors];
  process.stdout.write(`${JSON.stringify({ valid: errors.length === 0, errors, counts: result.counts, phases: result.phases, tasks: result.tasks }, null, 2)}\n`);
  process.exit(errors.length ? 1 : 0);
}
