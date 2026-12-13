/**
 * WHAT THE DIRECTOR READ, ON THE BRIEF STAGE (#166). Mounted with the actual
 * api-client; the Bible route runs as the actual route against the sandboxed
 * store, and only the local brain's HTTP is answered here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { componentRuntime, clickRendered, renderedButton, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const route = await import("../app/api/projects/[projectId]/bible/route.ts");

/* JSX expression children render with a space between them; the copy is compared as a reader sees it. */
const flat = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/§ /g, "§").replace(/ ([:,.”])/g, "$1").replace(/“ /g, "“");
const MANIFEST = "# The piece\n\nZero is a wisp of cyan light. The Source is never personified.\n\n# Scene one\n\nZero drifts alone in the void.\n\n# Scene two\n\nZero finds the current.\n";

function serve(context, projectId, reads) {
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const path = String(url);
    if (path === `/api/projects/${projectId}/bible`) {
      const request = new Request(`http://sandbox${path}`, { method: options.method ?? "GET", headers: { "content-type": "application/json" }, body: options.body });
      return (options.method === "POST" ? route.POST : route.GET)(request, { params: Promise.resolve({ projectId }) });
    }
    const pathname = new URL(path).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions", "only the Bible route and the local brain are called");
    const prompt = JSON.parse(options.body).messages[1].content;
    reads.push(prompt.match(/SECTION (\d+) of/)[1]);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: "Read.", characters: /wisp of cyan light/.test(prompt) ? [{ name: "Zero", form: "wisp", quote: "Zero is a wisp of cyan light." }] : [], rules: /never personified/.test(prompt) ? [{ quote: "The Source is never personified." }] : [] }) } }] });
  });
}

test("Read the manifest reads every section in order, one request each, and shows each section's index in the artist's words", async (context) => {
  const project = await store.createProject({ name: "Bible on the Brief stage" });
  await store.updateProject(project.id, { treatment: MANIFEST });
  const reads = [];
  serve(context, project.id, reads);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/project-bible-read"] });
  context.after(() => runtime.dispose());
  const { ProjectBibleRead } = await runtime.load("@/components/project-bible-read");
  const current = await store.getProject(project.id);
  const draw = () => runtime.render(ProjectBibleRead, { project: current });
  draw();
  await runtime.flushEffects();
  /* The first read goes through the actual route and store; wait for it to reach the component, bounded. */
  for (let tick = 0; tick < 400 && !/sections/.test(flat(draw())); tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match(flat(draw()), /What the Director read 0 of 3 sections/);
  assert.match(flat(draw()), /§2 Scene one · \d+ characters · not read yet/);

  await clickRendered(renderedButton(draw(), "Read the manifest"));
  for (let tick = 0; tick < 400 && !/3 of 3 sections/.test(flat(draw())); tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  const shown = flat(draw());
  assert.match(shown, /3 of 3 sections/);
  assert.deepEqual(reads, ["1", "2", "3"], "one brain call per section, in order, and none after the last");
  assert.match(shown, /Zero \(wisp\): “Zero is a wisp of cyan light\.”/);
  assert.match(shown, /Rule: “The Source is never personified\.”/);
  assert.doesNotMatch(shown, /Read the (manifest|rest)/, "nothing is left to read");
  assert.equal((await store.getProject(project.id)).bible.entries.length, 3);
});
