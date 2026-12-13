#!/usr/bin/env node
/**
 * SIGSUM PROOF VERIFIER (Riemann P05-T01, 2026-12-01): a pure Node implementation (node:crypto Ed25519 + SHA-256, no
 * dependency, no network) of the offline verification of a Sigsum proof, written from the published texts so that an
 * upstream provider (age v1.3.2) can be checked without installing Go or sigsum-go.
 *
 * Sources it follows (read 2026-12-01; the exact URLs and commits are recorded in scripts/riemann/dependency-lock.json):
 *  [PROOF]  sigsum-go v0.13.1 doc/sigsum-proof.md — "Ascii representation" (the proof format) and "Verifying a proof"
 *           (steps 1-6). v0.13.1 is the version age's SIGSUM.md tells verifiers to install.
 *  [LOG]    sigsum project documentation log.md (Sigsum Log Server Protocol, v1) — §2.1 Cryptography, §2.2.1
 *           Request-Response Format, §2.2.2 Merkle Tree Head, §2.2.3 Cosignatures, §2.2.4 Merkle Tree Leaf,
 *           §3.1 get-tree-head, §3.2 get-inclusion-proof.
 *  [POLICY] sigsum-go v0.13.1 pkg/policy/config.go (policy file grammar) and builder.go/policy.go (quorum semantics).
 *  [RFC9162] RFC 9162 §2.1.3.2 (inclusion verification; the same hashing as RFC 6962 §2.1, which [LOG] §2.1 names).
 *
 * Usage:
 *   node sigsum-verify.mjs --proof <file.proof> --keys <submitter-keys.pub> --policy <policy-file>
 *                          (--file <path> | --sha256 <64 hex>) [--policy-name <label>]
 * The message is H(file) per [PROOF] "Verifying a proof": `message = H(file)`, so only the file's SHA-256 is needed.
 * Prints a JSON report naming every check; exit 0 only when every check passes, 1 when any check fails, 2 on a usage or
 * input-reading error.
 */
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HASH_SIZE = 32;
const SIG_SIZE = 64;
const MAX_INT = (1n << 63n) - 1n; // [LOG] §2.2.1: integers above 2^63 - 1 are not allowed.
const PROOF_PATH_LIMIT = 63; // sigsum-go pkg/types/proof.go proofSizeLimit.
const LEAF_NAMESPACE = "sigsum.org/v1/tree-leaf"; // [LOG] §2.2.4
const CHECKPOINT_PREFIX = "sigsum.org/v1/tree/"; // [LOG] §2.2.2
const COSIGNATURE_NAMESPACE = "cosignature/v1"; // [LOG] §2.2.3

export const CHECK_IDS = Object.freeze([
  "proof.parse",
  "message.checksum",
  "leaf.keyhash",
  "log.keyhash",
  "leaf.signature",
  "treehead.signature",
  "cosignature.quorum",
  "inclusion.proof",
]);

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest();
}

/** [LOG] §2.2.1: hex is not case-sensitive on the wire; the length must be exact. */
function decodeHex(text, size, what) {
  if (typeof text !== "string" || text.length !== size * 2 || !/^[0-9a-fA-F]+$/.test(text)) {
    throw new Error(`${what}: expected ${size * 2} hex digits`);
  }
  return Buffer.from(text, "hex");
}

/** [LOG] §2.2.1: integers are `0|[1-9][0-9]*`, at most 2^63 - 1. */
function decodeInt(text, what) {
  if (typeof text !== "string" || !/^(0|[1-9][0-9]*)$/.test(text)) throw new Error(`${what}: not a canonical decimal`);
  const value = BigInt(text);
  if (value > MAX_INT) throw new Error(`${what}: exceeds 2^63 - 1`);
  return value;
}

/**
 * Line reader matching sigsum-go pkg/ascii/line.go: lines end in "\n", CR is NOT stripped, and a final line without a
 * terminating newline is an error.
 */
function splitLines(text) {
  if (text.length === 0) return [];
  if (!text.endsWith("\n")) throw new Error("final line is not newline-terminated");
  return text.slice(0, -1).split("\n");
}

