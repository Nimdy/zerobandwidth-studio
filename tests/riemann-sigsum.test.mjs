/**
 * RIEMANN SIGSUM VERIFIER AND age PROVIDER PIN (P05-T01, 2026-12-01).
 *
 * Held here:
 *  - the pure-Node Sigsum verifier accepts the REAL upstream proof for age-v1.3.2-linux-arm64.tar.gz, given only the
 *    archive's pinned SHA-256 (sigsum-proof.md: message = H(file), so the archive bytes are not needed);
 *  - it is not a rubber stamp: one flipped bit in the file checksum, the leaf signature, the tree-head signature, the
 *    cosignatures, an inclusion-path node, the tree size or the leaf index, a wrong submitter key or a wrong policy each
 *    fails, and fails in the check that covers it;
 *  - an honest proof built here from throwaway keys (RFC 6962's recursive MTH/PATH, independent of the verifier's
 *    iterative algorithm) verifies at every index of several tree sizes, including size 1;
 *  - the dependency lock, the fixtures and acquire-age.sh's embedded trust texts agree byte for byte, and the acquire
 *    script refuses a wrong archive before extracting anything (no network needed: the bad archive is pre-seeded).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, copyFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const V = await import("../scripts/riemann/providers/sigsum-verify.mjs");

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fx = (name) => path.join(repo, "tests/fixtures/riemann/sigsum", name);
const PROOF = readFileSync(fx("age-v1.3.2-linux-arm64.tar.gz.proof"), "latin1");
const KEYS = readFileSync(fx("age-sigsum-key.pub"), "latin1");
const POLICY = readFileSync(fx("sigsum-generic-2025-1.builtin-policy"), "utf8");
const LOCK = JSON.parse(readFileSync(path.join(repo, "scripts/riemann/dependency-lock.json"), "utf8"));
const AGE = LOCK.providers.find((p) => p.id === "age/v1.3.2");
const ARCHIVE_SHA256 = Buffer.from(AGE.upstream.archive.sha256, "hex");
const ACQUIRE = path.join(repo, "scripts/riemann/providers/acquire-age.sh");

const sha256 = (b) => createHash("sha256").update(b).digest();
const run = (over = {}) => V.verifySigsumProof({ messageSha256: ARCHIVE_SHA256, proofText: PROOF, submitterKeysText: KEYS, policyText: POLICY, ...over });
const failing = (report) => report.checks.filter((c) => !c.ok).map((c) => c.id).sort();

/** Flips the lowest bit of one hex digit inside the value of the n-th line starting with `prefix`. */
function flipInLine(text, prefix, { nth = 0, offset = 0 } = {}) {
  const lines = text.split("\n");
  const indices = lines.map((l, i) => (l.startsWith(prefix) ? i : -1)).filter((i) => i >= 0);
  const i = indices[nth];
  assert.ok(i !== undefined, `no line ${prefix} #${nth}`);
  const line = lines[i];
  const at = line.length - 1 - offset;
  const digit = parseInt(line[at], 16) ^ 1;
  lines[i] = line.slice(0, at) + digit.toString(16) + line.slice(at + 1);
  return lines.join("\n");
}
const replaceLine = (text, from, to) => {
  assert.ok(text.includes(`\n${from}\n`), `missing ${from}`);
  return text.replace(`\n${from}\n`, `\n${to}\n`);
};

// ── The real proof ──────────────────────────────────────────────────────────────────────────────────────────────

test("the real age v1.3.2 linux-arm64 proof verifies against the pinned archive digest, every check by name", () => {
  const report = run();
  assert.deepEqual(report.checks.map((c) => c.id), [...V.CHECK_IDS]);
  assert.deepEqual(failing(report), [], JSON.stringify(report.checks));
  assert.equal(report.ok, true);
  assert.equal(report.proof.logKeyHash, AGE.sigsum.policy.logs[1].keyHash);
  assert.equal(report.proof.leafKeyHash, AGE.sigsum.submitterKeys.keys[1].sigsumKeyHash);
  assert.equal(report.proof.submitterPublicKey, AGE.sigsum.submitterKeys.keys[1].publicKey);
  assert.equal(report.proof.size, "4041");
  assert.equal(report.proof.leafIndex, "4037");
  assert.deepEqual(report.proof.cosignatures.map((c) => [c.witness, c.valid]), [
    ["witness.mullvad.net", true], ["witness.glasklar.is", true], ["tillitis.se/tillitis-witness-1", true],
  ]);
});

