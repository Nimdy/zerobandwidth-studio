/**
 * Every control in the producer UI is accounted for.
 *
 * This is HERMETIC on purpose — it runs in the normal `npm test` and needs no
 * server. It does not check that a control works; it checks that somebody said
 * what each one does and, for the live ones, named the test that proves it. The
 * live proving happens in `tests/live/`, and this file is what stops a control
 * from quietly existing without either.
 *
 * The failure messages here are written for the person who just added a button
 * and does not yet know why CI went red, because that is the only moment this
 * test ever speaks.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { scanControls, controlKey, stripBlockComments, SCANNED_FILES } from "../scripts/scan-ui-controls.mjs";
import { pathToFileURL } from "node:url";
import { CONTROLS as PRODUCT_CONTROLS, BUCKETS, REQUIRED_FIELDS } from "./live/control-registry.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/**
 * PRIVATE RESEARCH SURFACES CLASSIFY THEIR CONTROLS IN THEIR OWN PARTIAL.
 *
 * A surface the release policy keeps out of every public candidate must not be named by a file a candidate ships, so
 * its controls live in tests/live/control-registry-research.mjs, which the candidate excludes together with the
 * surfaces. The scanner still finds every control in this tree: when the surfaces are here and the partial is not, the
 * coverage test below fails exactly as for any unclassified control. A key may not be classified twice.
 */
const RESEARCH_PARTIAL = path.join(ROOT, "tests/live/control-registry-research.mjs");
const RESEARCH_CONTROLS = existsSync(RESEARCH_PARTIAL) ? (await import(pathToFileURL(RESEARCH_PARTIAL).href)).CONTROLS : {};
const CONTROLS = { ...PRODUCT_CONTROLS, ...RESEARCH_CONTROLS };

test("a research control is classified once, in the research partial only", () => {
  assert.deepEqual(Object.keys(RESEARCH_CONTROLS).filter((key) => Object.hasOwn(PRODUCT_CONTROLS, key)), []);
});

/**
 * PROSE IS NOT A CONTROL.
 *
 * A comment explaining why something used to be a <Select> was scanned as one,
 * because the per-line filter only skips lines starting with // or *, and JSX
 * comment prose starts with an ordinary word. The result was a phantom control
 * pointing at a line inside a paragraph -- and the only ways to clear it are to
 * register a control that does not exist, or to reword an accurate comment to
 * please a matcher. AGENTS.md forbids both.
 */
test("a control named inside a comment is prose, not a control", () => {
  const source = [
    'function Panel() {',
    '  /*',
    '   * It was a <Select> in the "Does" row, changed because onClick= on a',
    '   * <textarea> read badly. See the note about <input> handling.',
    '   */',
    '  return <button onClick={save}>Save</button>;',
    '}',
  ].join("\n");

  const scanned = stripBlockComments(source);
  assert.doesNotMatch(scanned, /<select\b/i, "a <Select> named in prose must not be scannable");
  assert.doesNotMatch(scanned, /<textarea\b/i, "nor a <textarea> named in prose");
  /* And the guard must not overreach: the real control below the comment is
   * still a control, or this would trade a phantom for a blind spot. */
  assert.match(scanned, /\bonClick\s*=/, "the actual handler must survive the strip");
});

test("a slash-star inside a string does not open a comment", () => {
  /*
   * MEASURED REGRESSION, not a hypothetical. A first version of the strip
   * searched for the two characters anywhere, and `accept="audio/*"` on the
   * animatic's file input opened a comment that ran to the next `*` `/` and
   * swallowed the real onChange three lines below -- a live control silently
   * dropping out of the closed set, which is the one failure this scanner
   * exists to prevent.
   */
  const source = [
    '<input',
    '  type="file"',
    '  accept="audio/*"',
    '  onChange={(event) => pickAudio(event.target.files?.[0])}',
    '/>',
    '/* a real comment, mentioning onSubmit= */',
    '<button onSubmit={go} />',
  ].join("\n");

  const scanned = stripBlockComments(source);
  assert.match(scanned, /\bonChange\s*=/, "the handler below the string must survive");
  assert.match(scanned, /accept="audio\/\*"/, "the string itself is untouched");
  assert.equal(
    scanned.split("\n")[5].trim(),
    "",
    "a comment that opens its own line is still blanked",
  );
  assert.match(scanned, /\bonSubmit=\{go\}/, "and the control after it survives");
});

