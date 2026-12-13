/**
 * THE PROMPT TAB (plan step 11): the CPU brains, recorded, and never bound.
 *
 * The route is called as the page calls it, with the brains' HTTP intercepted
 * (no llama-server runs here). Held, break-tested 2026-09-26:
 *  - POST /api/lab/prompt creates NO GPU job, sends the instruction exactly as
 *    edited, and records it (with its SHA-256), the parameters, the seed, the
 *    input and the answer;
 *  - a planner that is not loaded is refused in the brain client's words and
 *    nothing falls back to the 4B behind the artist's back;
 *  - a description sends the picture and the instruction verbatim to :8091;
 *  - NO Lab admission path imports the brain, the VLM, the Prompt tab's server
 *    or its record, or names lab_text_runs (break: import the text store into
 *    lib/lab/lab-run-server.ts, and this file fails naming it).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import ts from "typescript";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sharp = (await import("sharp")).default;
const route = await import("@/app/api/lab/prompt/route");
const presets = await import("@/lib/lab/prompt-presets");
const inputs = await import("@/lib/lab/lab-inputs-server");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { listLabTextRuns } = await import("@/lib/lab/lab-text-store");

const ROOT = process.cwd();
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const jobCount = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n;

function stream(text) {
  const chunks = [...text].map((character) => `data: ${JSON.stringify({ choices: [{ delta: { content: character } }] })}\n\n`);
  return new Response(`${chunks.join("")}data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

function interceptBrains(answer, { plannerUp = false } = {}) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    const port = new URL(target).port;
    if (port === "8092" && !plannerUp) throw new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:8092");
    if (target.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16384 }, total_slots: 4, model_path: `/models/${port === "8091" ? "vlm" : "brain"}.gguf` });
    if (target.endsWith("/tokenize")) return Response.json({ tokens: [1, 2, 3] });
    if (target.endsWith("/health")) return new Response("ok");
    if (target.endsWith("/v1/chat/completions")) return stream(answer);
    throw new Error(`unexpected ${target}`);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function post(body) {
  return route.POST(new Request("http://localhost/api/lab/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
}

test("a rewrite sends the edited instruction verbatim, records it, and creates no GPU job", async () => {
  const preset = presets.labPromptPreset("rewrite-faithful", 1);
  const edited = `${preset.instruction}\nKeep it under forty words.`;
  const brains = interceptBrains("A lamp flickers in an empty room.");
  const before = jobCount();
  try {
    const response = await post({
      task: "rewrite", presetId: preset.id, presetVersion: 1, instruction: edited, engine: "chat",
      input: { kind: "text", text: "lamp flicker empty room" }, temperature: 0.3, maxTokens: 300, seed: 99,
    });
    assert.equal(response.status, 200);
    const { run } = await response.json();
    assert.equal(run.output, "A lamp flickers in an empty room.");
    assert.equal(run.instruction, edited);
    assert.equal(run.instructionSha256, sha(edited));
    assert.deepEqual(run.params, { temperature: 0.3, maxTokens: 300, seed: 99 });
    assert.equal(run.input.sha256, sha("lamp flicker empty room"));
    const completion = brains.calls.find((call) => call.url.endsWith("/v1/chat/completions"));
    assert.ok(completion.url.startsWith("http://127.0.0.1:8090"), "the 4B answered");
    assert.deepEqual(completion.body.messages, [{ role: "system", content: edited }, { role: "user", content: "lamp flicker empty room" }], "exactly the edited instruction and the words");
    assert.equal(completion.body.seed, 99);
  } finally {
    brains.restore();
  }
  assert.equal(jobCount(), before, "no GPU job, no Run of any kind");
  assert.ok(listLabTextRuns(5).some((entry) => entry.output === "A lamp flickers in an empty room."), "the answer is recorded");
});

test("a planner that is not loaded is refused in its own words, and nothing falls back to the 4B", async () => {
  const preset = presets.labPromptPreset("rewrite-motion", 1);
  const brains = interceptBrains("should never be asked");
  try {
    const response = await post({
      task: "rewrite", presetId: preset.id, presetVersion: 1, instruction: preset.instruction, engine: "planner",
      input: { kind: "text", text: "she turns" }, temperature: 0.4, maxTokens: 400, seed: 1,
    });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.match(body.error, /planner brain .* is not running/);
    assert.equal(body.run.status, "failed");
    assert.equal(brains.calls.some((call) => call.url.startsWith("http://127.0.0.1:8090")), false, "no silent fallback to the 4B");
  } finally {
    brains.restore();
  }
});

test("a description sends the picture and the instruction verbatim to the vision model", async () => {
  const picture = await inputs.storeLabImageBytes(new Uint8Array(await sharp({ create: { width: 48, height: 32, channels: 3, background: { r: 200, g: 20, b: 20 } } }).png().toBuffer()), "image/png");
  const preset = presets.labPromptPreset("describe-image-reproduce", 1);
  const brains = interceptBrains("A red field.");
  try {
    const response = await post({
      task: "describe-image", presetId: preset.id, presetVersion: 1, instruction: preset.instruction, engine: "vlm",
      input: { kind: "image", sha256: picture.sha256 }, temperature: 0.2, maxTokens: 200, seed: 5,
    });
    assert.equal(response.status, 200);
    const { run } = await response.json();
    assert.equal(run.output, "A red field.");
    assert.equal(run.input.sha256, picture.sha256);
    const completion = brains.calls.find((call) => call.url.endsWith("/v1/chat/completions"));
    assert.ok(completion.url.startsWith("http://127.0.0.1:8091"));
    const content = completion.body.messages[0].content;
    assert.equal(content.filter((part) => part.type === "image_url").length, 1);
    assert.deepEqual(content.at(-1), { type: "text", text: preset.instruction });
  } finally {
    brains.restore();
  }
  /* The closed request: a render field is refused by name, and nothing else is asked. */
  const refused = await post({ task: "describe-image", presetId: preset.id, presetVersion: 1, instruction: "x", engine: "vlm", input: { kind: "image", sha256: picture.sha256 }, temperature: 0.2, maxTokens: 200, seed: 5, packageId: "z-image-turbo" });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /no field for packageId/);
});

