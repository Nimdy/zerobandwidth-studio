import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const instrumentationPath = path.join(process.cwd(), "instrumentation.ts");
const nodeInstrumentationPath = path.join(
  process.cwd(),
  "instrumentation-node.ts",
);

test("Next startup isolates the durable GPU worker in its documented Node-only module", async () => {
  const source = await fs.readFile(instrumentationPath, "utf8");

  assert.match(source, /export async function register\(\): Promise<void>/);
  assert.match(source, /process\.env\.NEXT_RUNTIME === ["']nodejs["']/);
  assert.match(
    source,
    /await import\(["']\.\/instrumentation-node["']\)/,
  );
  assert.doesNotMatch(
    source,
    /render-job-server|ensureGpuJobWorker|node:|sharp/,
    "the cross-runtime entrypoint must not reference the Node-only worker graph",
  );

  const runtimeCheck = source.indexOf("process.env.NEXT_RUNTIME");
  const nodeImport = source.indexOf('await import("./instrumentation-node")');
  assert.ok(runtimeCheck >= 0 && runtimeCheck < nodeImport);

  const nodeSource = await fs.readFile(nodeInstrumentationPath, "utf8");
  assert.match(
    nodeSource,
    /import \{ ensureGpuJobWorker \} from ["']\.\/lib\/projects\/render-job-server["']/,
  );
  assert.match(
    nodeSource,
    /import \{ ensureLtxReferenceSemanticMeasurementWorker \} from ["']\.\/lib\/receipts\/ltx-reference-measurement-server["']/,
  );
  assert.match(
    nodeSource,
    /export function registerNodeInstrumentation\(\): void/,
  );
  assert.match(nodeSource, /ensureGpuJobWorker\(\)/);
  assert.match(nodeSource, /ensureLtxReferenceSemanticMeasurementWorker\(\)/);
  /* The Lab's durable cursors resume at start: a ladder, and an Upscale or Video → Video chain a restart interrupted. */
  assert.match(nodeSource, /ensureLabLadderRunners\(\)/);
  assert.match(nodeSource, /ensureLabChainWorkers\(\)/);
});
