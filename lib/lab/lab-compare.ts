import type { JsonValue } from "@/lib/receipts/types";
import type { LabRecipe, LabRecipeNodeFact } from "@/lib/lab/lab-recipe";
import { LAB_MODES, LAB_MODE_IDS, labDerivedSlotIds, labDerivedSlotSources } from "@/lib/lab/lab-modes";

/**
 * IS THIS COMPARISON CONTROLLED? Computed from two receipts, never from the
 * forms that asked for them.
 *
 * Owner: "OH I LIKE THAT, how do we reproduce that". Judging A against B by
 * eye only teaches something when exactly one thing differs, and the plan's
 * own history is two seeds read from intent rather than receipts
 * (MEASURED_REFERENCE §8bl) and a whole night of cells that differed in a
 * variable nobody listed (§8au). So this reads BOTH recipes (each a pure
 * function of its Generation Receipt, `lib/lab/lab-recipe.ts`) and counts
 * every difference:
 *
 * - the package revision;
 * - every Declared Slot binding, except the output prefix (always per-Run)
 *   and the input-file selectors (per-Run staging names; the inputs are
 *   compared by their SHA-256 instead);
 * - every input picture, by role and digest;
 * - every literal of the executed graph that no binding explains (so a
 *   fixed stage-2 seed, a codec or a sampler that differs between two
 *   packages is counted, not hidden).
 *
 * Slots the Lab DERIVES from another (the keyframe resize follows width and
 * height) are listed but not counted while what they follow differs too: they
 * are consequences, not choices. A derived value that differs while the
 * slots it follows are EQUAL is counted: nothing the artist chose moved it,
 * so the derivation itself did (a Run admitted before a change to it), and
 * calling that pair a reproduction would sell a setting change as noise.
 *
 * 0 differences: the same recipe (a reproduction). 1: controlled, and the one
 * knob is named. More: not controlled, and every difference is listed.
 *
 * Client-safe: pure.
 */

export type LabComparisonVerdict = "same-recipe" | "controlled" | "not-controlled" | "unreadable";

export interface LabRecipeDifference {
  /** What differs, in the Lab's knob words: `package`, `slot:<id>`, `input:<role>`, `graph:<node>.<field>`. */
  readonly knob: string;
  readonly kind: "package" | "binding" | "input" | "graph" | "derived";
  readonly a: string;
  readonly b: string;
  /** Derived differences follow another knob and are not counted. */
  readonly counted: boolean;
}

export interface LabRecipeComparison {
  readonly verdict: LabComparisonVerdict;
  readonly label: string;
  readonly differences: readonly LabRecipeDifference[];
  /** Every noise seed each executed graph carried, read from its receipt. */
  readonly seeds: { readonly a: string; readonly b: string };
}

const INPUT_SELECTOR_SLOTS = new Set(
  LAB_MODE_IDS.flatMap((mode) => LAB_MODES[mode].engines.flatMap((engine) => [...engine.inputSlots])),
);
const DERIVED_SLOTS = new Set(LAB_MODE_IDS.flatMap((mode) => labDerivedSlotIds(mode)));
const IGNORED_SLOTS = new Set(["outputPrefix"]);

