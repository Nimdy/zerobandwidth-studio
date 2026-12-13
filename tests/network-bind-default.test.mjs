/**
 * WHERE THE DEV SERVER AND THE PRODUCTION SERVER LISTEN.
 *
 * npm run dev keeps Next's own default, every interface, on purpose: it is how
 * a Windows browser reaches the WSL dev server (2026-07-15), and the default
 * stays (2026-11-23). It also puts an app with no login on the local network
 * while dev runs, so ZB_DEV_HOSTNAME restricts it, from the shell or from
 * .env.local (the shell wins, as in Next), and a value that is not one host
 * name or address is refused before anything starts. npm start stays on IPv4
 * loopback. SECURITY.md states all of it.
 *
 * The orchestrator is RUN from a disposable copy of its scripts, so only this
 * test's own .env.local can decide, with ComfyUI answering from a local
 * stand-in and a stand-in Next that writes down its arguments. The package.json
 * scripts are run through `sh -c`, as npm runs them, against a stand-in node.
 *
 * Break-tested 2026-11-23: ignoring ZB_DEV_HOSTNAME fails the second test,
 * passing --hostname by default fails the first, and accepting a flag as a host
 * name fails the third.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();

async function runDev(t, { shellHostname, envFileHostname } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-dev-bind-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  /* The orchestrator's own scripts, with the repository's node_modules for @next/env, and this test's .env.local. */
  const tree = path.join(root, "tree");
  mkdirSync(path.join(tree, "scripts"), { recursive: true });
  for (const file of ["dev-with-comfy.mjs", "load-repo-env.mjs", "dev-stack.mjs"]) {
    copyFileSync(path.join(REPO, "scripts", file), path.join(tree, "scripts", file));
  }
  symlinkSync(path.join(REPO, "node_modules"), path.join(tree, "node_modules"));
  if (envFileHostname !== undefined) writeFileSync(path.join(tree, ".env.local"), `ZB_DEV_HOSTNAME=${envFileHostname}\n`);
  /* Where it runs: a stand-in Next under ./node_modules, never the real one. */
  const run = path.join(root, "run");
  const record = path.join(run, "next.json");
  mkdirSync(path.join(run, "node_modules/next/dist/bin"), { recursive: true });
  writeFileSync(path.join(run, "node_modules/next/dist/bin/next"), `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`);
  /* ComfyUI answers, so the orchestrator starts nothing of its own before Next. */
  let comfyRequests = 0;
  const comfy = http.createServer((request, response) => {
    comfyRequests += 1;
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
  await new Promise((resolve) => comfy.listen(0, "127.0.0.1", resolve));
  t.after(() => comfy.close());
  const env = { ...process.env, COMFY_URL: `http://127.0.0.1:${comfy.address().port}`, START_BRAIN: "0" };
  delete env.ZB_DEV_HOSTNAME;
  delete env.NODE_ENV;
  if (shellHostname !== undefined) env.ZB_DEV_HOSTNAME = shellHostname;
  const child = spawn(process.execPath, [path.join(tree, "scripts", "dev-with-comfy.mjs")], { cwd: run, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, output, nextArgv: existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : null, comfyRequests };
}

test("npm run dev keeps Next's every-interface default when ZB_DEV_HOSTNAME is not set, and says so", async (t) => {
  const packageJson = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  assert.match(packageJson.scripts.dev, /scripts\/dev-with-comfy\.mjs(?:\s|$)/, "the primary dev entry point is the guarded full-stack orchestrator");
  const dev = await runDev(t);
  assert.equal(dev.code, 0, dev.output);
  assert.deepEqual(dev.nextArgv, ["dev", "--webpack"], "no --hostname: Next listens on every interface, which WSL needs");
  assert.match(dev.output, /next dev listens on every interface/);
});

test("ZB_DEV_HOSTNAME restricts next dev, from the shell or from .env.local, and the shell wins", async (t) => {
  const shell = await runDev(t, { shellHostname: "127.0.0.1" });
  assert.equal(shell.code, 0, shell.output);
  assert.deepEqual(shell.nextArgv, ["dev", "--webpack", "--hostname", "127.0.0.1"]);
  assert.match(shell.output, /next dev listens on 127\.0\.0\.1 only/);
  const file = await runDev(t, { envFileHostname: "localhost" });
  assert.equal(file.code, 0, file.output);
  assert.deepEqual(file.nextArgv, ["dev", "--webpack", "--hostname", "localhost"]);
  const both = await runDev(t, { shellHostname: "127.0.0.1", envFileHostname: "localhost" });
  assert.deepEqual(both.nextArgv, ["dev", "--webpack", "--hostname", "127.0.0.1"]);
  const ipv6 = await runDev(t, { shellHostname: "::1" });
  assert.deepEqual(ipv6.nextArgv, ["dev", "--webpack", "--hostname", "::1"]);
});

test("a ZB_DEV_HOSTNAME that is not one host name or address starts nothing", async (t) => {
  for (const value of ["--port", "0.0.0.0 --inspect", "-H", "local host"]) {
    const refused = await runDev(t, { shellHostname: value });
    assert.equal(refused.code, 2, `${value}: ${refused.output}`);
    assert.match(refused.output, /ZB_DEV_HOSTNAME must be one host name or address/);
    assert.equal(refused.nextArgv, null, `${value}: Next was not started`);
    assert.equal(refused.comfyRequests, 0, `${value}: refused before ComfyUI was even asked`);
  }
});

test("dev:ui-only keeps Next's default listener and npm start stays on IPv4 loopback", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-bind-scripts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  const log = path.join(root, "node.log");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "npm"), "#!/bin/sh\nexit 0\n");
  writeFileSync(path.join(bin, "node"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n`);
  chmodSync(path.join(bin, "npm"), 0o755);
  chmodSync(path.join(bin, "node"), 0o755);
  const { scripts } = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  const nodeArgs = (name) => {
    writeFileSync(log, "");
    const run = spawnSync("sh", ["-c", scripts[name]], { cwd: REPO, encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root } });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return readFileSync(log, "utf8").trim().split(/\s+/);
  };
  const uiOnly = nodeArgs("dev:ui-only");
  assert.ok(uiOnly.includes("dev") && !uiOnly.includes("--hostname") && !uiOnly.includes("-H"), uiOnly.join(" "));
  const start = nodeArgs("start");
  assert.ok(start.includes("--dns-result-order=ipv4first"), start.join(" "));
  assert.equal(start[start.indexOf("--hostname") + 1], "localhost", start.join(" "));
  assert.ok(start.join(" ").includes("next/dist/bin/next start"), "production keeps a distinct loopback-only Next entry point");
});