test("a flipped bit in the file checksum fails the leaf signature and the inclusion proof, nothing else", () => {
  const wrong = Buffer.from(ARCHIVE_SHA256);
  wrong[31] ^= 1;
  assert.deepEqual(failing(run({ messageSha256: wrong })), ["inclusion.proof", "leaf.signature"]);
});

test("a flipped bit in the leaf signature fails the leaf signature (and the leaf hash it feeds)", () => {
  const report = run({ proofText: flipInLine(PROOF, "leaf=", { offset: 5 }) });
  assert.deepEqual(failing(report), ["inclusion.proof", "leaf.signature"]);
  assert.equal(report.ok, false);
});

test("a flipped bit in the tree head signature fails only the tree head signature", () => {
  assert.deepEqual(failing(run({ proofText: flipInLine(PROOF, "signature=") })), ["treehead.signature"]);
});

test("one bad cosignature is counted as failed but 2 of 3 still meet the quorum; two bad ones drop it below", () => {
  const one = run({ proofText: flipInLine(PROOF, "cosignature=", { nth: 0 }) });
  assert.deepEqual(failing(one), []);
  assert.deepEqual(one.proof.cosignatures.map((c) => c.valid), [false, true, true]);
  assert.match(one.checks.find((c) => c.id === "cosignature.quorum").detail, /verified 2, failed 1/);

  const two = run({ proofText: flipInLine(flipInLine(PROOF, "cosignature=", { nth: 0 }), "cosignature=", { nth: 2 }) });
  assert.deepEqual(failing(two), ["cosignature.quorum"]);
  assert.match(two.checks.find((c) => c.id === "cosignature.quorum").detail, /verified 1, failed 2; quorum NOT met/);
});

test("a changed cosignature timestamp invalidates that cosignature (the timestamp is signed)", () => {
  const text = PROOF.replace(/^(cosignature=\S+ )1788026603 /m, "$11788026604 ");
  assert.notEqual(text, PROOF);
  const report = run({ proofText: text });
  assert.deepEqual(report.proof.cosignatures.map((c) => c.valid), [false, true, true]);
});

test("a flipped bit in any inclusion-path node fails only the inclusion proof", () => {
  for (let nth = 0; nth < 10; nth++) {
    assert.deepEqual(failing(run({ proofText: flipInLine(PROOF, "node_hash=", { nth }) })), ["inclusion.proof"], `node ${nth}`);
  }
});

test("a changed tree size fails the log signature, the cosignatures and the inclusion proof", () => {
  assert.deepEqual(failing(run({ proofText: replaceLine(PROOF, "size=4041", "size=4040") })),
    ["cosignature.quorum", "inclusion.proof", "treehead.signature"]);
});

test("a flipped root hash fails everything that signs or reaches it", () => {
  assert.deepEqual(failing(run({ proofText: flipInLine(PROOF, "root_hash=") })),
    ["cosignature.quorum", "inclusion.proof", "treehead.signature"]);
});

test("a changed leaf index fails only the inclusion proof", () => {
  for (const index of ["4036", "4038", "4040"]) {
    assert.deepEqual(failing(run({ proofText: replaceLine(PROOF, "leaf_index=4037", `leaf_index=${index}`) })), ["inclusion.proof"], index);
  }
  assert.match(run({ proofText: replaceLine(PROOF, "leaf_index=4037", "leaf_index=4041") }).checks.at(-1).detail, /index out of range/);
});

test("the wrong submitter key is refused at the key hash, and its signature is never counted as checked", () => {
  const onlyOther = KEYS.split("\n")[0] + "\n"; // age's OTHER published key: genuine, but it did not sign this leaf
  const report = run({ submitterKeysText: onlyOther });
  assert.deepEqual(failing(report), ["leaf.keyhash", "leaf.signature"]);
  assert.match(report.checks.find((c) => c.id === "leaf.signature").detail, /not checked/);

  const { publicKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), raw]);
  assert.deepEqual(failing(run({ submitterKeysText: `ssh-ed25519 ${blob.toString("base64")}\n` })), ["leaf.keyhash", "leaf.signature"]);
});

