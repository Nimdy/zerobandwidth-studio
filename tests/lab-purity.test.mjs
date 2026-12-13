/**
 * PURE MEANS PURE: THE LAB IMPORTS NOTHING THAT COMPOSES.
 *
 * Owner, 2026-09-26: "no char/location/items injects, just pure whatever".
 * AGENTS.md records what happens otherwise: on 2026-09-21 a server lane called
 * the ARTIST'S Draft composer for every shot and bound its "Use Image 1 for
 * subject 1's identity" lines into renders no artist had read, measured to
 * double the bad shots (MEASURED_REFERENCE §8k). A behavioural test cannot see
 * WHICH function a server called, so this one reads the imports, in the style
 * of tests/unattended-still-instruction-names-no-images.test.mjs.
 *
 * Scope: every module under lib/lab/ and every route under app/api/lab/. No
 * Director, still-direction composer, character, location, item, style or
 * style-contract code, negative preset, prompt composer or render-batch QA
 * gate may be imported there, statically or dynamically.
 *
 * Break-tested 2026-09-26: adding
 * `import { composeStillDirectionDraftInstruction } from "@/lib/projects/artist-still-direction";`
 * to lib/lab/lab-modes.ts fails the first test, naming the file and module.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const SCOPES = ["lib/lab", "app/api/lab"];

/** Module specifiers a Lab path must never import, with the reason each is out. */
const FORBIDDEN = [
  { pattern: /(^|\/)director([-/.]|$)|\/director-|\/planning\//, why: "the Director and its planning passes" },
  { pattern: /still-direction/, why: "the still-direction composers" },
  { pattern: /\/character[-a-z]*$|\/character-|\/characters\//, why: "character identity and its prose" },
  { pattern: /\/location[-a-z]*$|\/location-|\/locations\//, why: "location plates and their prose" },
  { pattern: /\/item[-a-z]*$|\/item-|\/items\//, why: "library items" },
  { pattern: /style-contract|style-store|style-input|style-preview|\/styles?\//, why: "house style and style contracts" },
  { pattern: /\/presets$|negative-preset/, why: "negative presets" },
  { pattern: /\/lib\/projects\/prompt$|prompt-advisories|prompt-authoring/, why: "prompt composers and advisories" },
  { pattern: /render-batch|\/lib\/qa\//, why: "the render batch and its QA gates, which re-roll seeds" },
  /* The Word check (issue #241) reads the planning checks and the advisories above, so importing it would bring them in by the back door. */
  { pattern: /word-risks|\/word-check(\/|$)/, why: "the Word check, which runs the planning checks and the advisories" },
  /* The Word test's reading calls the picture reader: never from a Lab module or route. */
  { pattern: /word-test-reading|\/word-test(\/|$)/, why: "the Word test's reading, which calls the picture reader and the QA interpreter" },
];

function files(directory) {
  const absolute = path.join(ROOT, directory);
  const found = [];
  for (const entry of readdirSync(absolute)) {
    const full = path.join(absolute, entry);
    if (statSync(full).isDirectory()) found.push(...files(path.join(directory, entry)));
    else if (/\.tsx?$/.test(entry)) found.push(path.join(directory, entry));
  }
  return found;
}

/** Every module a source imports: import/export-from, dynamic import(), require(). */
export function importedModules(source, filename = "source.ts") {
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const modules = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      modules.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      modules.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return modules;
}

function violations(filename, source) {
  return importedModules(source, filename).flatMap((specifier) =>
    FORBIDDEN.filter((rule) => rule.pattern.test(specifier)).map((rule) => `${filename} imports ${specifier} (${rule.why})`));
}

test("no Lab module or route imports a composer, an entity, a house style or a QA gate", () => {
  const scanned = SCOPES.flatMap(files);
  assert.ok(scanned.length >= 10, `the scope is real: ${scanned.length} files`);
  const found = scanned.flatMap((file) => violations(file, readFileSync(path.join(ROOT, file), "utf8")));
  assert.deepEqual(found, [], `\n${found.join("\n")}`);
});

// This shared process owner may hide CUDA, bound IO and stop a child, but it
// must never acquire a domain decision through a neutral-looking import path.
function literalCpuPinOnly(source) {
  const ast=ts.createSourceFile("pin.ts",source,ts.ScriptTarget.Latest,true);
  if(ast.statements.length!==1)return false;
  const statement=ast.statements[0];if(!ts.isVariableStatement(statement)||statement.declarationList.declarations.length!==1||!(statement.declarationList.flags&ts.NodeFlags.Const))return false;
  const declaration=statement.declarationList.declarations[0],value=declaration.initializer;
  const literal=value&&ts.isAsExpression(value)?value.expression:value;
  return ts.isIdentifier(declaration.name)&&declaration.name.text==="PRISM_CPU_LAUNCHER_SHA256"&&literal&&ts.isStringLiteral(literal)&&/^[a-f0-9]{64}$/.test(literal.text);
}
function processOwnerViolations(source,pinSource="") {
  return importedModules(source).filter((specifier) => specifier !== "server-only" && !specifier.startsWith("node:")
    && !(specifier==="./cpu-ownership-contract"&&literalCpuPinOnly(pinSource)));
}

test("the neutral CPU process owner has no direct or indirect application imports", () => {
  const file = "lib/server/cockpit-python.ts";
  assert.deepEqual(processOwnerViolations(readFileSync(path.join(ROOT, file), "utf8"),readFileSync(path.join(ROOT,"lib/server/cpu-ownership-contract.ts"),"utf8")), []);
  const pin=readFileSync(path.join(ROOT,"lib/server/cpu-ownership-contract.ts"),"utf8");
  assert.equal(literalCpuPinOnly(pin),true);
  for(const mutation of [pin+'\nimport "@/lib/qa/telemetry";',pin+'\nrunGate();',pin.replace(/"[a-f0-9]{64}"/,'readPolicy()')])assert.equal(processOwnerViolations('import { PRISM_CPU_LAUNCHER_SHA256 } from "./cpu-ownership-contract";',mutation).length,1,"only an inert literal pin crosses this owner");
  for (const injected of [
    'import { inspectClip } from "@/lib/qa/telemetry";',
    'export { execCockpitPython } from "../qa/cockpit-python";',
    'const gate = await import("@/lib/qa/render-gate");',
    'const wrapper = require("./apparently-neutral-wrapper");',
  ]) assert.equal(processOwnerViolations(injected).length, 1, `not caught: ${injected}`);
});

test("the guard is pointed at something: it names the real composers and entity stores", () => {
  const offenders = [
    'import { composeStillDirectionDraftInstruction } from "@/lib/projects/artist-still-direction";',
    'import { getCharacter } from "@/lib/projects/character-store";',
    'import { getLocation } from "@/lib/projects/location-store";',
    'import { getItem } from "@/lib/projects/item-store";',
    'import { runDirectorReview } from "@/lib/projects/director";',
    'import { planningTransaction } from "@/lib/projects/planning/artifact-store";',
    'import { styleContractText } from "@/lib/projects/storyboard-style-contract";',
    'import { NEGATIVE_PRESETS } from "@/lib/projects/presets";',
    'import { startRenderBatch } from "@/lib/projects/render-batch-server";',
    'import { inspectClip } from "@/lib/qa/telemetry";',
    'import { execCockpitPython } from "@/lib/qa/cockpit-python";',
    'const m = await import("@/lib/director/service");',
    /* The Style Playground's composer is reused by components/rnd only, as visible words in the box. */
    'import { composeStylePrompt } from "@/lib/projects/style-input";',
    'import { composeStylePrompt } from "../projects/style-input";',
    'import { listStyles } from "@/lib/projects/style-store";',
    'import { STYLE_PREVIEW_WIDTH } from "@/lib/projects/style-preview-workflow-package-contract";',
    'import { StyleLabPanel } from "@/app/styles/page";',
    /* The Word check runs the planning checks; a Lab module importing it would import them. */
    'import { labWordRisks } from "@/lib/projects/word-risks";',
    'import { labWordRisks } from "../projects/word-risks";',
    'const check = await import("@/app/api/word-check/route");',
    'import { startWordTestReading } from "@/lib/projects/word-test-reading-server";',
    'import { POST } from "@/app/api/word-test/[ladderId]/route";',
  ];
  for (const line of offenders) {
    assert.equal(violations("probe.ts", line).length, 1, `not caught: ${line}`);
  }
  /* And it does not cry wolf on the infrastructure a Lab Run legitimately uses. */
  for (const line of [
    'import { createWorkflowPackageJobAdmitting } from "@/lib/projects/gpu-job-store";',
    'import { stageWorkflowPackageRunInput } from "@/lib/projects/workflow-package-run-inputs";',
    'import { readGenerationReceipt } from "@/lib/receipts/read";',
    'import { execCockpitPython } from "@/lib/server/cockpit-python";',
  ]) {
    assert.deepEqual(violations("probe.ts", line), [], line);
  }
  /* The patterns match real files that exist, so a rename cannot silently blind them. */
  const realOffenders = [
    "lib/projects/artist-still-direction.ts",
    /* The server that previews and accepts a still direction (the bulk drafter it replaced here was retired 2026-11-23). */
    "lib/projects/artist-still-direction-server.ts",
    "lib/projects/character-store.ts",
    "lib/projects/location-store.ts",
    "lib/projects/item-store.ts",
    "lib/projects/storyboard-style-contract.ts",
    "lib/projects/presets.ts",
    "lib/projects/render-batch-server.ts",
    "lib/projects/style-input.ts",
    "lib/projects/style-store.ts",
    "lib/projects/style-preview-workflow-package-contract.ts",
    "lib/projects/word-risks.ts",
    "app/api/word-check/route.ts",
    "lib/projects/word-test-reading-server.ts",
    "app/api/word-test/[ladderId]/route.ts",
  ];
  for (const file of realOffenders) {
    assert.ok(statSync(path.join(ROOT, file)).isFile(), `${file} still exists`);
    const specifier = `@/${file.replace(/\.ts$/, "")}`;
    assert.ok(FORBIDDEN.some((rule) => rule.pattern.test(specifier)), `${specifier} is caught`);
  }
});


test("neutral face readers cannot hide a QA gate behind their shared module", () => {
  /* Since 2026-12-06 the reader's producer is retired (InsightFace removed, §8dz): it reads old records' format and
     measures nothing, and it still may not import a gate. */
  const allowed = new Set(["server-only", "@/lib/server/face-measurements", "@/lib/server/cockpit-python"]);
  const forbidden = source => importedModules(source).filter(specifier => !specifier.startsWith("node:") && !allowed.has(specifier));
  for (const file of ["lib/server/face-measurements.ts", "lib/server/face-measurements-server.ts"])
    assert.deepEqual(forbidden(readFileSync(path.join(ROOT, file), "utf8")), [], file);
  for (const injection of ['import { gate } from "@/lib/qa/render-gate";', 'const gate = require("./apparently-neutral-wrapper");'])
    assert.equal(forbidden(injection).length, 1);
});
