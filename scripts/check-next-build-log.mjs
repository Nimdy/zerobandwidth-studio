#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Next/webpack may exit zero after replacing a missing export with undefined. */
export function assertResolvedBuildLog(text) {
  const clean = text.replace(/\u001b\[[0-9;]*m/g, "");
  const failures = clean.split(/\r?\n/).filter(line =>
    /Attempted import error|Module not found|Can't resolve|Cannot find module|export .+ was not found|is not exported from|does not (?:provide|contain) an export|No matching export|export ['"].+['"] (?:does not exist|was not found)/i.test(line));
  if (failures.length) throw new Error(`Unresolved production module diagnostics (${failures.length}):\n${failures.join("\n")}`);
  return { unresolvedModuleDiagnostics: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("usage: node scripts/check-next-build-log.mjs <build.log>");
    assertResolvedBuildLog(readFileSync(process.argv[2], "utf8"));
    console.log("Production build module diagnostics: zero unresolved imports/exports");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
