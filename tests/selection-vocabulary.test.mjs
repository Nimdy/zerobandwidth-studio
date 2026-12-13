/**
 * "THIS ONE" IS SAID ONE WAY (Wave 2, item 2.8, 2026-09-27).
 *
 * The chosen tab, mode, filter or chip was hand-spelled `bg-accent/15 text-accent` in 19 places across 13
 * files, beside `/10` and `/20` variants, and only 3 of those sets told assistive tech which one was on.
 * The wash now lives in `components/ui/primitives.tsx` (ACCENT_WASH), reached through `optionTone`, a chip
 * Button's `selected`, or `Segmented`, and the primitives say the state (aria-pressed, -selected, -checked).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

function sources(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) return sources(abs);
    return /\.(tsx|ts)$/.test(entry) ? [abs] : [];
  });
}

test("the accent wash is spelled once, in the primitives", () => {
  const found = [];
  for (const abs of ["components", "app"].flatMap((dir) => sources(path.join(ROOT, dir)))) {
    const rel = path.relative(ROOT, abs);
    readFileSync(abs, "utf8").split("\n").forEach((line, index) => {
      if (line.includes("bg-accent/15 text-accent")) found.push(`${rel}:${index + 1}`);
    });
  }
  const elsewhere = found.filter((site) => !site.startsWith("components/ui/primitives.tsx:"));
  assert.deepEqual(elsewhere, [], `use optionTone(on), <Button variant="chip" selected>, <Segmented> or ACCENT_WASH:\n${elsewhere.join("\n")}`);
  assert.equal(found.length, 1, "exactly one spelling, ACCENT_WASH's");
});

test("a selected chip is lit and says so; a caller that names its own state keeps it", async () => {
  const runtime = await componentRuntime();
  const { Button, ACCENT_WASH } = await runtime.load("@/components/ui/primitives");
  const on = runtime.render(Button, { variant: "chip", size: "xs", selected: true, children: "Section 1" });
  const off = runtime.render(Button, { variant: "chip", size: "xs", selected: false, children: "Section 2" });
  assert.ok(on.props.className.includes(ACCENT_WASH), "the selected chip wears the wash");
  assert.ok(!off.props.className.includes(ACCENT_WASH), "an unselected chip does not");
  assert.equal(on.props["aria-pressed"], true);
  assert.equal(off.props["aria-pressed"], false);
  const step = runtime.render(Button, { variant: "chip", selected: true, "aria-current": "step", children: "Brief" });
  assert.equal(step.props["aria-pressed"], undefined, "a step is aria-current, not also pressed");
  assert.equal(step.props["aria-current"], "step");
  const plain = runtime.render(Button, { children: "Save" });
  assert.equal(plain.props["aria-pressed"], undefined, "an ordinary button is not a toggle");
  runtime.dispose?.();
});

test("Segmented says what the set is and which one is chosen, and reports a choice", async () => {
  const runtime = await componentRuntime();
  const { Segmented, ACCENT_WASH } = await runtime.load("@/components/ui/primitives");
  const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
  const expected = { radio: ["radiogroup", "radio", "aria-checked"], tabs: ["tablist", "tab", "aria-selected"], pressed: ["group", undefined, "aria-pressed"] };
  for (const [semantics, [group, item, state]] of Object.entries(expected)) {
    const chosen = [];
    const tree = runtime.render(Segmented, { label: "Set", value: "b", options, onChange: (id) => chosen.push(id), semantics });
    assert.equal(tree.props.role, group, `${semantics}: the set's role`);
    const buttons = renderedNodes(tree, (node) => node.type === "button");
    assert.deepEqual(buttons.map((button) => button.props.role), [item, item]);
    assert.deepEqual(buttons.map((button) => button.props[state]), [false, true], `${semantics}: ${state} marks the chosen one`);
    assert.deepEqual(buttons.map((button) => button.props.className.includes(ACCENT_WASH)), [false, true]);
    buttons[0].props.onClick();
    assert.deepEqual(chosen, ["a"]);
  }
  runtime.dispose?.();
});
