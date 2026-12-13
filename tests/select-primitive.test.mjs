/**
 * ONE DROPDOWN (Wave 2, item 2.9, 2026-09-27).
 *
 * The Select primitive drew no arrow while 34 hand-made <select>s drew the browser's, so one screen showed
 * two dropdowns and 54 of them read as text boxes (the audit's defect #6). The primitive now draws its own
 * chevron and takes `size` and `inline`, which is what the hand-made ones existed for ("the Select
 * primitive's w-full/py-2 sizing can't be overridden"). A raw <select> outside the primitive is the start
 * of the second style again. Signal Lab is excluded here as the control scanner excludes it (the owner's
 * standing exclusion; its music screens are being redesigned).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { componentRuntime } from "./component-runtime.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const PRIMITIVES = "components/ui/primitives.tsx";

function sources(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) return sources(abs);
    return entry.endsWith(".tsx") ? [abs] : [];
  });
}

test("no screen draws its own <select>; every dropdown is the Select primitive", () => {
  const found = [];
  for (const abs of ["components", "app"].flatMap((dir) => sources(path.join(ROOT, dir)))) {
    const rel = path.relative(ROOT, abs);
    if (rel === PRIMITIVES || rel.startsWith("components/signal/") || rel.startsWith("app/signal/")) continue;
    const file = ts.createSourceFile(rel, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    (function visit(node) {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(file) === "select") {
        found.push(`${rel}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
      }
      ts.forEachChild(node, visit);
    })(file);
  }
  assert.deepEqual(found, [], `use <Select size="xs|sm|md" inline> from ${PRIMITIVES}:\n${found.join("\n")}`);
});

test("the primitive draws its chevron at every size, and size and width are props, never a class fight", async () => {
  const runtime = await componentRuntime();
  const { Select } = await runtime.load("@/components/ui/primitives");
  const classesOf = (props) => runtime.render(Select, { ...props, children: null }).props.className.split(/\s+/);
  for (const size of ["xs", "sm", "md"]) {
    const block = classesOf({ size });
    assert.ok(block.includes("select-chevron") && block.includes("appearance-none"), `${size}: the arrow is drawn by the primitive`);
    assert.ok(block.includes("w-full"), `${size}: a block Select fills its field`);
    const inline = classesOf({ size, inline: true, className: "w-32" });
    assert.ok(!inline.includes("w-full"), `${size} inline: no w-full to outrank the caller's width`);
    assert.ok(inline.includes("w-32"));
    assert.equal(inline.filter((name) => /^text-(xs|sm|meta|2xs|3xs)$/.test(name)).length, 1, `${size}: exactly one type size`);
  }
  assert.ok(classesOf({ size: "sm" }).includes("h-8"), "sm is bar height, beside a Button size sm");
});