test("a policy without this log is refused at the log key hash; one with other witnesses fails the quorum", () => {
  const noGinkgo = POLICY.split("\n").filter((l) => !l.startsWith("log f00c1596")).join("\n");
  assert.deepEqual(failing(run({ policyText: noGinkgo })), ["cosignature.quorum", "log.keyhash", "treehead.signature"]);

  const w = () => Buffer.from(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
  const otherWitnesses = [
    "log f00c159663d09bbda6131ee1816863b6adcacfe80b0b288000b11aba8fe38314",
    `witness a ${w()}`, `witness b ${w()}`, `witness c ${w()}`, "group g 2 a b c", "quorum g", "",
  ].join("\n");
  const report = run({ policyText: otherWitnesses });
  assert.deepEqual(failing(report), ["cosignature.quorum"]);
  assert.deepEqual(report.proof.cosignatures.map((c) => c.valid), [null, null, null]);

  const stricter = POLICY.replace("witness tillitis", `witness extra ${w()}\nwitness tillitis`)
    .replace("group quorum-rule 2 ", "group quorum-rule all extra ");
  assert.deepEqual(failing(run({ policyText: stricter })), ["cosignature.quorum"]);
});

test("malformed proofs are refused at parse: version 1, CRLF, no final newline, size 0, leading zeros, duplicates, junk", () => {
  const bad = {
    version1: PROOF.replace("version=2", "version=1"),
    crlf: PROOF.replace(/\n/g, "\r\n"),
    unterminated: PROOF.slice(0, -1),
    size0: replaceLine(PROOF, "size=4041", "size=0"),
    leadingZero: replaceLine(PROOF, "size=4041", "size=04041"),
    duplicateCosig: PROOF.replace(/^(cosignature=.*)$/m, "$1\n$1"),
    trailing: `${PROOF}node_hash\n`,
    shortHash: PROOF.replace(/^log=(.*)..$/m, "log=$1"),
    noInclusion: PROOF.slice(0, PROOF.indexOf("\nleaf_index=")),
  };
  for (const [name, text] of Object.entries(bad)) {
    const report = run({ proofText: text });
    assert.equal(report.ok, false, name);
    assert.deepEqual(failing(report), [...V.CHECK_IDS].sort(), name);
    assert.equal(report.checks[0].ok, false, name);
  }
  assert.equal(run({ proofText: PROOF.replace(/=([0-9a-f]{64})\n/, (_, h) => `=${h.toUpperCase()}\n`) }).ok, true, "hex is case-insensitive on the wire (log.md §2.2.1)");
});

// ── An honest proof built from scratch ──────────────────────────────────────────────────────────────────────────

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { raw: Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url"), privateKey };
}
const ssh = (raw) => `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), raw]).toString("base64")}`;
const node = (l, r) => sha256(Buffer.concat([Buffer.from([1]), l, r]));
const kSplit = (n) => 2 ** Math.floor(Math.log2(n - 1)); // largest power of two < n (RFC 6962 §2.1)
const mth = (d) => (d.length === 1 ? d[0] : node(mth(d.slice(0, kSplit(d.length))), mth(d.slice(kSplit(d.length)))));
function auditPath(m, d) { // RFC 6962 §2.1.1 PATH(m, D[n])
  if (d.length === 1) return [];
  const k = kSplit(d.length);
  return m < k ? [...auditPath(m, d.slice(0, k)), mth(d.slice(k))] : [...auditPath(m - k, d.slice(k)), mth(d.slice(0, k))];
}

function honestProof(size, index) {
  const submitter = keypair();
  const log = keypair();
  const witnesses = [keypair(), keypair(), keypair()];
  const message = sha256(Buffer.from(`synthetic file ${size}/${index}`));
  const checksum = sha256(message);
  const leafSig = sign(null, Buffer.concat([Buffer.from("sigsum.org/v1/tree-leaf"), Buffer.from([0]), checksum]), submitter.privateKey);
  const keyHash = sha256(submitter.raw);
  const leaves = Array.from({ length: size }, (_, i) => (i === index
    ? sha256(Buffer.concat([Buffer.from([0]), checksum, leafSig, keyHash]))
    : sha256(Buffer.from(`other leaf ${i}`))));
  const root = mth(leaves);
  const logKeyHash = sha256(log.raw);
  const body = `sigsum.org/v1/tree/${logKeyHash.toString("hex")}\n${size}\n${root.toString("base64")}\n`;
  const cosigs = witnesses.map((w, i) => {
    const ts = 1788000000 + i;
    return `cosignature=${sha256(w.raw).toString("hex")} ${ts} ${sign(null, Buffer.from(`cosignature/v1\ntime ${ts}\n${body}`), w.privateKey).toString("hex")}`;
  });
  let text = `version=2\nlog=${logKeyHash.toString("hex")}\nleaf=${keyHash.toString("hex")} ${leafSig.toString("hex")}\n\n`
    + `size=${size}\nroot_hash=${root.toString("hex")}\nsignature=${sign(null, Buffer.from(body), log.privateKey).toString("hex")}\n${cosigs.join("\n")}\n`;
  if (size > 1) text += `\nleaf_index=${index}\n${auditPath(index, leaves).map((h) => `node_hash=${h.toString("hex")}`).join("\n")}\n`;
  const policy = `log ${log.raw.toString("hex")}\n${witnesses.map((w, i) => `witness w${i} ${w.raw.toString("hex")}`).join("\n")}\ngroup g 2 w0 w1 w2\nquorum g\n`;
  return { message, proofText: text, submitterKeysText: `${ssh(submitter.raw)}\n`, policyText: policy };
}

test("an honest proof built from throwaway keys verifies at every index of trees of size 1, 2, 3, 5, 8 and 13", () => {
  for (const size of [1, 2, 3, 5, 8, 13]) {
    for (let index = 0; index < size; index++) {
      const p = honestProof(size, index);
      const report = V.verifySigsumProof({ messageSha256: p.message, proofText: p.proofText, submitterKeysText: p.submitterKeysText, policyText: p.policyText });
      assert.deepEqual(failing(report), [], `size ${size} index ${index}: ${JSON.stringify(report.checks)}`);
    }
  }
});

test("on an honest proof, a sibling swapped for another node and a path one node short are both refused", () => {
  const p = honestProof(13, 6);
  const nodes = p.proofText.match(/^node_hash=.*$/gm);
  const swapped = p.proofText.replace(`${nodes[0]}\n${nodes[1]}`, `${nodes[1]}\n${nodes[0]}`);
  const short = p.proofText.replace(`${nodes.at(-1)}\n`, "");
  for (const text of [swapped, short]) {
    assert.deepEqual(failing(V.verifySigsumProof({ ...p, messageSha256: p.message, proofText: text })), ["inclusion.proof"]);
  }
});

test("policy grammar: nested groups, any/all, and refusals for unknown names, reused members and a missing quorum", () => {
  const [a, b, c] = [keypair(), keypair(), keypair()].map((k) => k.raw.toString("hex"));
  const ok = V.parsePolicy(`log ${a}\nwitness x ${a}\nwitness y ${b}\nwitness z ${c}\ngroup inner any y z\ngroup outer all x inner\nquorum outer\n`);
  assert.equal(ok.witnesses.size, 3);
  assert.throws(() => V.parsePolicy(`log ${a}\nquorum nobody\n`), /undefined name/);
  assert.throws(() => V.parsePolicy(`witness x ${a}\ngroup g1 1 x\ngroup g2 1 x\nquorum g2\n`), /already a member/);
  assert.throws(() => V.parsePolicy(`log ${a}\n`), /no quorum/);
  assert.throws(() => V.parsePolicy(`witness x ${a}\ngroup g 2 x\nquorum g\n`), /threshold out of range/);
});

// ── The lock, the fixtures and the acquire script agree ─────────────────────────────────────────────────────────

test("the dependency lock pins exactly the fixtures it names, and the policy/key hashes it records are recomputable", () => {
  assert.equal(sha256(readFileSync(fx("age-v1.3.2-linux-arm64.tar.gz.proof"))).toString("hex"), AGE.upstream.proof.sha256);
  assert.equal(readFileSync(fx("age-v1.3.2-linux-arm64.tar.gz.proof")).length, AGE.upstream.proof.size);
  assert.equal(sha256(readFileSync(fx("age-sigsum-key.pub"))).toString("hex"), AGE.sigsum.submitterKeys.fileSha256);
  assert.equal(sha256(readFileSync(fx("sigsum-generic-2025-1.builtin-policy"))).toString("hex"), AGE.sigsum.policy.sha256);
  const policy = V.parsePolicy(POLICY);
  for (const log of AGE.sigsum.policy.logs) assert.ok(policy.logs.has(sha256(Buffer.from(log.publicKey, "hex")).toString("hex")));
  for (const w of AGE.sigsum.policy.witnesses) {
    assert.equal(sha256(Buffer.from(w.publicKey, "hex")).toString("hex"), w.keyHash);
    assert.equal(policy.witnesses.get(w.keyHash).name, w.name);
  }
  assert.equal(sha256(Buffer.from(AGE.sigsum.policy.logs[1].publicKey, "hex")).toString("hex"), AGE.sigsum.policy.logs[1].keyHash);
  const lines = KEYS.trim().split("\n");
  AGE.sigsum.submitterKeys.keys.forEach((k, i) => {
    assert.equal(lines[i], k.openssh);
    const blob = Buffer.from(k.openssh.split(" ")[1], "base64");
    assert.equal(`SHA256:${sha256(blob).toString("base64").replace(/=+$/, "")}`, k.fingerprint);
  });
  const signer = AGE.sigsum.submitterKeys.keys[1];
  assert.equal(sha256(Buffer.from(signer.publicKey, "hex")).toString("hex"), signer.sigsumKeyHash);
});

test("the dependency lock carries no host path or user name", () => {
  const text = readFileSync(path.join(repo, "scripts/riemann/dependency-lock.json"), "utf8");
  assert.doesNotMatch(text, /\/home\/|\/Users\/|\/root\//);
  for (const file of Object.values(AGE.executables)) assert.match(file.path, /^age\/v1\.3\.2\/dist\/[a-z-]+$/);
  assert.equal(AGE.providerDir, "age/v1.3.2");
});

function runAcquire(args, home) {
  return spawnSync("bash", [ACQUIRE, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: home, ZB_NODE: process.execPath, LC_ALL: "C" },
  });
}

test("acquire-age.sh embeds the same trust texts as the fixtures, byte for byte", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "zb-sigsum-trust-"));
  try {
    const r = runAcquire(["--emit-trust", dir], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(dir).sort(), ["age-sigsum-key.pub", "sigsum-generic-2025-1.builtin-policy"]);
    assert.ok(readFileSync(path.join(dir, "age-sigsum-key.pub")).equals(readFileSync(fx("age-sigsum-key.pub"))));
    assert.ok(readFileSync(path.join(dir, "sigsum-generic-2025-1.builtin-policy")).equals(readFileSync(fx("sigsum-generic-2025-1.builtin-policy"))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("acquire-age.sh refuses a wrong-size and a same-size-wrong-bytes archive before extracting anything", () => {
  for (const [name, size, message] of [["short", 1024, /archive size 1024 != 17771923/], ["same-size", AGE.upstream.archive.size, /archive SHA-256 does not match the pin/]]) {
    const home = mkdtempSync(path.join(tmpdir(), `zb-age-acquire-${name}-`));
    try {
      const pdir = path.join(home, ".local/share/zerobandwidth/riemann-providers/age/v1.3.2");
      mkdirSync(path.join(pdir, "download"), { recursive: true, mode: 0o700 });
      const archive = path.join(pdir, "download/age-v1.3.2-linux-arm64.tar.gz");
      writeFileSync(archive, Buffer.alloc(0));
      spawnSync("truncate", ["-s", String(size), archive]);
      copyFileSync(fx("age-v1.3.2-linux-arm64.tar.gz.proof"), path.join(pdir, "download/age-v1.3.2-linux-arm64.tar.gz.proof"));
      const r = runAcquire([], home);
      assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, message);
      for (const leftover of ["dist", "bin-tmp", "provider.json", "trust"]) assert.equal(existsSync(path.join(pdir, leftover)), false, `${name}: ${leftover}`);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});

test("acquire-age.sh --verify on a host without the provider refuses and creates nothing", () => {
  const home = mkdtempSync(path.join(tmpdir(), "zb-age-verify-"));
  try {
    const r = runAcquire(["--verify"], home);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /not installed/);
    assert.equal(existsSync(path.join(home, ".local")), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
