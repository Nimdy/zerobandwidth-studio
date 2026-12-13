/**
 * H-CRYPTO-2: THE PINNED PARI/GP 2.19.1 RESEARCH PROVIDER (lib/riemann/research/numberfield/pari-server.ts). Runs on the
 * DGX Spark, where scripts/riemann/providers/acquire-pari.sh verified, built and installed it. As for the age provider
 * (tests/spark/riemann-age-provider.test.mjs), a host without the provider FAILS this file: the first statement verifies the
 * install and throws PROVIDER_UNAVAILABLE with the repair instruction. Nothing here is skipped.
 *
 * Held here:
 *  - the module pin restates scripts/riemann/dependency-lock.json; the install's provider.json names the pinned archive,
 *    signer and licence;
 *  - smoke values, each checked against an independent value: bnfinit(x^2+5) has class number 2; Q(x^3-x-1) (the
 *    cubic field of discriminant -23) has class number 1, discriminant -23 and regulator log(ρ) for the plastic
 *    number ρ; 3 splits into four primes of residue degree 3 in Q(ζ13) (ord_13(3) = 3) and is totally ramified in
 *    Q(ζ9); ζ_{Q(i)}(2) = ζ(2)·L(2, χ₋₄) = (π²/6)·G (Catalan's constant);
 *  - refusals before gp runs: file, process, evaluation and environment functions, meta-commands, help;
 *  - a missing provider is PROVIDER_UNAVAILABLE naming acquire-pari.sh; a substituted gp of the pinned size is
 *    PROVIDER_DRIFT and is never executed; a symlinked gp is PROVIDER_DRIFT;
 *  - timeout, PARI stack limit and gp errors map to TIMEOUT, RESOURCE_UNAVAILABLE and SPEC_INVALID;
 *  - the researcher's CLI (scripts/riemann/research/pari-run.mjs) runs a script file through the same provider and
 *    maps refusals to its exit classes.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { RiemannContractError } from "../../lib/riemann/contracts.ts";
import {
  PARI_PROVIDER_PIN,
  checkPariScript,
  pariArgv,
  pariProviderRoot,
  runPariScript,
  verifyPariProvider,
} from "../../lib/riemann/research/numberfield/pari-server.ts";

const LOCK = JSON.parse(readFileSync(new URL("../../scripts/riemann/dependency-lock.json", import.meta.url), "utf8"));
const PARI_LOCK = LOCK.providers.find((p) => p.id === "pari/2.19.1");

// The provider must be installed on this host: absent, this throws and the file fails.
const INSTALLED = await verifyPariProvider();

const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-pari-provider-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));

async function rejects(promise, code, reason) {
  let caught = null;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught instanceof RiemannContractError, `expected ${code}, got ${caught}`);
  assert.equal(caught.code, code, caught.message);
  if (reason) assert.equal(caught.details.reason, reason);
  return caught;
}

const gp = async (script) => (await runPariScript(script)).stdout.trim();

test("the module pin restates the dependency lock; the install names the pinned archive, signer and licence", () => {
  assert.ok(PARI_LOCK, "dependency-lock.json has no pari/2.19.1 entry");
  assert.equal(PARI_LOCK.upstream.archive.sha256, PARI_PROVIDER_PIN.archive.sha256);
  assert.equal(PARI_LOCK.upstream.archive.size, PARI_PROVIDER_PIN.archive.size);
  assert.equal(PARI_LOCK.upstream.signature.signerFingerprint, PARI_PROVIDER_PIN.signerFingerprint);
  assert.equal(PARI_LOCK.executables.gp.path, PARI_PROVIDER_PIN.gp);
  assert.equal(PARI_LOCK.licence.spdx, PARI_PROVIDER_PIN.licence);
  const manifest = JSON.parse(readFileSync(path.join(pariProviderRoot(), PARI_PROVIDER_PIN.manifest), "utf8"));
  assert.equal(manifest.archive.sha256, PARI_PROVIDER_PIN.archive.sha256);
  assert.equal(manifest.signature.signerFingerprint, PARI_PROVIDER_PIN.signerFingerprint);
  assert.equal(manifest.licence.spdx, "GPL-2.0-or-later");
  assert.equal(manifest.verification.testAll.result, "pass");
  assert.equal(INSTALLED.version, "2.19.1");
  assert.equal(INSTALLED.gpSha256, manifest.executables.gp.sha256);
});

test("Q(sqrt(-5)) has class number 2 and class group C2", async () => {
  assert.equal(await gp("print(bnfinit(x^2+5).no)"), "2");
  assert.equal(await gp("print(bnfinit(x^2+5).cyc)"), "[2]");
});

test("Q(x^3-x-1): discriminant -23, class number 1, unit rank 1, regulator log of the plastic number", async () => {
  const out = (await gp("K=bnfinit(x^3-x-1,1); print(K.disc); print(K.no); print(#K.fu); print(K.reg)")).split("\n");
  assert.deepEqual(out.slice(0, 3), ["-23", "1", "1"]);
  // ρ is the real root of x^3 = x + 1; the regulator of this field is log ρ (its fundamental unit is ρ up to sign and inverse).
  let rho = 1.3;
  for (let i = 0; i < 60; i += 1) rho -= (rho ** 3 - rho - 1) / (3 * rho ** 2 - 1);
  assert.ok(Math.abs(Number(out[3]) - Math.log(rho)) < 1e-14, `regulator ${out[3]} vs log(rho) ${Math.log(rho)}`);
});

test("idealprimedec: 3 splits into four primes of degree 3 in Q(zeta13), and is totally ramified in Q(zeta9)", async () => {
  const split = (await gp("P=idealprimedec(nfinit(polcyclo(13)),3); print(#P); print(vector(#P,i,P[i].f)); print(vector(#P,i,P[i].e))")).split("\n");
  assert.deepEqual(split, ["4", "[3, 3, 3, 3]", "[1, 1, 1, 1]"]); // φ(13)/ord13(3) = 12/3 primes, f = ord13(3) = 3
  const ramified = (await gp("P=idealprimedec(nfinit(polcyclo(9)),3); print(#P); print(P[1].e); print(P[1].f)")).split("\n");
  assert.deepEqual(ramified, ["1", "6", "1"]); // e = φ(9) = 6
});

test("the Dedekind zeta of Q(i) at 2 equals zeta(2) * L(2, chi_-4) = (pi^2/6) * Catalan", async () => {
  const value = Number(await gp("print(lfun(lfuncreate(x^2+1),2))"));
  const catalan = 0.915965594177219015054603514932384110774;
  assert.ok(Math.abs(value - (Math.PI ** 2 / 6) * catalan) < 1e-13, `lfun gave ${value}`);
});

test("refused before gp runs: process, file, evaluation, environment, defaults, meta-commands, help", async () => {
  for (const script of [
    'system("touch /tmp/zb-pari-x")', 'externstr("id")', 'extern("id")', 'install("system","vs")', 'eval("1+1")',
    'readstr("/etc/hostname")', 'read("x.gp")', 'write("out.txt", 1)', 'write1("o",1)', 'writebin("o")', 'fileopen("/etc/passwd")',
    'getenv("HOME")', 'Strexpand("$HOME")', "default(parisizemax, 10^12)", "allocatemem(10^9)", 'alias("w","write")',
    "\\r x.gp", "1+1;\n\\w out.txt", "?bnfinit", 'psploth(x=0,1,x)', 'plothraw([1],[1])', 'input()',
  ]) {
    const reason = script.includes("\\") ? "script_meta_command" : script.startsWith("?") ? "script_help" : "script_denied_identifier";
    await rejects(runPariScript(script), "SPEC_INVALID", reason);
    assert.throws(() => checkPariScript(script), (error) => error instanceof RiemannContractError && error.details.reason === reason, script);
  }
  // Inert text: names inside strings and comments, and ordinary functions such as psi(), are accepted.
  assert.doesNotThrow(() => checkPariScript('print("system write eval"); \\\\ write(...) in a comment\n/* \\r eval */ print(psi(1))'));
  assert.match(await gp('print("system write eval"); /* eval */ print(round(psi(1)*10^6))'), /^system write eval\n-577216$/);
  assert.equal(existsSync("/tmp/zb-pari-x"), false);
});

