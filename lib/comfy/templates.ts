import "server-only";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { nodeTypes } from "./graph";
import type { TemplateDetail } from "./template-types";

export type { TemplateDetail, TemplateSummary } from "./template-types";

/**
 * Templates are ComfyUI API-format workflow JSON files under templates/.
 * The cockpit surfaces them so you can see/edit/validate the backend graph.
 */
const TEMPLATES_DIR = path.join(process.cwd(), "templates");

/** Safe template id: kebab slug, no path traversal. */
export function safeId(id: string): string {
  return id
    .toLowerCase()
    .replace(/\.json$/i, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function fileFor(id: string): string {
  return path.join(TEMPLATES_DIR, `${safeId(id)}.json`);
}

export interface TemplateSource {
  template: TemplateDetail;
  /** SHA-256 of the exact bytes on disk, before JSON parsing. */
  rawSha256: string;
}

async function readSource(id: string): Promise<TemplateSource | null> {
  try {
    const file = fileFor(id);
    const [raw, stat] = await Promise.all([fs.readFile(file), fs.stat(file)]);
    const workflow = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
    return {
      template: {
        id: safeId(id),
        nodeCount: Object.keys(workflow).length,
        types: nodeTypes(workflow),
        updatedAt: stat.mtime.toISOString(),
        workflow,
      },
      rawSha256: createHash("sha256").update(raw).digest("hex"),
    };
  } catch {
    return null;
  }
}

async function readOne(id: string): Promise<TemplateDetail | null> {
  return (await readSource(id))?.template ?? null;
}

export async function getTemplate(id: string): Promise<TemplateDetail | null> {
  return readOne(id);
}

/** Read a template with a provenance hash of the exact source bytes. */
export async function getTemplateSource(id: string): Promise<TemplateSource | null> {
  return readSource(id);
}