/** [LOG] §2.2.1: `Key=Value`; everything before the first "=" is the key, and keys appear in the specified order. */
function keyValue(line, name) {
  if (line === undefined) throw new Error(`expected ${name}=..., got end of input`);
  if (line === "") throw new Error(`expected ${name}=..., got an empty line`);
  const at = line.indexOf("=");
  if (at < 0) throw new Error(`invalid input line (no "=")`);
  const key = line.slice(0, at);
  if (key !== name) throw new Error(`expected key ${name}, got ${JSON.stringify(key)}`);
  return line.slice(at + 1);
}

function values(line, name, count) {
  const parts = keyValue(line, name).split(" ");
  if (parts.length !== count) throw new Error(`${name}: expected ${count} space-separated values, got ${parts.length}`);
  return parts;
}

/**
 * Parses a version-2 Sigsum proof, [PROOF] "Ascii representation":
 *   version=2 / log=KEYHASH / leaf=KEYHASH SIGNATURE / (empty) / size / root_hash / signature / cosignature=... /
 *   (empty) / leaf_index / node_hash=...   — the last part omitted when size <= 1; size = 0 is always invalid.
 * Version 1 (which carried a short checksum) is refused: this verifier implements only the current format.
 */
export function parseProof(text) {
  const lines = splitLines(text);
  let i = 0;
  const next = () => lines[i++];
  const version = decodeInt(keyValue(next(), "version"), "version");
  if (version !== 2n) throw new Error(`unsupported proof version ${version} (this verifier implements version 2)`);
  const logKeyHash = decodeHex(keyValue(next(), "log"), HASH_SIZE, "log key hash");
  const [leafKeyHashHex, leafSigHex] = values(next(), "leaf", 2);
  const leaf = {
    keyHash: decodeHex(leafKeyHashHex, HASH_SIZE, "leaf key hash"),
    signature: decodeHex(leafSigHex, SIG_SIZE, "leaf signature"),
  };
  if (next() !== "") throw new Error("expected an empty line after the leaf");
  // [LOG] §3.1 get-tree-head output: size, root_hash, signature, cosignature repeated zero or more times.
  const size = decodeInt(keyValue(next(), "size"), "size");
  const rootHash = decodeHex(keyValue(next(), "root_hash"), HASH_SIZE, "root hash");
  const treeSignature = decodeHex(keyValue(next(), "signature"), SIG_SIZE, "tree head signature");
  const cosignatures = [];
  const seen = new Set();
  let endedByEmptyLine = false;
  while (i < lines.length) {
    const line = next();
    if (line === "") {
      endedByEmptyLine = true;
      break;
    }
    const [kh, ts, sig] = values(line, "cosignature", 3);
    const keyHash = decodeHex(kh, HASH_SIZE, "cosignature key hash");
    const hex = keyHash.toString("hex");
    // [LOG] §3.1: "The cosignature lines must carry *distinct* key hashes, no duplicates."
    if (seen.has(hex)) throw new Error("duplicate cosignature key hash");
    seen.add(hex);
    cosignatures.push({ keyHash, timestamp: decodeInt(ts, "cosignature timestamp"), signature: decodeHex(sig, SIG_SIZE, "cosignature") });
  }
  if (size === 0n) throw new Error("invalid tree: empty (size = 0 is always invalid)");
  let leafIndex = 0n;
  const path = [];
  if (size === 1n) {
    // [PROOF]: for size = 1, leaf_index = 0 is implied and there is no inclusion path; the last part is omitted.
    if (endedByEmptyLine || i !== lines.length) throw new Error("unexpected data after a size-1 tree head");
  } else {
    if (!endedByEmptyLine) throw new Error("missing inclusion proof part");
    // [LOG] §3.2 get-inclusion-proof output: leaf_index, then node_hash repeated one or more times.
    leafIndex = decodeInt(keyValue(next(), "leaf_index"), "leaf_index");
    while (i < lines.length) {
      if (path.length >= PROOF_PATH_LIMIT) throw new Error("too many node hashes");
      path.push(decodeHex(keyValue(next(), "node_hash"), HASH_SIZE, "node hash"));
    }
    if (path.length === 0) throw new Error("invalid path, empty");
  }
  return { version: 2, logKeyHash, leaf, treeHead: { size, rootHash, signature: treeSignature, cosignatures }, inclusion: { leafIndex, path } };
}