test("the argv is fixed: prlimit, the verified descriptor, secure mode, no break loop, bounded stack, the script file last", () => {
  const argv = pariArgv("/tmp/s.gp", 1 << 30);
  assert.deepEqual(argv.slice(0, 4), ["--fsize=0", "--core=0", "--", "/proc/self/fd/3"]);
  assert.ok(argv.includes("secure=1") && argv.includes("breakloop=0") && argv.includes("-f") && argv.includes("-q"));
  assert.ok(argv.includes(`parisizemax=${1 << 30}`));
  assert.equal(argv.at(-1), "/tmp/s.gp");
});

test("a missing provider is PROVIDER_UNAVAILABLE naming acquire-pari.sh; there is no PATH fallback", async () => {
  const empty = mkdtempSync(path.join(TMP, "empty-"));
  const error = await rejects(runPariScript("print(1)", { root: empty }), "PROVIDER_UNAVAILABLE", "manifest_missing");
  assert.match(error.message, /acquire-pari\.sh/);
  await rejects(verifyPariProvider(empty), "PROVIDER_UNAVAILABLE");
});

test("a substituted gp of the pinned size is PROVIDER_DRIFT and never runs; a symlinked gp is PROVIDER_DRIFT", async () => {
  const realRoot = pariProviderRoot();
  const real = path.join(realRoot, PARI_PROVIDER_PIN.gp);
  const size = statSync(real).size;
  const fake = mkdtempSync(path.join(TMP, "fake-"));
  mkdirSync(path.join(fake, "pari/2.19.1/dist/bin"), { recursive: true });
  copyFileSync(path.join(realRoot, PARI_PROVIDER_PIN.manifest), path.join(fake, PARI_PROVIDER_PIN.manifest));
  const marker = path.join(fake, "ran");
  const head = Buffer.from(`#!/bin/sh\ntouch ${marker}\nexit 0\n`);
  const body = Buffer.alloc(size, 0x23); // '#': the padding is a shell comment
  head.copy(body);
  body[head.length] = 0x0a;
  writeFileSync(path.join(fake, PARI_PROVIDER_PIN.gp), body);
  chmodSync(path.join(fake, PARI_PROVIDER_PIN.gp), 0o755);
  await rejects(runPariScript("print(1)", { root: fake }), "PROVIDER_DRIFT", "gp_sha256");
  assert.equal(existsSync(marker), false, "the substituted gp ran");

  const linked = mkdtempSync(path.join(TMP, "link-"));
  mkdirSync(path.join(linked, "pari/2.19.1/dist/bin"), { recursive: true });
  copyFileSync(path.join(realRoot, PARI_PROVIDER_PIN.manifest), path.join(linked, PARI_PROVIDER_PIN.manifest));
  symlinkSync(real, path.join(linked, PARI_PROVIDER_PIN.gp));
  await rejects(runPariScript("print(1)", { root: linked }), "PROVIDER_DRIFT", "gp_symlink");
});