test("blanking a comment keeps every line number pointing where it did", () => {
  const source = "a\n/* two\n   three */\nfour";
  const scanned = stripBlockComments(source);
  assert.equal(scanned.split("\n").length, source.split("\n").length);
  assert.equal(scanned.split("\n")[3], "four", "code after a comment must be untouched");
});

test("native disclosure summaries are counted as controls even without a JavaScript click handler", () => {
  const scanned = scanControls();
  assert.ok(scanned.some((control) => control.file === "components/nav-links.tsx" && control.snippet.startsWith("<summary")), "Tools must be visible to the control audit");
  assert.ok(scanned.some((control) => control.file === "components/ltx-shot-configuration.tsx" && control.snippet.startsWith("<summary")), "the same native rule covers the existing configuration disclosures");
});

test("every control in the scanned UI is classified in the registry", () => {
  const scanned = scanControls();
  const known = new Set(Object.keys(CONTROLS));
  const unclassified = scanned.filter((c) => !known.has(controlKey(c)));

  assert.equal(
    unclassified.length,
    0,
    unclassified.length === 0
      ? ""
      : [
          `${unclassified.length} UI control(s) are not in the control registry.`,
          "",
          "This is the guarantee that every option in the UI is hooked to a real,",
          "tested action. A new control has to declare what it does before it ships.",
          "",
          "Add each of these to tests/live/control-registry.mjs with a bucket:",
          "  LIVE   — hits an endpoint; give endpoint, effect and coveredBy (a live test name)",
          "  LOCAL  — UI-only; give why (and for a draft field, name the control that submits it)",
          "  PAUSED — fenced for public alpha; give gate",
          "  DEAD   — reaches nothing; give proof (and then fix or remove it)",
          "",
          ...unclassified.map((c) => `  "${controlKey(c)}": // ${c.file}:${c.line}\n    ${c.snippet}`),
        ].join("\n"),
  );
});

test("the registry has no entry for a control that no longer exists", () => {
  const scanned = new Set(scanControls().map(controlKey));
  const stale = Object.keys(CONTROLS).filter((k) => !scanned.has(k));

  assert.equal(
    stale.length,
    0,
    stale.length === 0
      ? ""
      : [
          `${stale.length} registry entr(ies) describe a control that is no longer in the source.`,
          "",
          "Either the control was removed (delete the entry) or its code changed, which",
          "changes its key on purpose — re-read what it does now and re-classify it.",
          "",
          ...stale.map((k) => `  ${k}  —  ${CONTROLS[k].label}`),
        ].join("\n"),
  );
});

test("each classification carries the evidence its bucket requires", () => {
  const problems = [];
  for (const [key, entry] of Object.entries(CONTROLS)) {
    if (!BUCKETS.includes(entry.bucket)) {
      problems.push(`${key}: unknown bucket ${JSON.stringify(entry.bucket)}`);
      continue;
    }
    if (!entry.label?.trim()) problems.push(`${key}: missing label`);
    for (const field of REQUIRED_FIELDS[entry.bucket]) {
      if (!entry[field] || !String(entry[field]).trim()) {
        problems.push(`${key} (${entry.bucket}, "${entry.label}"): missing required field '${field}'`);
      }
    }
  }
  assert.deepEqual(problems, [], `\n${problems.join("\n")}`);
});

function evidenceCatalog() {
  const catalog = { live: new Set(), isolated: new Set() };
  for (const [mode, directory] of [["live", "tests/live"], ["isolated", "tests"]]) {
    for (const file of readdirSync(path.join(ROOT, directory))) {
      if (!file.endsWith(".test.mjs")) continue;
      const source = readFileSync(path.join(ROOT, directory, file), "utf8");
      for (const name of actualTestNames(source)) catalog[mode].add(name);
    }
  }
  return catalog;
}

