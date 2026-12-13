import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import fs from "node:fs";

const workbench = fs.readFileSync(
  new URL("../components/cast/character-look-workbench.tsx", import.meta.url),
  "utf8",
);
const library = fs.readFileSync(
  new URL("../components/character-library.tsx", import.meta.url),
  "utf8",
);

test("Character Look Easy mode reuses the proven wipe and reconnects to durable work", () => {
  assert.match(workbench, /EasyCharacterReferenceComparison/);
  assert.match(workbench, /getCharacterLookWorkflow/);
  assert.match(workbench, /window\.setTimeout\(refresh, 2_000\)/);
  assert.match(workbench, /This durable Run continues if you close the window/);
  assert.match(workbench, /Safe to close\. This Run continues in the background/);
  // Validate the shared URL owner and the actual constructor call, ignoring prose.
  const assertSharedRelay = (source) => {
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, removeComments: true },
    }).outputText;
    assert.match(code, /import \{ COMFY_EVENTS_URL \} from "@\/lib\/comfy\/events-url"/);
    assert.match(code, /new EventSource\(COMFY_EVENTS_URL\)/);
  };
  assertSharedRelay(workbench);
  assert.throws(() => assertSharedRelay(workbench.replace('"@/lib/comfy/events-url"', '"@/lib/wrong-owner"')));
  assert.throws(() => assertSharedRelay(workbench.replace('new EventSource(COMFY_EVENTS_URL)', 'new EventSource("/api/comfy/events")')));
  assert.match(workbench, /if \(promptId !== runId\) return/);
  assert.match(workbench, /sampler step \$\{live\.value\}\/\$\{live\.max\}/);
  assert.match(workbench, /fetch\("\/api\/gpu"/);
});

test("Character Look comparison exposes exact proof and explicit non-destructive decisions", () => {
  for (const fact of [
    "Recipe",
    "Seed",
    "Run",
    "Plan SHA",
    "Headshot SHA",
    "Full Body SHA",
    "Current image SHA",
    "New image SHA",
    "Output receipt",
  ]) {
    assert.match(workbench, new RegExp(`label=\"${fact}\"`));
  }
  assert.match(workbench, /Different file bytes · pixels may match/);
  assert.match(workbench, /decision: "discard" \| "use-new"/);
  assert.match(workbench, /\} Discard/);
  assert.match(workbench, /\} Use New/);
  assert.match(workbench, /The current image stays active until you explicitly Use New/);
  assert.match(workbench, /sourceCurrent/);
  assert.match(workbench, /projection\?\.phase === "adopted"/);
});

test("Look cards expose one Generate action while plan saves remain render-free", () => {
  assert.match(library, /CharacterLookWorkbench/);
  assert.match(library, /setWorkbenchLookId\(l\.id\)/);
  assert.match(library, /l\.image \? "Regenerate" : "Generate"/);
  assert.match(library, /Saving never renders; Generate is a separate action/);
  assert.doesNotMatch(library, /pollLook/);
});
