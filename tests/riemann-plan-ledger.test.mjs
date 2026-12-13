// The Riemann task ledger stays schema-valid, acyclic and honest: a passed task carries evidence, the baseline gate
// never reaches research tasks, and links resolve. Mutations prove the checks bite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validatePlan, validateSchema } from "../scripts/riemann/validate-plan.mjs";

const plan = JSON.parse(readFileSync("docs/riemann/implementation-plan.json", "utf8"));
const schema = JSON.parse(readFileSync("docs/riemann/implementation-plan.schema.json", "utf8"));
const clone = () => structuredClone(plan);
const task = (p, id) => p.phases.flatMap((x) => x.tasks).find((t) => t.id === id);

test("the ledger is valid against its schema and its semantic rules", () => {
  assert.deepEqual(validateSchema(schema, plan), []);
  const r = validatePlan(plan, process.cwd());
  assert.deepEqual(r.errors, []);
  assert.equal(r.tasks, 144);
});

test("a passed task without evidence is refused", () => {
  const p = clone();
  const t = task(p, "P17-T08");
  t.status = "passed"; t.evidence = [];
  assert.ok(validatePlan(p).errors.some((e) => e.includes("P17-T08 is passed without evidence")));
});

test("a cycle and an unknown dependency are refused", () => {
  const p = clone();
  task(p, "P00-T01").depends_on = ["P00-T08"];
  task(p, "P00-T02").depends_on.push("P99-T01");
  const errors = validatePlan(p).errors;
  assert.ok(errors.some((e) => e.startsWith("dependency cycle")));
  assert.ok(errors.some((e) => e.includes("unknown dependency P99-T01")));
});

test("the baseline gate cannot acquire a research dependency", () => {
  const p = clone();
  task(p, "P06-T08").depends_on.push("P09-T01");
  assert.ok(validatePlan(p).errors.some((e) => e.includes("hard-depends on research task P09-T01")));
});

test("the schema subset refuses an unknown status and an unexpected field", () => {
  const p = clone();
  task(p, "P00-T01").status = "done";
  task(p, "P00-T02").extra = true;
  const errors = validateSchema(schema, p);
  assert.ok(errors.some((e) => e.includes("not in enum")));
  assert.ok(errors.some((e) => e.includes("unexpected property extra")));
});