function show(value: JsonValue | undefined): string {
  if (value === undefined) return "absent";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function seedsOf(recipe: LabRecipe): string {
  return recipe.seeds.map((seed) => `${seed.nodeId}.${seed.field}=${show(seed.value)}`).join("  ") || "none";
}

function facts(recipe: LabRecipe): readonly LabRecipeNodeFact[] {
  return [...recipe.weights, ...recipe.sampling, ...recipe.conditioning, ...recipe.output, ...recipe.other];
}

const pathKey = (path: readonly (string | number)[]): string => path.join("\0");

export function compareLabRecipes(a: LabRecipe, b: LabRecipe): LabRecipeComparison {
  const seeds = { a: seedsOf(a), b: seedsOf(b) };
  if (!a.graphSource || !b.graphSource || !a.revisionId || !b.revisionId) {
    return {
      verdict: "unreadable",
      label: "Not comparable yet: a receipt has no compiled graph to read.",
      differences: [],
      seeds,
    };
  }
  const differences: LabRecipeDifference[] = [];
  const push = (difference: Omit<LabRecipeDifference, "counted"> & { counted?: boolean }) =>
    differences.push({ counted: true, ...difference });

  if (a.revisionId !== b.revisionId) push({ knob: "package", kind: "package", a: a.revisionId, b: b.revisionId });

  /* Bindings, by slot. Paths any binding reached are "explained" and skipped in the graph pass. */
  const explained = new Set<string>();
  const bindingsA = new Map(a.bindings.map((binding) => [binding.slot, binding]));
  const bindingsB = new Map(b.bindings.map((binding) => [binding.slot, binding]));
  for (const binding of [...a.bindings, ...b.bindings]) {
    if (binding.path) explained.add(`${binding.path[0]}\0${pathKey(binding.path.slice(1))}`);
  }
  const slotIds = [...new Set([...bindingsA.keys(), ...bindingsB.keys()])].sort();
  for (const slot of slotIds) {
    if (IGNORED_SLOTS.has(slot) || INPUT_SELECTOR_SLOTS.has(slot)) continue;
    const left = bindingsA.get(slot)?.value;
    const right = bindingsB.get(slot)?.value;
    if (show(left) === show(right)) continue;
    const derived = DERIVED_SLOTS.has(slot);
    /* A consequence only while something it follows differs as well. */
    const follows = derived && (labDerivedSlotSources(slot) ?? []).some((source) =>
      show(bindingsA.get(source)?.value) !== show(bindingsB.get(source)?.value));
    push({ knob: `slot:${slot}`, kind: derived ? "derived" : "binding", a: show(left), b: show(right), counted: !follows });
  }

  /* Inputs, by role and digest. */
  const inputsA = new Map(a.inputs.map((input) => [input.role ?? "input", input.sha256]));
  const inputsB = new Map(b.inputs.map((input) => [input.role ?? "input", input.sha256]));
  for (const role of [...new Set([...inputsA.keys(), ...inputsB.keys()])].sort()) {
    const left = inputsA.get(role);
    const right = inputsB.get(role);
    if (left === right) continue;
    push({ knob: `input:${role}`, kind: "input", a: left ?? "absent", b: right ?? "absent" });
  }

  /* Every executed literal no binding explains. */
  const literalsA = new Map<string, JsonValue>();
  const literalsB = new Map<string, JsonValue>();
  const classA = new Map(facts(a).map((fact) => [fact.nodeId, fact.classType]));
  const classB = new Map(facts(b).map((fact) => [fact.nodeId, fact.classType]));
  for (const [target, recipe] of [[literalsA, a], [literalsB, b]] as const) {
    for (const fact of facts(recipe)) {
      for (const [field, value] of Object.entries(fact.literals)) target.set(`${fact.nodeId}\0inputs\0${field}`, value);
    }
  }
  for (const nodeId of [...new Set([...classA.keys(), ...classB.keys()])].sort((x, y) => x.localeCompare(y, "en", { numeric: true }))) {
    const left = classA.get(nodeId);
    const right = classB.get(nodeId);
    if (left !== right) push({ knob: `graph:${nodeId}`, kind: "graph", a: left ?? "absent", b: right ?? "absent" });
  }
  const literalKeys = [...new Set([...literalsA.keys(), ...literalsB.keys()])].sort();
  for (const key of literalKeys) {
    if (explained.has(key)) continue;
    const [nodeId, , field] = key.split("\0");
    if (classA.get(nodeId) !== classB.get(nodeId)) continue;
    const left = literalsA.get(key);
    const right = literalsB.get(key);
    if (show(left) === show(right)) continue;
    push({ knob: `graph:${nodeId}.${field}`, kind: "graph", a: show(left), b: show(right) });
  }

  const counted = differences.filter((difference) => difference.counted);
  const verdict: LabComparisonVerdict = counted.length === 0 ? "same-recipe" : counted.length === 1 ? "controlled" : "not-controlled";
  const label = verdict === "same-recipe"
    ? a.runId === b.runId ? "The same Run." : "Same recipe: a reproduction. Any difference you see is the renderer's, not a setting's."
    : verdict === "controlled"
      ? `Controlled: exactly one thing differs, ${counted[0].knob}.`
      : `Not controlled: ${counted.length} differences.`;
  return { verdict, label, differences: Object.freeze(differences), seeds };
}
