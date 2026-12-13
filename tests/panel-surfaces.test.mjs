/**
 * A BOX IS A PANEL, AND ITS TONE IS A PROP (Wave 2, item 2.6, 2026-09-27).
 *
 * `Card` carried its own recipe (with a backdrop blur) beside the Panel levels, and 9 callers tinted it by
 * passing `border-danger/40 bg-danger/10`, `border-good/30` or `border-accent/30` as classes. `cn` joins, it
 * does not merge, so the stylesheet decided between `border-line` and `border-danger/40`, and `border-line`
 * sorts later: a refused publication, a failed fetch and a verified workflow all rendered as plain panels.
 * The tone is Panel's `tone` now, and no caller passes a border colour, a background or a radius to a Panel.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { componentRuntime } from "./component-runtime.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SURFACE_CLASS = /^(rounded(-\w+)?|border-(?!l\b|l-|r\b|r-|t\b|t-|b\b|b-|x\b|y\b|dashed|solid|0|2)[\w/[\].-]+|bg-[\w/[\].-]+)$/;

function sources(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) return sources(abs);
    return entry.endsWith(".tsx") ? [abs] : [];
  });
}

test("no screen tints or rounds a Panel with classes; its tone and level are props", () => {
  const found = [];
  for (const abs of ["components", "app"].flatMap((dir) => sources(path.join(ROOT, dir)))) {
    const rel = path.relative(ROOT, abs);
    if (rel === "components/ui/primitives.tsx") continue;
    const file = ts.createSourceFile(rel, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    (function visit(node) {
      const open = ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) ? node : null;
      if (open && /^(Panel|AlignedCard|Card)$/.test(open.tagName.getText(file))) {
        const attr = open.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(file) === "className");
        const literals = [];
        (function strings(n) { if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) literals.push(n.text); if (ts.isTemplateExpression(n)) { literals.push(n.head.text); n.templateSpans.forEach((span) => literals.push(span.literal.text)); } ts.forEachChild(n, strings); })(attr?.initializer ?? ts.factory.createStringLiteral(""));
        const fights = literals.flatMap((text) => text.split(/\s+/)).filter((cls) => SURFACE_CLASS.test(cls.replace(/^[\w-]+:/, "")) && !cls.includes(":"));
        if (fights.length) found.push(`${rel}:${file.getLineAndCharacterOfPosition(open.getStart(file)).line + 1} ${fights.join(" ")}`);
      }
      ts.forEachChild(node, visit);
    })(file);
  }
  assert.deepEqual(found, [], `give the Panel a tone (selected, chosen, good, danger, dashed) or a level instead:\n${found.join("\n")}`);
});

test("each Panel tone is one border colour and at most one background, so a tone can never lose to the default", async () => {
  const runtime = await componentRuntime();
  const { Panel } = await runtime.load("@/components/ui/primitives");
  for (const level of [1, 2]) {
    for (const tone of ["default", "selected", "chosen", "good", "danger", "dashed"]) {
      const classes = runtime.render(Panel, { level, tone, children: null }).props.className.split(/\s+/);
      const borders = classes.filter((name) => /^border-(line|accent|good|danger|warm)/.test(name));
      const backgrounds = classes.filter((name) => /^bg-/.test(name));
      assert.equal(borders.length, 1, `level ${level} ${tone}: one border colour (${borders.join(" ")})`);
      assert.ok(backgrounds.length <= 1, `level ${level} ${tone}: at most one background (${backgrounds.join(" ")})`);
    }
    const danger = runtime.render(Panel, { level, tone: "danger", children: null }).props.className;
    assert.match(danger, /border-danger/);
    assert.doesNotMatch(danger, /border-line\b/);
  }
  runtime.dispose?.();
});
