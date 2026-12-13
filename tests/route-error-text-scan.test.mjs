import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * NO ANSWER CARRIES A CAUGHT ERROR'S OWN TEXT (completion matrix P0 #12, second half, and P0 #18).
 *
 * `error instanceof Error ? error.message : "…"` in a catch branch hands whatever failed (a file system error naming a
 * host path, a SQLite error, a stack fragment) to the HTTP client. A boundary answers a typed refusal in its own words,
 * because the code wrote those words for a person, and answers anything else with a fixed sentence while the error
 * itself goes to the server log (`lib/server/refusal-text.ts` where one boundary relays many owners).
 *
 * Four scans, each failing on a new raw answer:
 *  - every route under app/api, the forensic routes and the Director's conversation route included (the Director route
 *    was pinned at seven until its owners threw typed errors; its catch branches now answer and save typed words or a
 *    fixed sentence);
 *  - every file under lib/ that builds a Response (the route-servers a route delegates to);
 *  - every typed error constructed from a caught error's text (`new LabToolError(error instanceof Error ? …)`), anywhere
 *    under lib/ or app/: a typed refusal is answered in its words, so a raw message inside one reaches the client too;
 *  - every forensic read server, whose integrity refusals (a ForensicError the forensic routes answer in its words)
 *    state a record parser's own words or a fixed sentence, never the caught failure's text.
 *
 * Still open, pinned at their current count so they can only go down (a new one is a leak; a fixed one lowers its pin):
 *  - the planning route-server's stage status and projection-failure fields, which relay planning-pass hook text, much
 *    of it plain-Error refusals written for the artist. Those passes' refusals need classes before the fields can answer
 *    a fixed sentence without hiding the artist's words.
 *  - the typed wrappers listed in PENDING_WRAPPERS, the admission and package-compile wrappers above all. Each wraps a
 *    source validator whose refusals are plain `Error`s written for the artist; they are next, owner by owner.
 *
 * A scan reads shapes, not behaviour: tests/route-error-text.test.mjs, tests/director-route-error-text.test.mjs,
 * tests/lib-route-error-text.test.mjs and tests/forensics-read-error-text.test.mjs drive the boundaries with an injected
 * failure. Template interpolation of a narrowed `${error.message}` is not flagged,
 * because a typed rewrap (`if (error instanceof LabMediaError) throw new LabRetakeError(\`…: ${error.message}\`)`) has
 * the same shape as a raw one.
 */
const ROOT = process.cwd();
const RESPONSE_PENDING = new Map([["lib/projects/planning/planning-route-server.ts", 10]]);
const PENDING_WRAPPERS = new Map([
  ["lib/comfy/workflow-package-server.ts", 2],
  ["lib/forensics/analyzer-registry.ts", 10],
  ["lib/projects/character-look-decision-server.ts", 1],
  ["lib/projects/character-look-workflow-package-server.ts", 2],
  ["lib/projects/character-reference-workflow-package-server.ts", 2],
  ["lib/projects/item-workflow-package-server.ts", 2],
  ["lib/projects/location-angles-server.ts", 2],
  ["lib/projects/location-workflow-package-server.ts", 2],
  ["lib/projects/project-keyframe-conditioned-workflow-package-server.ts", 2],
  ["lib/projects/project-keyframe-workflow-package-server.ts", 2],
  ["lib/projects/scene-builder-style-proof-server.ts", 2],
  ["lib/projects/shot-clip-effect-workflow-package-server.ts", 1],
  ["lib/projects/shot-clip-review-server.ts", 3],
  ["lib/projects/store.ts", 2],
  ["lib/projects/storyboard-concept-workflow-package-server.ts", 4],
  ["lib/projects/storyboard-panel-workflow-package-server.ts", 10],
  ["lib/projects/style-preview-workflow-package-server.ts", 2],
  ["lib/training/training-materialize-server.ts", 2],
]);

