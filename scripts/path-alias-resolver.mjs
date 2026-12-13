/**
 * Minimal ESM resolve hook for raw Node entrypoints that execute repository
 * TypeScript without Next.js. It resolves the "@/..." alias to the repo root
 * and retries extensionless relative imports as TypeScript modules.
 */
import { pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = process.cwd();

export async function resolve(specifier, context, nextResolve) {
  let spec = specifier;
  if (spec.startsWith("@/")) {
    spec = pathToFileURL(path.join(ROOT, spec.slice(2))).href;
  }
  try {
    return await nextResolve(spec, context);
  } catch (error) {
    const last = spec.split("/").pop() ?? "";
    const relativeOrFile = /^(\.\.?\/|file:)/.test(spec);
    if (relativeOrFile && !/\.[a-z0-9]+$/i.test(last)) {
      for (const extension of [".ts", ".tsx"]) {
        try {
          return await nextResolve(spec + extension, context);
        } catch {
          /* Try the next TypeScript extension. */
        }
      }
    }
    throw error;
  }
}