/* ------------------------------------------------------------------ source -- */

const ENTRY_POINTS = [
  "lib/lab/lab-run-server.ts",
  "lib/lab/lab-run-contract.ts",
  "lib/lab/lab-chain-server.ts",
  "lib/lab/lab-upscale-server.ts",
  "lib/lab/lab-v2v-server.ts",
  "app/api/lab/runs/route.ts",
  "app/api/lab/runs/[id]/reproduce/route.ts",
  "app/api/lab/upscale/route.ts",
  "app/api/lab/v2v/route.ts",
];
const FORBIDDEN = [
  { pattern: /(^|\/)lib\/brain\//, why: "the CPU brains" },
  { pattern: /vlm/i, why: "the vision model" },
  { pattern: /lab-prompt-server|lab-text-store|prompt-presets/, why: "the Prompt tab and its record" },
];

function imports(file) {
  const source = readFileSync(path.join(ROOT, file), "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) found.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return { source, found };
}

/** Every Lab file an admission path reaches, following imports inside lib/lab and app/api/lab, with what each imports. */
export function labAdmissionViolations(entryPoints = ENTRY_POINTS) {
  const seen = new Set();
  const violations = [];
  const pending = [...entryPoints];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const { source, found } = imports(file);
    if (/lab_text_runs/.test(source)) violations.push(`${file} names lab_text_runs`);
    for (const specifier of found) {
      for (const rule of FORBIDDEN) if (rule.pattern.test(specifier)) violations.push(`${file} imports ${specifier} (${rule.why})`);
      if (specifier.startsWith("@/lib/lab/") || specifier.startsWith("@/app/api/lab/")) pending.push(`${specifier.slice(2)}.ts`);
    }
  }
  return { reached: [...seen], violations };
}

test("no Lab admission path reads the Prompt tab's record or calls the brain or the vision model", () => {
  const { reached, violations } = labAdmissionViolations();
  assert.ok(reached.length >= 15, `the walk is real: ${reached.length} files`);
  assert.ok(reached.includes("lib/lab/lab-inputs-server.ts") && reached.includes("lib/lab/lab-media-server.ts"));
  assert.deepEqual(violations, [], `\n${violations.join("\n")}`);
  /* And the guard is pointed at the real things: the Prompt tab's own server trips every rule it should. */
  const prompt = labAdmissionViolations(["lib/lab/lab-prompt-server.ts"]).violations;
  assert.ok(prompt.some((line) => /lib\/brain\/client/.test(line)), prompt.join("\n"));
  assert.ok(prompt.some((line) => /lab-text-store/.test(line)), prompt.join("\n"));
  assert.ok(labAdmissionViolations(["lib/lab/lab-text-store.ts"]).violations.some((line) => /names lab_text_runs/.test(line)));
});