/** The raw-answer shapes: a caught error's message chosen by `instanceof Error`, or the caught value stringified. */
const RAW = [
  /\binstanceof\s+Error\s*\?\s*[A-Za-z_$][\w$]*\s*\.\s*message\b/g,
  /\bString\(\s*(?:error|err|e|cause|reason|failure)\s*\)/g,
  /\$\{\s*(?:error|err|cause|failure)\s*\}/g,
];
const BUILDS_RESPONSE = /\bNextResponse\b|\bnew\s+Response\s*\(|\bResponse\.json\s*\(/;
const TYPED_ERROR = /\bnew\s+([A-Z][\w$]*Error)\s*\(/g;

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function count(code) {
  return RAW.reduce((total, pattern) => total + (code.match(pattern)?.length ?? 0), 0);
}

function rawAnswers(source) {
  return count(withoutComments(source));
}

/** The index of the parenthesis that closes the one at `open`. */
function closing(code, open) {
  let depth = 0;
  for (let at = open; at < code.length; at++) {
    if (code[at] === "(") depth++;
    else if (code[at] === ")" && --depth === 0) return at;
  }
  return code.length;
}

/** Raw shapes inside the arguments of a typed error's constructor. */
function typedWrappers(source) {
  const code = withoutComments(source);
  let total = 0;
  for (const match of code.matchAll(TYPED_ERROR)) {
    const open = match.index + match[0].length - 1;
    total += count(code.slice(open + 1, closing(code, open)));
  }
  return total;
}

function files(dir, keep) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full, keep);
    return keep(entry.name) ? [full] : [];
  });
}
const key = (file) => path.relative(ROOT, file).split(path.sep).join("/");
const typescript = (name) => /\.tsx?$/.test(name) && !name.endsWith(".d.ts");

/** Every file under `dirs` whose count is not zero, with pinned files checked against their exact pin. */
function verdict(found, pending, label) {
  const unpinned = [...found].filter(([file]) => !pending.has(file)).map(([file, n]) => `${file} (${n})`);
  assert.deepEqual(unpinned, [], `${label}: answer typed refusals in their own words and anything else with a fixed sentence, logging the error`);
  for (const [file, expected] of pending) {
    assert.equal(found.get(file) ?? 0, expected,
      `${file} is pinned at ${expected} pending raw answers; a new one is a leak, and a fixed one lowers this pin`);
  }
}

test("the scans recognise raw answers and typed wrappers and pass typed ones (fixture check before the verdict)", () => {
  assert.equal(rawAnswers('} catch (error) {\n  return NextResponse.json({ error: error instanceof Error ? error.message : "x" }, { status: 500 });\n}'), 1);
  assert.equal(rawAnswers('} catch (error) {\n  const message =\n    error instanceof Error\n      ? error.message\n      : "x";\n}'), 1);
  assert.equal(rawAnswers('} catch (e) {\n  const msg = e instanceof CompileError ? e.message : e instanceof Error ? e.message : "x";\n}'), 1);
  assert.equal(rawAnswers('} catch (error) {\n  return Response.json({ error: String(error) });\n}'), 1);
  assert.equal(rawAnswers('} catch (error) {\n  if (error instanceof LabToolError) return NextResponse.json({ error: error.message }, { status: error.status });\n  console.error("x", error);\n  return NextResponse.json({ error: "Fixed." }, { status: 500 });\n}'), 0);
  assert.equal(rawAnswers('/* error instanceof Error ? error.message names a host path */\nconst ok = 1;'), 0, "a comment is not a raw answer");
  assert.equal(rawAnswers('} catch (error) { return Response.json({ error: refusalText(error, "Fixed.", "context") }, { status: 500 }); }'), 0,
    "the shared typed-refusal rule is not a raw answer");

  assert.equal(typedWrappers('} catch (error) {\n  throw new LabToolError(error instanceof Error ? error.message : String(error), 400);\n}'), 2);
  assert.equal(typedWrappers('throw new PlanningError(`Part ${n} is stale (${error instanceof Error ? error.message : String(error)}).`, 409);'), 2,
    "a wrapper inside a template literal with its own parentheses is still read to its closing parenthesis");
  assert.equal(typedWrappers('throw new AdmissionError({ code: "source-conflict", message: error instanceof Error ? error.message : "x", status: 409 });'), 1);
  assert.equal(typedWrappers('if (error instanceof LabSourceError) throw new LabToolError(error.message, 400);'), 0, "a typed rewrap keeps typed words");
  assert.equal(typedWrappers('throw new PlanningError(`${refusalText(error, "Stopped.", "context")} Record kept.`, 409);'), 0);
  assert.equal(typedWrappers('const message = error instanceof Error ? error.message : "x"; throw new Error(message);'), 0,
    "a plain Error is not a typed wrapper (the Response scans catch where its text is answered)");

  assert.ok(BUILDS_RESPONSE.test("return Response.json({ ok: true });"));
  assert.ok(BUILDS_RESPONSE.test("return new Response(null, { status: 304 });"));
  assert.ok(BUILDS_RESPONSE.test('import { NextResponse } from "next/server";'));
  assert.ok(!BUILDS_RESPONSE.test("const response = await fetch(url); return response.json();"));
});