test("timeout, PARI stack limit and gp errors map to TIMEOUT, RESOURCE_UNAVAILABLE and SPEC_INVALID", async () => {
  await rejects(runPariScript("while(1,)", { timeoutMs: 500 }), "TIMEOUT", "timeout");
  await rejects(runPariScript("v=vector(10^8,i,i); print(#v)", { stackMaxBytes: 64 * 1024 * 1024 }), "RESOURCE_UNAVAILABLE", "pari_stack");
  const error = await rejects(runPariScript("print(1/0)"), "SPEC_INVALID", "gp_error");
  assert.match(error.message, /impossible inverse|division/);
  await rejects(runPariScript("print(1)", { timeoutMs: 0 }), "SPEC_INVALID", "timeoutMs_out_of_range");
});

test("the researcher's CLI runs a script file through the provider; a refused script exits 2 and runs nothing", () => {
  const cli = path.join(process.cwd(), "scripts/riemann/research/pari-run.mjs");
  const run = (args) => spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", cli, ...args], { encoding: "utf8" });
  const good = path.join(TMP, "good.gp");
  writeFileSync(good, "print(bnfinit(x^2+5).no)\n");
  const ok = run([good]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, "2\n");
  const asJson = JSON.parse(run([good, "--json", "--timeout-ms", "30000"]).stdout);
  assert.equal(asJson.provider.providerId, "pari/2.19.1");
  assert.equal(asJson.provider.gpSha256, INSTALLED.gpSha256);
  const bad = path.join(TMP, "bad.gp");
  writeFileSync(bad, 'system("id")\n');
  const refused = run([bad]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /SPEC_INVALID/);
  assert.equal(refused.stdout, "");
  assert.equal(run([]).status, 2);
  assert.equal(run([good, "--timeout-ms", "x"]).status, 2);
});