/**
 * Policy file grammar, [POLICY] config.go:
 *   log <pubkey-hex> [<url>] / witness <name> <pubkey-hex> [<url>] / group <name> <k|any|all> <member>... / quorum <name>
 * "#" starts a comment line; fields are separated by space or TAB; "none" names the empty group.
 */
export function parsePolicy(text) {
  const logs = new Map();
  const witnesses = new Map();
  const names = new Map([["none", { kind: "group", k: 0, members: [] }]]);
  const used = new Map();
  let quorum = null;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  lines.forEach((line, index) => {
    const lineno = index + 1;
    const raw = line.endsWith("\r") ? line.slice(0, -1) : line; // bufio.ScanLines drops one trailing CR
    for (const ch of raw) {
      const c = ch.codePointAt(0);
      if (!(c >= 0x80 || c === 0x09 || (c >= 0x20 && c < 0x7f))) throw new Error(`policy line ${lineno}: invalid control character`);
    }
    const fields = raw.split(/[ \t]+/).filter(Boolean);
    if (fields.length === 0 || fields[0].startsWith("#")) return;
    const [keyword, ...args] = fields;
    const fail = (msg) => {
      throw new Error(`policy line ${lineno}: ${msg}`);
    };
    if (keyword === "log") {
      if (args.length < 1 || args.length > 2) fail("log needs a public key and an optional url");
      const key = decodeHex(args[0], HASH_SIZE, "log public key");
      const hash = sha256(key).toString("hex");
      if (logs.has(hash)) fail("duplicate log");
      logs.set(hash, { publicKey: key, url: args[1] ?? "" });
    } else if (keyword === "witness") {
      if (args.length < 2 || args.length > 3) fail("witness needs a name, a public key and an optional url");
      const [name, keyHex, url] = args;
      if (names.has(name)) fail(`duplicate name ${JSON.stringify(name)}`);
      const key = decodeHex(keyHex, HASH_SIZE, "witness public key");
      const hash = sha256(key).toString("hex");
      if (witnesses.has(hash)) fail("duplicate witness");
      witnesses.set(hash, { name, publicKey: key, url: url ?? "" });
      names.set(name, { kind: "witness", keyHash: hash });
    } else if (keyword === "group") {
      if (args.length < 3) fail("group needs a name, a threshold and at least one member");
      const [name, threshold, ...members] = args;
      if (names.has(name)) fail(`duplicate name ${JSON.stringify(name)}`);
      let k;
      if (threshold === "any") k = 1;
      else if (threshold === "all") k = members.length;
      else if (/^[0-9]+$/.test(threshold)) k = Number(threshold);
      else fail("threshold is not a number");
      if (k < 1 || k > members.length) fail("threshold out of range");
      const resolved = members.map((member) => {
        if (used.has(member)) fail(`${JSON.stringify(member)} is already a member of ${JSON.stringify(used.get(member))}`);
        if (!names.has(member)) fail(`undefined name ${JSON.stringify(member)}`);
        used.set(member, name);
        return names.get(member);
      });
      names.set(name, { kind: "group", k, members: resolved });
    } else if (keyword === "quorum") {
      if (args.length !== 1) fail("quorum needs exactly one name");
      if (quorum) fail("quorum can only be set once");
      if (!names.has(args[0])) fail(`undefined name ${JSON.stringify(args[0])}`);
      quorum = names.get(args[0]);
    } else {
      fail(`unknown keyword ${JSON.stringify(keyword)}`);
    }
  });
  if (!quorum) throw new Error("policy: no quorum defined");
  return { logs, witnesses, quorum };
}

/** [POLICY] builder.go: a witness is a quorum when its cosignature verified; a group when >= k members are. */
function isQuorum(node, verified) {
  if (node.kind === "witness") return verified.has(node.keyHash);
  return node.members.filter((member) => isQuorum(member, verified)).length >= node.k;
}

