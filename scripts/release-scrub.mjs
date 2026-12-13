/**
 * Content scrub for a public release candidate: private machine identity,
 * credentials and excluded owner wording, found in the BYTES of the files a
 * release would publish. The release-tree policy classifies paths only; this
 * module is what notices a home folder, a LAN address or a token inside an
 * included file.
 *
 * Rules live in `docs/public-release-scrub.json`. Private names are recorded
 * there only as SHA-256 digests of the lowercase word, so the configuration can
 * ship without naming what it guards against. Every exemption is exact: a
 * path, a 1-based line, the rule, and the SHA-256 of the whole file, so an
 * exemption lapses the moment the file changes.
 *
 * Nothing here reads licence files, and nothing here runs during development
 * except the documentation guard in tests/public-script-safety.test.mjs.
 */

import { createHash } from "node:crypto";
import { posix as posixPath } from "node:path";

export const SCRUB_SCHEMA = "zerobandwidth-public-release-scrub/v1";

/**
 * Machine-private remote-compute residue. Shipped scripts and configuration are
 * held to it by tests/public-script-safety.test.mjs; the release scrub applies
 * the same patterns to every file a candidate would publish.
 */
/* A four-part package version is not an address: pip writes it after "==", a uv/TOML lock as `version = "…"`, and a
   wheel file name after "<name>-" (nvidia-curand 10.4.x, 2026-12-02). An address after "://", "@", "=" or a space is
   still found. */
