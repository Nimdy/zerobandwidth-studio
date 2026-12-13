import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE ATTENTION INSTRUMENTS' GRAPHS, READ AT RUN TIME (2026-12-06, licensing decision packet B2).
 *
 * The eight `templates/ltx25-lab-prism-attention-t2v-adapter-v*.json` graphs descend from Lightricks'
 * ComfyUI-LTXVideo example workflows and carry the LTX-2 Community License (docs/public-release-provenance.json,
 * family `ltx-two-stage-distilled`). They used to be `import`ed as JSON modules, which compiled their bytes into the
 * server bundle beside the AGPL application code. Now, like the other LTX templates (lib/comfy/templates.ts), they
 * stay separate files under templates/ and are read from disk only when an attention receipt is checked.
 *
 * Fail-closed: the bytes must hash to the exact revision the declaration pins (`rawSourceSha256`), so the receipt
 * authority is the same exact graph the import used to give. A missing or changed file throws; nothing falls back.
 * The parsed graph is kept per file, as the JSON module was, so every read returns the same object.
 */
const TEMPLATES_DIR = path.join(process.cwd(), "templates");
const graphs = new Map<string, { readonly sha256: string; readonly graph: Record<string, unknown> }>();

export function attentionTemplateGraph(file: string, rawSha256: string): Record<string, unknown> {
  const known = graphs.get(file);
  if (known) {
    if (known.sha256 !== rawSha256) throw new Error(`templates/${file} is not the declared revision (sha256 ${known.sha256}, declared ${rawSha256}).`);
    return known.graph;
  }
  if (!/^ltx25-lab-prism-attention-t2v-adapter-v[1-4](?:-comfy-v045)?\.json$/u.test(file)) {
    throw new Error(`${file} is not one of the attention instruments' templates.`);
  }
  const raw = readFileSync(path.join(TEMPLATES_DIR, file));
  const sha256 = createHash("sha256").update(raw).digest("hex");
  if (sha256 !== rawSha256) {
    throw new Error(`templates/${file} is not the declared revision (sha256 ${sha256}, declared ${rawSha256}).`);
  }
  const graph: unknown = JSON.parse(raw.toString("utf8"));
  if (graph === null || typeof graph !== "object" || Array.isArray(graph)) {
    throw new Error(`templates/${file} is not a graph object.`);
  }
  graphs.set(file, { sha256, graph: graph as Record<string, unknown> });
  return graph as Record<string, unknown>;
}
