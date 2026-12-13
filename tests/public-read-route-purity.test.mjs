import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";

const API_ROOT = path.join(process.cwd(), "app", "api");

/*
 * A RULE, NOT A LIST. Changed 2026-08-23.
 *
 * This was fifteen hand-written names. The tree holds **82** exported functions
 * whose names begin settle/adopt/reconcile/finalize/persist/record, so 67 of them
 * could be called from a public GET and this guard said nothing. Proven by
 * mutation: a GET calling `adoptCharacterReferenceRender` -- a real adoption that
 * writes `character.views` and can rebind the identity source -- passed 3/0.
 *
 * A blocklist of names is a snapshot of the day it was written, and this one had
 * fallen 67 behind. The verb IS the authority: a function called
 * adoptSomething, settleSomething or reconcileSomething is by construction a
 * command, and calling one from GET makes observation a mutation.
 *
 * `emitTrace`, `logActivity` and the trace bridge stay named explicitly -- they
 * append durable evidence without matching the verb pattern.
 */
const FORBIDDEN_VERB = /^(settle|adopt|reconcile|finalize|persist|record)[A-Z]/;

const FORBIDDEN_GET_CALLS = new Set([
  "emitTrace",
  "ensureTraceComfyBridge",
  "logActivity",
]);

/*
 * ORPHAN RECONCILERS — the one category a GET is allowed to write in, and it is
 * allowed precisely BECAUSE the alternative is a dishonest read.
 *
 * A durable Run can die with the process. The JSON projection then still says
 * "planning" or "running" while no cockpit_jobs row backs it, so a GET that
 * merely READ would report progress that is not happening and offer a cancel
 * button for a job that is gone. These two settle that stale state to a terminal
 * one and write nothing else.
 *
 * Both were found by tightening this guard from a name list to a verb rule on
 * 2026-08-23 — they had never been visible before, because neither name was on
 * the old list of fifteen.
 *
 * THIS IS A TENSION, NOT A SETTLED ANSWER. The header above says calling a
 * command from GET "makes observation a command", and by that standard these are
 * violations. They are recorded rather than silently exempted so the next person
 * can weigh them; the alternative designs are a durable reconciler outside the
 * request path, or a GET that reports the stale state honestly and lets the
 * client ask for reconciliation.
 *
 * Anything added here needs its reasoning written here too. An escape hatch with
 * unexplained entries is the blocklist this rule replaced, wearing a new name.
 */
const ORPHAN_RECONCILERS = new Set([
  // Clears a Scene Builder shot-planning session left "planning" by a restart,
  // after a 30s grace and only when no durable job row exists.
  "reconcileSceneBuilderShotPlanning",
  // Same, for a Scene Builder analysis batch left "running".
  "reconcileOrphanedAnalysis",
]);

const READ_ONLY_EXCEPTIONS = new Set([
  ...ORPHAN_RECONCILERS,
  // Pure reads over already-written evidence.
  "recordedAt",
  "recordFor",
]);

function forbidsFromGet(name) {
  if (READ_ONLY_EXCEPTIONS.has(name)) return false;
  return FORBIDDEN_GET_CALLS.has(name) || FORBIDDEN_VERB.test(name);
}

async function routeFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await routeFiles(absolute)));
    else if (entry.isFile() && entry.name === "route.ts") files.push(absolute);
  }
  return files.sort();
}

function namedFunction(parsed, name) {
  for (const statement of parsed.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement;
    }
  }
  return null;
}

function calledNames(node) {
  const calls = new Set();
  const visit = (current) => {
    if (ts.isCallExpression(current)) {
      if (ts.isIdentifier(current.expression)) calls.add(current.expression.text);
      if (ts.isPropertyAccessExpression(current.expression)) {
        calls.add(current.expression.name.text);
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return calls;
}

test("public GET Route Handlers cannot reconcile, settle, adopt, or append telemetry", async () => {
  const violations = [];
  for (const filename of await routeFiles(API_ROOT)) {
    const source = await readFile(filename, "utf8");
    const parsed = ts.createSourceFile(
      filename,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const get = namedFunction(parsed, "GET");
    if (!get?.body) continue;
    for (const name of calledNames(get.body)) {
      if (forbidsFromGet(name)) {
        violations.push(
          `${path.relative(process.cwd(), filename).split(path.sep).join("/")}#GET calls ${name}`,
        );
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    violations.length
      ? `A public GET calls a command.\n  ${violations.join("\n  ")}\n\n`
        + "Move the write out of the request path, or -- if it is an ORPHAN RECONCILER "
        + "that exists to stop a GET reporting progress that is not happening -- add it "
        + "to ORPHAN_RECONCILERS with its reasoning."
      : "",
  );
});

test("read projections cannot lazily start durable workers or trace bridges", async () => {
  const checks = [
    {
      file: "lib/projects/render-job-server.ts",
      functionName: "statusForRenderJob",
      forbidden: "ensureGpuJobWorker",
    },
    {
      file: "lib/trace/snapshot.ts",
      functionName: "buildTraceSnapshot",
      forbidden: "ensureTraceComfyBridge",
    },
  ];

  for (const check of checks) {
    const source = await readFile(check.file, "utf8");
    const parsed = ts.createSourceFile(
      check.file,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const fn = namedFunction(parsed, check.functionName);
    assert.ok(fn?.body, `missing ${check.functionName} in ${check.file}`);
    assert.equal(
      calledNames(fn.body).has(check.forbidden),
      false,
      `${check.file}#${check.functionName} must not call ${check.forbidden}`,
    );
  }
});

test("project read interfaces do not run the legacy item migration", async () => {
  const filename = "lib/projects/store.ts";
  const source = await readFile(filename, "utf8");
  const parsed = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  for (const functionName of ["listProjects", "getProject"]) {
    const fn = namedFunction(parsed, functionName);
    assert.ok(fn?.body, `missing ${functionName} in ${filename}`);
    assert.equal(
      calledNames(fn.body).has("migrateItemsIfNeeded"),
      false,
      `${filename}#${functionName} must be a migration-free read`,
    );
  }
});