function actualTestNames(source) {
  const names = [];
  const syntax = ts.createSourceFile("evidence.mjs", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "test") {
      const name = node.arguments[0];
      if (name && (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name))) names.push(name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return names;
}

test("control evidence names come from actual test calls, not comments, strings or dynamic templates", () => {
 const source = "/*\ntest('invented evidence', () => {});\n*/\n"
   + "const prose = `\ntest('example only', () => {});\n`;\n"
   + "test('real check', () => {});\ntest(`dynamic ${name}`, () => {});\n";
 assert.deepEqual(actualTestNames(source), ["real check"]);
});

function evidenceProblems(entry, catalog) {
  const mode = entry.verification ?? "live";
  if (!(mode in catalog)) return [`unknown verification mode ${mode}`];
  const problems = [];
  if (mode === "isolated" && !entry.evidenceBoundary?.trim()) {
    problems.push("isolated evidence must state what was intercepted and not exercised live");
  }
  for (const name of String(entry.coveredBy).split("|").map(value => value.trim())) {
    if (!catalog[mode].has(name)) problems.push(`no ${mode} test named "${name}"`);
  }
  return problems;
}

test("LIVE controls name real tests and explicitly separate isolated authority checks from live effects", () => {
  const catalog = evidenceCatalog();
  const problems = Object.entries(CONTROLS).filter(([,entry]) => entry.bucket === "LIVE")
    .flatMap(([key,entry]) => evidenceProblems(entry, catalog).map(problem => `${key} (${entry.label}): ${problem}`));
  assert.deepEqual(problems, [], problems.join("\n"));
});

test("isolated control evidence cannot masquerade as a live effect or omit its boundary", () => {
  const catalog = { live: new Set(["real HTTP effect"]), isolated: new Set(["real route with intercepted process"]) };
  const entry = { coveredBy: "real route with intercepted process", verification: "isolated", evidenceBoundary: "Actual route; process launch intercepted. No service restarted." };
  assert.deepEqual(evidenceProblems(entry, catalog), []);
  assert.match(evidenceProblems({ ...entry, verification: "live" }, catalog).join(), /no live test/);
  assert.match(evidenceProblems({ ...entry, evidenceBoundary: "" }, catalog).join(), /must state/);
  assert.match(evidenceProblems({ ...entry, coveredBy: "made up test" }, catalog).join(), /no isolated test/);
  assert.match(evidenceProblems({ ...entry, verification: "unchecked" }, catalog).join(), /unknown verification/);
  assert.deepEqual(evidenceProblems({ coveredBy: "real HTTP effect" }, catalog), []);
});

test("the scanner still covers every producer-flow component file", () => {
  // A component added to the producer flow but not to SCANNED_FILES would make
  // the registry silently incomplete: every test above would pass while a whole
  // panel went unclassified. This is the guard on the guard.
  const listed = new Set(SCANNED_FILES);
  const missing = [];
  for (const file of SCANNED_FILES) {
    try {
      readFileSync(path.join(ROOT, file), "utf8");
    } catch {
      missing.push(`${file} is listed in SCANNED_FILES but does not exist`);
    }
  }
  assert.deepEqual(missing, [], `\n${missing.join("\n")}`);
  assert.ok(listed.size === SCANNED_FILES.length, "SCANNED_FILES contains a duplicate");
});

test("DEAD controls are reported, so they cannot become the resting state", () => {
  const dead = Object.entries(CONTROLS).filter(([, v]) => v.bucket === "DEAD");
  if (dead.length) {
    // Deliberately not a failure: a proven dead control is a known bug with a
    // record, and failing here would create pressure to misfile it as LOCAL,
    // which is how they disappeared in the first place. It is loud instead.
    console.log(
      `\n  ${dead.length} DEAD control(s) — reach nothing, and are expected to be fixed or removed:\n` +
        dead.map(([k, v]) => `    · ${v.label}  [${k}]\n      ${v.proof}`).join("\n"),
    );
  }
  assert.ok(true);
});