/**
 * Submitter key file: OpenSSH single-line ed25519 public keys, one per line; "#" lines and empty lines skipped
 * (sigsum-go pkg/key/key.go, internal/ssh/public.go). An optional leading `sigsum-policy="name"` option is read.
 * The blob must be exactly string("ssh-ed25519") || string(32-byte key).
 */
export function parseSubmitterKeys(text) {
  const keys = new Map();
  const lineOf = new Map();
  const policyNames = [];
  const prefix = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32])]);
  text.split("\n").forEach((line, index) => {
    if (line === "" || line.startsWith("#")) return;
    let fields = line.split(/[ \t]+/).filter(Boolean);
    if (fields.length < 2) throw new Error(`key line ${index + 1}: splitting failed`);
    let policyName = "";
    const option = /^sigsum-policy="([^"'\\ \n]+)"$/.exec(fields[0]);
    if (fields[0].startsWith("sigsum-policy=")) {
      if (!option) throw new Error(`key line ${index + 1}: malformed sigsum-policy option`);
      policyName = option[1];
      fields = fields.slice(1);
    }
    if (fields[0] !== "ssh-ed25519") throw new Error(`key line ${index + 1}: unsupported key type`);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(fields[1] ?? "")) throw new Error(`key line ${index + 1}: invalid base64`);
    const blob = Buffer.from(fields[1], "base64");
    if (blob.length !== prefix.length + 32 || !blob.subarray(0, prefix.length).equals(prefix)) {
      throw new Error(`key line ${index + 1}: not an ed25519 public key blob`);
    }
    const key = blob.subarray(prefix.length);
    const hash = sha256(key).toString("hex");
    if (keys.has(hash)) throw new Error(`key line ${index + 1}: duplicate public key`);
    keys.set(hash, key);
    lineOf.set(hash, index + 1);
    policyNames.push(policyName);
  });
  if (keys.size === 0) throw new Error("no public keys found");
  return { keys, lineOf, policyNames };
}

function ed25519Verify(publicKey, message, signature) {
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey.toString("base64url") }, format: "jwk" });
    return edVerify(null, message, key, signature);
  } catch {
    return false;
  }
}

/** [LOG] §2.2.2: three newline-terminated lines: origin + lowercase hex key hash, decimal size, base64 root hash. */
export function checkpointBody(logKeyHash, size, rootHash) {
  return `${CHECKPOINT_PREFIX}${logKeyHash.toString("hex")}\n${size.toString(10)}\n${rootHash.toString("base64")}\n`;
}

/** [LOG] §2.2.3: "cosignature/v1", "time <decimal>", then the same three lines the log signs. */
export function cosignedBody(logKeyHash, size, rootHash, timestamp) {
  return `${COSIGNATURE_NAMESPACE}\ntime ${timestamp.toString(10)}\n${checkpointBody(logKeyHash, size, rootHash)}`;
}

/** [LOG] §2.1 + §2.2.4: namespace, one NUL, then the 32-byte checksum — 56 octets signed directly. */
export function leafSignedData(checksum) {
  return Buffer.concat([Buffer.from(LEAF_NAMESPACE), Buffer.from([0]), checksum]);
}

/** [LOG] §2.2.4 tree_leaf = checksum || signature || key_hash (128 bytes); §3.2 leaf hash = H(0x00 || tree_leaf). */
export function leafHash(checksum, signature, keyHash) {
  return sha256(Buffer.concat([Buffer.from([0]), checksum, signature, keyHash]));
}

/** RFC 6962 §2.1 interior node: H(0x01 || left || right). */
export function interiorHash(left, right) {
  return sha256(Buffer.concat([Buffer.from([1]), left, right]));
}

function bitLength(n) {
  return n === 0n ? 0 : n.toString(2).length;
}

function popCount(n) {
  return [...n.toString(2)].filter((b) => b === "1").length;
}

/**
 * [RFC9162] §2.1.3.2, in the iterative form sigsum-go pkg/merkle/verify.go uses. The path length must be exactly the
 * one the (index, size) pair determines; a longer or shorter path is malformed, not "close enough".
 */
