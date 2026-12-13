/**
 * NO PRODUCER-VISIBLE STRING SENDS A PERSON TO THE PIDFILE SCRIPT (2026-11-23).
 *
 * `ComfyUI/comfyui-server.sh` is the RTX 5090's launcher: a pidfile and a
 * `pkill -f <dir>/main.py`. On the DGX Spark ComfyUI is the zb-comfy user unit
 * running `python main.py`, so the script's Stop kills nothing and says
 * "stopped", its Start of a ComfyUI that is down fails with a WSL setup
 * instruction, and anything it does runs beside the orchestrator, which the
 * owner forbade (2026-11-20). The System page's switches and the OOM sentence
 * no longer name it there; this keeps a new string from naming it again.
 *
 * Every string a module can show (string and template literals and JSX text)
 * in lib/, app/ and components/ is read with the TypeScript parser, so a
 * comment explaining the history never counts and a string always does. Two
 * strings may still name the script, each for a stated reason:
 *   - lib/system/services.ts: the `comfyui` entry's own script, which
 *     `controlService` runs on every profile but the Spark;
 *   - lib/comfy/client.ts: the OOM sentence of the frozen 5090 and generic
 *     lane, byte for byte (tests/comfy-oom-recovery.test.mjs holds that the
 *     Spark's sentence never contains it).
 * Break-tested 2026-11-23 on the Spark: "Or run ./ComfyUI/comfyui-server.sh
 * --stop." put into the Spark's Stop dialog (lib/system/system-health.ts)
 * fails the first test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOTS = ["lib", "app", "components"];
const NEEDLE = "comfyui-server.sh";
const ALLOWED = new Map([
  ["lib/system/services.ts", "the comfyui service entry's script, run by controlService everywhere but the Spark"],
  ["lib/comfy/client.ts", "the frozen 5090 and generic OOM sentence"],
]);

function walk(directory, found = []) {
  for (const name of readdirSync(directory)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) walk(full, found);
    else if (/\.(ts|tsx)$/.test(name)) found.push(full);
  }
  return found;
}

/** The lines of every string in `source` a module could show that names the script. */
function stringLinesNaming(file, source) {
  if (!source.includes(NEEDLE)) return [];
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = [];
  const visit = (node) => {
    const shown = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node);
    if (shown && node.text.includes(NEEDLE)) lines.push(syntax.getLineAndCharacterOfPosition(node.getStart(syntax)).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  return lines;
}

test("no string in lib, app or components names comfyui-server.sh, but the 5090's own two", () => {
  const hits = ROOTS.flatMap((root) => walk(root)).flatMap((file) => stringLinesNaming(file, readFileSync(file, "utf8")).map((line) => ({ file, line })));
  const unexpected = hits.filter((hit) => !ALLOWED.has(hit.file)).map((hit) => `${hit.file}:${hit.line}`);
  assert.deepEqual(unexpected, [], "a producer-visible string sends a person to the pidfile script");
  /* The allowance is not a blanket: each allowed file still names it, so a stale entry is noticed. */
  for (const file of ALLOWED.keys()) {
    assert.ok(hits.some((hit) => hit.file === file), `${file} no longer names the script: drop it from the allowance`);
  }
});

test("the guard reads strings, not comments: the history beside a fix never counts, a string always does", () => {
  const source = "// it ran ComfyUI/comfyui-server.sh once\n/* and ./ComfyUI/comfyui-server.sh --stop */\n"
    + "export const said = \"run ./ComfyUI/comfyui-server.sh --start\";\nexport const shown = `then ${said} or ./ComfyUI/comfyui-server.sh --stop`;\n";
  assert.deepEqual(stringLinesNaming("fixture.ts", source), [3, 4], "the two strings, never the two comments");
  assert.deepEqual(stringLinesNaming("fixture.tsx", "export const A = () => <p>run ./ComfyUI/comfyui-server.sh</p>;\n"), [1], "and JSX text");
});
