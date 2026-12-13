/**
 * THE STUDIO'S OWN CSS NEVER SETS `position` (2026-11-16). The animation and texture classes in app/globals.css
 * (`zb-about-*`, `zb-ws-*`, `zb-home-*`, `zb-prod-*`, `zb-hdr-*`, `zb-ftr-*`) are written outside Tailwind's cascade layers, and unlayered CSS
 * beats every layered utility. `.zb-ws-reel { position: relative }` silently overrode the stage path's `md:sticky`, so
 * its `md:top-(--header-h)` pushed the strip down over the top of every stage instead of pinning it. Positioning
 * belongs to the utilities on the element; these classes may animate and paint, never place.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Every unlayered rule block whose selector names a studio class, with its declarations. */
function unlayeredStudioRules(css) {
  const rules = [];
  let depth = 0, layered = 0, selector = "", start = 0;
  const stack = [];
  for (let at = 0; at < css.length; at++) {
    const char = css[at];
    if (char === "{") {
      const head = css.slice(start, at).trim();
      stack.push(head);
      if (/^@layer\b/.test(head)) layered++;
      selector = head; depth++; start = at + 1;
    } else if (char === "}") {
      const head = stack.pop() ?? "";
      if (/^@layer\b/.test(head)) layered--;
      else if (!head.startsWith("@") && layered === 0 && /\.zb-[a-z0-9]+-/.test(head)) rules.push({ selector: head, body: css.slice(start, at) });
      depth--; start = at + 1;
    } else if (char === ";" ) {
      if (depth === 0) start = at + 1;
    }
  }
  return rules;
}

test("no unlayered studio class sets position, so it cannot override sticky or relative utilities", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = unlayeredStudioRules(css);
  assert.ok(rules.length > 10, `the parser found the studio rules (${rules.length})`);
  const placing = rules.filter(rule => !/::(?:before|after)\b/.test(rule.selector) && /(^|[;\s{])position\s*:/.test(rule.body));
  assert.deepEqual(placing.map(rule => rule.selector), []);
});

/*
 * EVERY BLOCK THE STUDIO OPENS IT CLOSES (2026-11-17, deploy 112). Four page redesigns each appended a block ending in
 * the same `}` line; merging them kept that shared line once, so three `@media` blocks were left open and the
 * production build refused globals.css ("Unclosed block") after tsc and every test had passed. Nothing else here reads
 * the file as CSS, so this counts the braces outside comments and strings, line by line, and names the first block
 * still open at the end of the file.
 */
test("app/globals.css closes every block it opens", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const open = [];
  let at = 0, line = 1, quote = null;
  while (at < css.length) {
    const char = css[at];
    if (char === "\n") line++;
    if (quote) { if (char === "\\") at++; else if (char === quote) quote = null; at++; continue; }
    if (char === "/" && css[at + 1] === "*") {
      const end = css.indexOf("*/", at + 2);
      for (const skipped of css.slice(at, end < 0 ? css.length : end)) if (skipped === "\n") line++;
      at = end < 0 ? css.length : end + 2; continue;
    }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "{") open.push(line);
    else if (char === "}") assert.ok(open.pop() !== undefined, `globals.css line ${line} closes a block that was never opened`);
    at++;
  }
  assert.deepEqual(open, [], `globals.css leaves ${open.length} block(s) open, the first from line ${open[0]}`);
});