export const FORBIDDEN_MACHINE_PRIVATE_RESIDUE = [
  {
    label: "RFC1918 LAN address",
    pattern:
      /(?<!==)(?<!version = ")(?<![A-Za-z]-)(?<![\d.])(?:10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.(?:\d{1,3}\.)\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.(?:\d{1,3}\.)\d{1,3})\b/,
  },
  {
    label: "disabled SSH host-key verification",
    pattern: /\bStrictHostKeyChecking\s*(?:=|\s)\s*no\b/i,
  },
  {
    label: "discarded SSH known-hosts database",
    pattern: /\bUserKnownHostsFile\s*(?:=|\s)\s*\/dev\/null\b/i,
  },
  {
    label: "machine-specific SSH identity path",
    pattern: /\.ssh\/(?:id_[A-Za-z0-9._-]+|[^/\s"']+\.(?:pem|key))\b/,
  },
  {
    label: "hard-coded remote login target",
    pattern: /(?:^|\n)\s*[A-Z][A-Z0-9_]*(?:HOST|TARGET|DESTINATION)\s*=\s*["'][A-Za-z_][A-Za-z0-9._-]*@/,
  },
];

const RESIDUE_RULE_IDS = new Map([
  ["RFC1918 LAN address", "private-lan-address"],
  ["disabled SSH host-key verification", "ssh-host-key-bypass"],
  ["discarded SSH known-hosts database", "ssh-known-hosts-discard"],
  ["machine-specific SSH identity path", "ssh-identity-path"],
  ["hard-coded remote login target", "remote-login-target"],
]);

const SEVERITIES = new Set(["block", "report"]);
/**
 * false-positive  not private at all (a fixture address, a placeholder token);
 * owner-approved  the owner chose to publish it;
 * pending-owner   cannot change here (hash-pinned evidence, a recorded result,
 *                 a guard that must name what it guards): exempt from the
 *                 development guard, but it blocks a release until the owner
 *                 decides (`decision`).
 */
const DISPOSITIONS = new Set(["false-positive", "pending-owner", "owner-approved"]);
const HEX64 = /^[a-f0-9]{64}$/u;

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The digest a private word is recorded under: SHA-256 of its lowercase UTF-8 bytes. */
export function privateWordDigest(word) {
  return sha256Hex(Buffer.from(String(word).toLowerCase(), "utf8"));
}

// A candidate repeats the same words millions of times; hash each spelling once.
const WORD_DIGESTS = new Map();
function cachedWordDigest(word) {
  let digest = WORD_DIGESTS.get(word);
  if (digest === undefined) {
    if (WORD_DIGESTS.size >= 500_000) WORD_DIGESTS.clear();
    digest = privateWordDigest(word);
    WORD_DIGESTS.set(word, digest);
  }
  return digest;
}

function requireString(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${label} must be a non-empty string.`);
  return value;
}

function compile(source, flags, label) {
  try {
    return new RegExp(source, flags.includes("g") ? flags : `${flags}g`);
  } catch (error) {
    throw new Error(`${label} is not a valid pattern: ${error.message}`);
  }
}

/**
 * Validate and compile `docs/public-release-scrub.json`. Throws on anything
 * malformed, because a scrub that silently skips a rule fails open.
 */
export function loadScrubConfig(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Scrub configuration must be a JSON object.");
  if (source.schema !== SCRUB_SCHEMA) throw new Error(`Scrub configuration schema must be ${SCRUB_SCHEMA}.`);
  const placeholderUsers = new Set((source.placeholderUsers ?? []).map((name, index) => requireString(name, `placeholderUsers[${index}]`).toLowerCase()));
  if (!Array.isArray(source.rules) || source.rules.length === 0) throw new Error("Scrub configuration requires rules.");
  const ids = new Set();
  const rules = source.rules.map((rule, index) => {
    const label = `rules[${index}]`;
    if (!rule || typeof rule !== "object") throw new Error(`${label} must be an object.`);
    const id = requireString(rule.id, `${label}.id`);
    if (ids.has(id)) throw new Error(`Scrub rule ${id} is duplicated.`);
    ids.add(id);
    if (!SEVERITIES.has(rule.severity)) throw new Error(`Scrub rule ${id} severity must be block or report.`);
    requireString(rule.why, `Scrub rule ${id} why`);
    const kinds = ["pattern", "residue", "privateWords"].filter((key) => rule[key] !== undefined);
    if (kinds.length !== 1) throw new Error(`Scrub rule ${id} must define exactly one of pattern, residue or privateWords.`);
    // A rule whose findings wait on an owner decision (e.g. D6, the owner's own
    // words) still blocks a release, reported as pending rather than failed.
    if (rule.pendingDecision !== undefined) requireString(rule.pendingDecision, `Scrub rule ${id} pendingDecision`);
    const compiled = { id, severity: rule.severity, why: rule.why, kind: kinds[0], pendingDecision: rule.pendingDecision ?? null };
    if (kinds[0] === "pattern") {
      compiled.regex = compile(requireString(rule.pattern, `Scrub rule ${id} pattern`), typeof rule.flags === "string" ? rule.flags : "", `Scrub rule ${id}`);
      compiled.placeholderGroup = rule.placeholderGroup === undefined ? null : rule.placeholderGroup;
      if (compiled.placeholderGroup !== null && (!Number.isInteger(compiled.placeholderGroup) || compiled.placeholderGroup < 1)) {
        throw new Error(`Scrub rule ${id} placeholderGroup must be a positive capture-group index.`);
      }
    } else if (kinds[0] === "residue") {
      const residue = FORBIDDEN_MACHINE_PRIVATE_RESIDUE.find((entry) => entry.label === rule.residue);
      if (!residue || RESIDUE_RULE_IDS.get(residue.label) === undefined) throw new Error(`Scrub rule ${id} names unknown residue ${String(rule.residue)}.`);
      compiled.regex = new RegExp(residue.pattern.source, residue.pattern.flags.includes("g") ? residue.pattern.flags : `${residue.pattern.flags}g`);
      compiled.placeholderGroup = null;
    } else {
      if (!Array.isArray(rule.privateWords) || rule.privateWords.length === 0) throw new Error(`Scrub rule ${id} privateWords must be a non-empty array.`);
      compiled.words = new Map(rule.privateWords.map((word, wordIndex) => {
        const digest = requireString(word.sha256, `Scrub rule ${id} privateWords[${wordIndex}].sha256`);
        if (!HEX64.test(digest)) throw new Error(`Scrub rule ${id} privateWords[${wordIndex}].sha256 must be 64 lowercase hex.`);
        return [digest, requireString(word.label, `Scrub rule ${id} privateWords[${wordIndex}].label`)];
      }));
    }
    return compiled;
  });
  const allowlist = (source.allowlist ?? []).map((entry, index) => {
    const label = `allowlist[${index}]`;
    const path = requireString(entry.path, `${label}.path`);
    if (!Number.isInteger(entry.line) || entry.line < 1) throw new Error(`${label}.line must be a 1-based line number.`);
    if (!HEX64.test(entry.sha256 ?? "")) throw new Error(`${label}.sha256 must be the file's 64-hex SHA-256.`);
    if (!ids.has(entry.rule)) throw new Error(`${label}.rule names unknown scrub rule ${String(entry.rule)}.`);
    if (!DISPOSITIONS.has(entry.disposition)) throw new Error(`${label}.disposition must be one of ${[...DISPOSITIONS].join(", ")}.`);
    requireString(entry.reason, `${label}.reason`);
    if (entry.disposition !== "false-positive") requireString(entry.decision, `${label}.decision`);
    return { path, line: entry.line, sha256: entry.sha256, rule: entry.rule, disposition: entry.disposition, reason: entry.reason, decision: entry.decision ?? null };
  });
  const keys = new Set();
  for (const entry of allowlist) {
    const key = `${entry.path}\0${entry.line}\0${entry.rule}`;
    if (keys.has(key)) throw new Error(`Allowlist entry ${entry.path}:${entry.line} ${entry.rule} is duplicated.`);
    keys.add(key);
  }
  return { rules, allowlist, placeholderUsers };
}

function lineStarts(text) {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
  return starts;
}

function lineOf(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle; else high = middle - 1;
  }
  return low + 1;
}

/**
 * Media, archive, tensor and database formats: the only files the scrub may
 * leave unread, and only when their bytes really are binary.
 */
const BINARY_FORMAT_EXTENSIONS = new Set([
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".ico", ".bmp", ".tif", ".tiff", ".heic", ".avif",
  ".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".mp4", ".mkv", ".mov", ".webm", ".avi", ".h264",
  ".bin", ".safetensors", ".ckpt", ".pt", ".pth", ".gguf", ".onnx", ".pkl", ".npy", ".npz", ".h5", ".tflite",
  ".gz", ".tgz", ".zip", ".tar", ".xz", ".zst", ".7z", ".pdf", ".woff", ".woff2", ".ttf", ".otf",
  ".db", ".sqlite", ".sqlite3",
]);

/**
 * True when a file is read as text. Anything that is not a binary format is
 * read even when it holds a NUL byte: a TypeScript source can carry a literal
 * NUL in a regular expression (lib/projects/project-song.ts does), and skipping
 * it would publish the whole file unread. A binary format is read when its
 * first 8 KiB hold no NUL.
 */
export function isTextual(bytes, repositoryPath = null) {
  if (repositoryPath !== null && !BINARY_FORMAT_EXTENSIONS.has(posixPath.extname(repositoryPath).toLowerCase())) return true;
  return !bytes.subarray(0, 8192).includes(0);
}

/**
 * Every rule hit in one file, as `{ path, line, rule, severity }`, one per
 * (line, rule). Hits never carry the matched text: a report must not republish
 * what the scrub found. Binary media, archive and tensor files are not scanned
 * here; the builder's structural checks own them.
 */
export function scanBytes(path, bytes, config, { ruleIds = null } = {}) {
  if (!isTextual(bytes, path)) return [];
  const text = bytes.toString("utf8");
  const starts = lineStarts(text);
  const seen = new Set();
  const hits = [];
  const record = (offset, rule) => {
    // A pattern may open on the newline before its line; report the line it names.
    while (offset < text.length && (text[offset] === "\n" || text[offset] === "\r" || text[offset] === " " || text[offset] === "\t")) offset += 1;
    const line = lineOf(starts, offset);
    const key = `${line}\0${rule.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ path, line, rule: rule.id, severity: rule.severity, pendingDecision: rule.pendingDecision });
  };
  for (const rule of config.rules) {
    if (ruleIds && !ruleIds.has(rule.id)) continue;
    if (rule.kind === "privateWords") {
      for (const match of text.matchAll(/[A-Za-z0-9]+/gu)) {
        if (rule.words.has(cachedWordDigest(match[0]))) record(match.index, rule);
      }
      continue;
    }
    rule.regex.lastIndex = 0;
    for (const match of text.matchAll(rule.regex)) {
      if (rule.placeholderGroup !== null) {
        const captured = match[rule.placeholderGroup];
        if (captured !== undefined && config.placeholderUsers.has(captured.toLowerCase())) continue;
      }
      record(match.index, rule);
    }
  }
  return hits.sort((left, right) => left.line - right.line || left.rule.localeCompare(right.rule, "en"));
}

/**
 * Split hits by the exact allowlist. `fileSha256` maps each scanned path to the
 * SHA-256 of its bytes. An entry applies only while the file still has those
 * exact bytes and still produces that rule's hit on that line; otherwise it is
 * returned as stale, and a stale exemption is a failure, never a pass.
 *
 * `scannedPaths` and `ruleIds` limit staleness to the files and rules actually
 * scanned, so a guard that scans only documentation for machine identity does
 * not report the entries for code or for other rules.
 */
export function applyAllowlist(hits, config, fileSha256, { scannedPaths = null, ruleIds = null } = {}) {
  const used = new Set();
  const byKey = new Map(config.allowlist.map((entry) => [`${entry.path}\0${entry.line}\0${entry.rule}`, entry]));
  const unexempted = [];
  const exempted = [];
  for (const hit of hits) {
    const entry = byKey.get(`${hit.path}\0${hit.line}\0${hit.rule}`);
    if (entry && fileSha256.get(hit.path) === entry.sha256) {
      used.add(entry);
      exempted.push({ ...hit, disposition: entry.disposition, decision: entry.decision, reason: entry.reason });
    } else {
      unexempted.push(hit);
    }
  }
  const stale = config.allowlist
    .filter((entry) => !used.has(entry)
      && (scannedPaths === null || scannedPaths.has(entry.path))
      && (ruleIds === null || ruleIds.has(entry.rule)))
    .map((entry) => ({
      path: entry.path,
      line: entry.line,
      rule: entry.rule,
      why: !fileSha256.has(entry.path)
        ? "the file is not in the scanned tree"
        : fileSha256.get(entry.path) !== entry.sha256
          ? "the file's bytes changed since the entry was recorded"
          : "the rule no longer matches that line",
    }));
  return { unexempted, exempted, stale };
}