export function verifyInclusion(leaf, index, size, root, path) {
  if (index >= size) return { ok: false, detail: "index out of range" };
  const k = bitLength(index ^ (size - 1n));
  const want = k + popCount(index >> BigInt(k));
  if (path.length !== want) return { ok: false, detail: `path length ${path.length}, should be ${want}` };
  let r = leaf;
  let fn = index;
  let p = 0;
  for (let sn = size - 1n; sn > 0n; fn >>= 1n, sn >>= 1n) {
    if (fn & 1n) r = interiorHash(path[p++], r); // node on path is the left sibling
    else if (fn < sn) r = interiorHash(r, path[p++]); // node on path is the right sibling
  }
  if (!r.equals(root)) return { ok: false, detail: "root mismatch" };
  return { ok: true, detail: `leaf ${index} included in tree of size ${size}` };
}

/**
 * Runs every check of [PROOF] "Verifying a proof", recording each by name. A check whose prerequisite failed is
 * recorded as failed with the reason, never as passed. Returns { ok, checks, proof }.
 */
export function verifySigsumProof({ messageSha256, proofText, submitterKeysText, policyText }) {
  const checks = new Map(CHECK_IDS.map((id) => [id, { id, ok: false, detail: "not reached" }]));
  const set = (id, ok, detail) => checks.set(id, { id, ok, detail });
  const report = (summary) => ({ ok: [...checks.values()].every((c) => c.ok), checks: [...checks.values()], proof: summary });

  let proof;
  let keys;
  let keyLines;
  let policy;
  try {
    proof = parseProof(proofText);
    ({ keys, lineOf: keyLines } = parseSubmitterKeys(submitterKeysText));
    policy = parsePolicy(policyText);
    if (!Buffer.isBuffer(messageSha256) || messageSha256.length !== HASH_SIZE) throw new Error("message must be 32 bytes (H(file))");
    set("proof.parse", true, "proof version 2, submitter keys and policy parsed");
  } catch (error) {
    set("proof.parse", false, String(error.message));
    return report(null);
  }
  const summary = {
    version: proof.version,
    logKeyHash: proof.logKeyHash.toString("hex"),
    leafKeyHash: proof.leaf.keyHash.toString("hex"),
    size: proof.treeHead.size.toString(),
    rootHash: proof.treeHead.rootHash.toString("hex"),
    leafIndex: proof.inclusion.leafIndex.toString(),
    pathLength: proof.inclusion.path.length,
    cosignatures: [],
  };

  // Step 1: checksum = H(message), where message = H(file).
  const checksum = sha256(messageSha256);
  set("message.checksum", true, `checksum H(H(file)) = ${checksum.toString("hex")}`);
  summary.checksum = checksum.toString("hex");

  // Step 2: bitwise equality of the leaf key hash with a submitter key's hash, and of the log key hash with a
  // recognised log's key hash.
  const submitterKey = keys.get(summary.leafKeyHash);
  set("leaf.keyhash", Boolean(submitterKey), submitterKey ? `leaf key hash = H(submitter public key on key-file line ${keyLines.get(summary.leafKeyHash)})` : "unknown leaf key hash: no submitter key matches");
  summary.submitterPublicKey = submitterKey ? submitterKey.toString("hex") : null;
  const log = policy.logs.get(summary.logKeyHash);
  set("log.keyhash", Boolean(log), log ? `log recognised by the policy${log.url ? ` (${log.url})` : ""}` : "unknown log: the policy names no log with this key hash");

  // Step 3: leaf signature over "sigsum.org/v1/tree-leaf" || 0x00 || checksum ([LOG] §2.2.4).
  if (submitterKey) {
    const ok = ed25519Verify(submitterKey, leafSignedData(checksum), proof.leaf.signature);
    set("leaf.signature", ok, ok ? "valid Ed25519 signature by the submitter over the namespaced checksum" : "leaf signature not valid");
  } else {
    set("leaf.signature", false, "not checked: no submitter key matches the leaf key hash");
  }

  // Step 4: the log's tree head signature over the checkpoint body ([LOG] §2.2.2).
  const { size, rootHash, signature, cosignatures } = proof.treeHead;
  if (log) {
    const ok = ed25519Verify(log.publicKey, Buffer.from(checkpointBody(proof.logKeyHash, size, rootHash)), signature);
    set("treehead.signature", ok, ok ? "valid Ed25519 log signature over the checkpoint" : "invalid log signature");
  } else {
    set("treehead.signature", false, "not checked: log not recognised by the policy");
  }

  // Step 5: every cosignature by a witness the policy knows ([LOG] §2.2.3), then the policy's quorum rule.
  const verified = new Set();
  let failed = 0;
  for (const cs of cosignatures) {
    const hex = cs.keyHash.toString("hex");
    const witness = policy.witnesses.get(hex);
    let valid = null;
    if (witness && log) {
      valid = ed25519Verify(witness.publicKey, Buffer.from(cosignedBody(proof.logKeyHash, size, rootHash, cs.timestamp)), cs.signature);
      if (valid) verified.add(hex);
      else failed++;
    }
    summary.cosignatures.push({ keyHash: hex, witness: witness?.name ?? null, timestamp: cs.timestamp.toString(), valid });
  }
  if (log) {
    const ok = isQuorum(policy.quorum, verified);
    set("cosignature.quorum", ok, `total ${cosignatures.length}, verified ${verified.size}, failed ${failed}; quorum ${ok ? "met" : "NOT met"}`);
  } else {
    set("cosignature.quorum", false, "not checked: log not recognised by the policy");
  }

  // Step 6: leaf_hash from checksum + leaf key hash + signature, then the inclusion proof; for size = 1, leaf = root.
  const leaf = leafHash(checksum, proof.leaf.signature, proof.leaf.keyHash);
  summary.leafHash = leaf.toString("hex");
  if (size === 1n) {
    const ok = leaf.equals(rootHash);
    set("inclusion.proof", ok, ok ? "size 1: leaf hash equals root hash" : "size 1: leaf hash differs from root hash");
  } else {
    const result = verifyInclusion(leaf, proof.inclusion.leafIndex, size, rootHash, proof.inclusion.path);
    set("inclusion.proof", result.ok, result.detail);
  }
  return report(summary);
}

