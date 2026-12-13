import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/*
 * EVERY SOURCE FILE IS UTF-8 (2026-12-06). A shell edit wrote "§" into lib/brain/prompts.ts as the single Latin-1 byte
 * 0xA7. The type check and the whole suite read past it, and the production build refused the file ("stream did not
 * contain valid UTF-8"), so a green chain shipped a commit that could not build. This reads every source file the build
 * or the suite reads, strictly, and names any that does not decode.
 */
const ROOT = path.resolve(import.meta.dirname, "..");
const DIRECTORIES = ["app", "components", "lib", "scripts", "tests", "hooks", "workflows"];
const SOURCE = /\.(?:[cm]?[jt]sx?|json|css|md|py|sh)$/;
const SKIP = new Set(["node_modules", ".next", ".git"]);

function* sources(directory) {
  let entries;
  try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* sources(full);
    else if (entry.isFile() && SOURCE.test(entry.name)) yield full;
  }
}

function undecodable(files) {
  const strict = new TextDecoder("utf-8", { fatal: true });
  return files.filter(file => { try { strict.decode(readFileSync(file)); return false; } catch { return true; } });
}

test("every source file the build and the suite read decodes as UTF-8", () => {
  const files = DIRECTORIES.flatMap(directory => [...sources(path.join(ROOT, directory))]);
  for (const file of ["proxy.ts", "next.config.ts", "package.json", "AGENTS.md"].map(name => path.join(ROOT, name))) {
    try { if (statSync(file).isFile()) files.push(file); } catch { /* not in this tree */ }
  }
  assert.ok(files.length > 500, `the walk found the sources (${files.length})`);
  assert.deepEqual(undecodable(files).map(file => path.relative(ROOT, file)), []);
});

test("the check names a file holding a lone Latin-1 byte, and passes the same text written as UTF-8", async t => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(path.join(tmpdir(), "zb-utf8-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bad = path.join(dir, "bad.ts"), good = path.join(dir, "good.ts");
  writeFileSync(bad, Buffer.concat([Buffer.from("/* AGENTS "), Buffer.from([0xa7]), Buffer.from("7 */\n")]));
  writeFileSync(good, "/* AGENTS §7 */\n", "utf8");
  assert.deepEqual(undecodable([bad, good]), [bad]);
});
