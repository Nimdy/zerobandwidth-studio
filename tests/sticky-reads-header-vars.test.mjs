import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * A STICKY ELEMENT SITS UNDER THE HEADER'S MEASURED HEIGHT (2026-09-27). The
 * app header is 59px wide-screen and wraps to 100px from 1280 to ~1579px, so a
 * literal offset is right at one width only: the Lab's player and the Runs
 * detail pinned at top-20 (80px) hid 20px under the 100px header at 1440.
 * `components/header-height.tsx` writes the measured height to --header-h;
 * every sticky reads --header-h / --sticky-top (or sticks at 0 inside its own
 * scroll box), never top-4 or top-20.
 */
function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sources(full) : full.endsWith(".tsx") ? [full] : [];
  });
}

/*
 * A literal top under ANY variant prefix: `xl:`, and a hyphenated or bracketed one (`stage-fit:`, `group-hover:`,
 * `has-[[data-x]]:`, `min-[1200px]:`), which the first version's `[a-z0-9]+:` could not see (2026-09-27: the Visualize
 * stage's `stage-fit:sticky stage-fit:top-20` passed it). Its own cases are held below.
 */
const LITERAL_TOP = /(?:^|[\s"`])(?:[\w-]*(?:\[[^\s"`]*?\])?:)*!?-?top-(?!0\b|\(--|\[calc\(var\(--)[^\s"`]+/g;

test("the literal-top pattern sees through every variant prefix, and passes the measured variables", () => {
  const literal = (classes) => (classes.match(LITERAL_TOP) ?? []).map((match) => match.trim());
  for (const [classes, top] of [
    ["xl:sticky xl:top-20", "xl:top-20"],
    ["stage-fit:sticky stage-fit:top-20", "stage-fit:top-20"],
    ["sticky group-hover:top-4", "group-hover:top-4"],
    ["sticky has-[[data-x]]:top-4", "has-[[data-x]]:top-4"],
    ["sticky min-[1200px]:top-4", "min-[1200px]:top-4"],
    ["sticky data-[state=open]:top-4", "data-[state=open]:top-4"],
    ["sticky top-20", "top-20"],
    ["sticky !top-4", "!top-4"],
  ]) assert.deepEqual(literal(classes), [top], classes);
  for (const classes of [
    "stage-fit:sticky stage-fit:top-(--sticky-top)",
    "xl:sticky xl:top-[calc(var(--header-h)_+_0.75rem)]",
    "sticky top-0",
    "stage-fit:sticky stage-fit:h-[calc(100dvh_-_var(--sticky-top)_-_max(var(--page-end),_var(--transport-h)_+_0.75rem))]",
  ]) assert.deepEqual(literal(classes), [], classes);
});

test("every sticky element's top reads the measured header variables, never a literal offset", () => {
  const offenders = [];
  for (const file of [...sources("components"), ...sources("app")]) {
    readFileSync(file, "utf8").split("\n").forEach((line, index) => {
      for (const classes of line.match(/"[^"]*\bsticky\b[^"]*"|`[^`]*\bsticky\b[^`]*`/g) ?? []) {
        for (const top of classes.match(LITERAL_TOP) ?? []) {
          offenders.push(`${file}:${index + 1} ${top.trim()}`);
        }
      }
    });
  }
  assert.deepEqual(offenders, [], "a sticky element with a literal top hides under the wrapped header");
});

/**
 * A STICKY ELEMENT IS OPAQUE OR GLASS (2026-09-27). The page scrolls under an
 * element that stays, so a translucent ground shows the page through it: the
 * stage tabs were put on the Panel level-1 recipe (bg-panel/70, no blur) and
 * the section plan's rows printed through "Brief · Look · References · Board"
 * at every scroll of a long stage, from xl up. A sticky element's ground is
 * opaque (PINNED_1 / PINNED_2) or glass (a translucent ground WITH
 * backdrop-blur, the app header's). Read from each className as written: its
 * strings, the primitives' named recipes and the file's own string constants,
 * so `cn(PANEL_1, "xl:sticky …")` is read as the translucent box it is; a
 * Panel or AlignedCard brings its own translucent ground. A HELD COLUMN
 * (STICKY_MEDIA, STICKY_MEDIA_FROM) is not refused: it is a grid track of its
 * own beside the data it goes with, so the page never scrolls under it, and
 * its ground is whatever its box is (the Styles preview is a level-2 box).
 */
test("every sticky element's ground is opaque or glass, never a translucent panel the page shows through", async () => {
  const { componentRuntime } = await import("./component-runtime.mjs");
  const ts = (await import("typescript")).default;
  const runtime = await componentRuntime();
  const primitives = await runtime.load("@/components/ui/primitives");
  runtime.dispose();
  /* Each named recipe of the primitives, as the strings it can be. */
  const named = new Map();
  for (const [name, value] of Object.entries(primitives)) {
    if (typeof value === "string") named.set(name, [value]);
    else if (value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((entry) => typeof entry === "string")) named.set(name, Object.values(value));
  }
  const utility = (word) => word.slice(word.lastIndexOf(":") + 1).replace(/^!/, "");
  const translucent = (word) => /^bg-(?:transparent|[\w-]+\/(?:\d+|\[[^\]]+\]))$/.test(utility(word));
  const offenders = [];
  for (const file of [...sources("components"), ...sources("app")]) {
    const source = readFileSync(file, "utf8");
    if (!/\bsticky\b|STICKY_/.test(source)) continue;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const local = new Map(named);
    (function constants(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) local.set(node.name.text, [node.initializer.text]);
      ts.forEachChild(node, constants);
    })(sf);
    (function visit(node) {
      const open = ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) ? node : null;
      const attribute = open?.attributes.properties.find((property) => ts.isJsxAttribute(property) && property.name.getText(sf) === "className");
      if (attribute?.initializer && !/\bSTICKY_MEDIA(?:_FROM)?\b/.test(attribute.initializer.getText(sf))) {
        const words = [];
        (function collect(n) {
          if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) words.push(...n.text.split(/\s+/));
          else if (ts.isTemplateExpression(n)) { words.push(...n.head.text.split(/\s+/)); n.templateSpans.forEach((span) => words.push(...span.literal.text.split(/\s+/))); }
          else if (ts.isIdentifier(n) && local.has(n.text)) local.get(n.text).forEach((text) => words.push(...text.split(/\s+/)));
          else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && local.has(n.expression.text)) { local.get(n.expression.text).forEach((text) => words.push(...text.split(/\s+/))); return; }
          ts.forEachChild(n, collect);
        })(attribute.initializer);
        if (/^(Panel|AlignedCard)$/.test(open.tagName.getText(sf))) words.push("bg-panel/70");
        if (words.some((word) => utility(word) === "sticky") && words.some(translucent) && !words.some((word) => /^backdrop-blur/.test(utility(word)))) {
          offenders.push(`${file}:${sf.getLineAndCharacterOfPosition(open.getStart(sf)).line + 1} ${words.filter(translucent).join(" ")}`);
        }
      }
      ts.forEachChild(node, visit);
    })(sf);
  }
  assert.deepEqual(offenders, [], "a sticky element on a translucent ground shows the page scrolling under it: give it PINNED_1/PINNED_2, or glass (backdrop-blur)");
});
