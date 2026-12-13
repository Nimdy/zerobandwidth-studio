#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const listed = spawnSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.py"],
  { cwd: process.cwd(), encoding: "utf8" },
);
assert.equal(listed.status, 0, listed.stderr || "git ls-files failed");

const files = listed.stdout.split("\0").filter((file) => file && existsSync(file));
assert.ok(files.length > 0, "no shipped Python sources were found");

const bytecodeRoot = mkdtempSync(path.join(os.tmpdir(), "zerobandwidth-python-syntax-"));
try {
  const python = process.env.PYTHON?.trim() || "python3";
  const checked = spawnSync(python, ["-m", "py_compile", ...files], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, PYTHONPYCACHEPREFIX: bytecodeRoot },
  });
  assert.equal(
    checked.status,
    0,
    checked.error?.message || checked.stderr || checked.stdout || `${python} failed`,
  );
} finally {
  rmSync(bytecodeRoot, { recursive: true, force: true });
}

console.log(`Python syntax passed for ${files.length} files.`);
