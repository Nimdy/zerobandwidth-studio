#!/usr/bin/env node
/**
 * P14 — builds the OPTIONAL native sample-pipeline kernel (native/riemann/) as a Node-API addon with the system gcc.
 * No node-gyp, no downloads, no sudo: it compiles two C files against the running Node's own headers.
 *
 *   node scripts/riemann/build-native.mjs --out DIR [--opt O2|O3]
 *
 * Writes DIR/zbr_samples.node and DIR/build.json (compiler, flags, Node version, source and output SHA-256).
 * The output is a build artifact: it is never committed. Loading it is lib/riemann/native-samples-server.ts's job,
 * which refuses it unless it passes the conformance self-test against the TypeScript reference.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = path.join(ROOT, "native/riemann");
const SOURCES = ["zbr_samples.c", "zbr_napi.c"];

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const out = arg("--out", null);
const opt = arg("--opt", "O3");
if (!out || !path.isAbsolute(out)) { console.error("build-native: --out must be an absolute directory"); process.exit(2); }
if (!["O2", "O3"].includes(opt)) { console.error("build-native: --opt must be O2 or O3"); process.exit(2); }
const include = path.resolve(path.dirname(process.execPath), "../include/node");
if (!existsSync(path.join(include, "node_api.h"))) { console.error(`build-native: no node_api.h under ${include}`); process.exit(3); }
let gccVersion;
try {
  gccVersion = execFileSync("gcc", ["-dumpfullversion"], { encoding: "utf8" }).trim();
} catch {
  console.error("build-native: gcc is not available"); process.exit(3);
}
mkdirSync(out, { recursive: true });
const target = path.join(out, "zbr_samples.node");
const tag = `gcc-${gccVersion} -${opt} ${process.platform}-${process.arch}`;
const flags = ["-std=c11", `-${opt}`, "-fPIC", "-shared", "-Wall", "-Wextra", "-Werror", "-fno-strict-aliasing", `-DZBR_BUILD_TAG="${tag}"`, "-DNODE_GYP_MODULE_NAME=zbr_samples", `-I${include}`];
execFileSync("gcc", [...flags, "-o", target, ...SOURCES.map((s) => path.join(SRC, s)), "-lm"], { stdio: "inherit" });
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const record = {
  schema: "zerobandwidth.riemann.native-build/1",
  kernel: "zbr_samples",
  abi: 1,
  compiler: `gcc ${gccVersion}`,
  flags: flags.filter((f) => !f.startsWith("-I")),
  node: process.version,
  napiVersion: process.versions.napi,
  platform: `${process.platform}/${process.arch}`,
  sources: Object.fromEntries([...SOURCES, "zbr_samples.h"].map((s) => [s, sha(path.join(SRC, s))])),
  output: { file: "zbr_samples.node", sha256: sha(target) },
};
writeFileSync(path.join(out, "build.json"), `${JSON.stringify(record, null, 1)}\n`);
console.log(JSON.stringify(record));