test("no route under app/api answers with a caught error's own text", () => {
  const routes = files(path.join(ROOT, "app", "api"), (name) => name === "route.ts");
  assert.ok(routes.length > 300, `the walk reached ${routes.length} route files; it should reach every route`);
  assert.ok(routes.some((file) => key(file) === "app/api/projects/[projectId]/director/route.ts"), "the Director's conversation route is scanned");
  assert.ok(routes.some((file) => key(file).startsWith("app/api/forensics/")), "the forensic routes are scanned");
  const found = new Map(routes.map((file) => [key(file), rawAnswers(readFileSync(file, "utf8"))]).filter(([, n]) => n > 0));
  verdict(found, new Map(), "app/api");
});

test("no lib file that builds a Response answers with a caught error's own text", () => {
  const builders = files(path.join(ROOT, "lib"), typescript).filter((file) => BUILDS_RESPONSE.test(readFileSync(file, "utf8")));
  assert.ok(builders.length > 25, `the walk found ${builders.length} Response-building lib files; it should find every route-server`);
  for (const known of ["lib/projects/edit-sequence-server.ts", "lib/lab/lab-poster-server.ts", "lib/forensics/http.ts"]) {
    assert.ok(builders.some((file) => key(file) === known), `${known} builds Responses and is scanned`);
  }
  const found = new Map(builders.map((file) => [key(file), rawAnswers(readFileSync(file, "utf8"))]).filter(([, n]) => n > 0));
  verdict(found, RESPONSE_PENDING, "lib route-servers");
});

test("no typed error is built from a caught error's own text", () => {
  const sources = [...files(path.join(ROOT, "lib"), typescript), ...files(path.join(ROOT, "app"), typescript)];
  assert.ok(sources.length > 1000, `the walk reached ${sources.length} source files; it should reach lib and app`);
  const found = new Map(sources.map((file) => [key(file), typedWrappers(readFileSync(file, "utf8"))]).filter(([, n]) => n > 0));
  verdict(found, PENDING_WRAPPERS, "typed wrappers");
});

test("no forensic read server states a caught error's own text in its refusal", () => {
  const forensics = path.join(ROOT, "lib", "forensics");
  const readers = files(forensics, (name) => /-read-server\.ts$/.test(name) || name === "spatial-qualification-server.ts");
  assert.ok(readers.length > 12, `the walk found ${readers.length} forensic read servers; it should find every one`);
  for (const known of ["lib/forensics/jpeg-read-server.ts", "lib/forensics/audio-navigation-read-server.ts", "lib/forensics/metadata-context-read-server.ts"]) {
    assert.ok(readers.some((file) => key(file) === known), `${known} is scanned`);
  }
  const found = new Map(readers.map((file) => [key(file), rawAnswers(readFileSync(file, "utf8"))]).filter(([, n]) => n > 0));
  verdict(found, new Map(), "forensic read servers");
});