async function hashFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest();
}

async function main(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!["--proof", "--keys", "--policy", "--file", "--sha256", "--policy-name"].includes(flag) || value === undefined) {
      process.stderr.write("usage: sigsum-verify.mjs --proof P --keys K --policy POL (--file F | --sha256 HEX) [--policy-name N]\n");
      return 2;
    }
    opts[flag.slice(2)] = value;
  }
  if (!opts.proof || !opts.keys || !opts.policy || Boolean(opts.file) === Boolean(opts.sha256)) {
    process.stderr.write("usage: sigsum-verify.mjs --proof P --keys K --policy POL (--file F | --sha256 HEX) [--policy-name N]\n");
    return 2;
  }
  let inputs;
  try {
    const proofBytes = readFileSync(opts.proof);
    const keyBytes = readFileSync(opts.keys);
    const policyBytes = readFileSync(opts.policy);
    const message = opts.file ? await hashFile(opts.file) : decodeHex(opts.sha256, HASH_SIZE, "--sha256");
    inputs = { proofBytes, keyBytes, policyBytes, message };
  } catch (error) {
    process.stderr.write(`sigsum-verify: cannot read inputs: ${error.message}\n`);
    return 2;
  }
  const result = verifySigsumProof({
    messageSha256: inputs.message,
    proofText: inputs.proofBytes.toString("latin1"),
    submitterKeysText: inputs.keyBytes.toString("latin1"),
    policyText: inputs.policyBytes.toString("utf8"),
  });
  const out = {
    tool: "zerobandwidth riemann sigsum-verify.mjs",
    spec: "sigsum-go v0.13.1 doc/sigsum-proof.md + Sigsum log.md v1",
    inputs: {
      messageSha256: inputs.message.toString("hex"),
      proofSha256: sha256(inputs.proofBytes).toString("hex"),
      submitterKeysSha256: sha256(inputs.keyBytes).toString("hex"),
      policySha256: sha256(inputs.policyBytes).toString("hex"),
      policyName: opts["policy-name"] ?? null,
    },
    ...result,
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main(process.argv.slice(2));
}
