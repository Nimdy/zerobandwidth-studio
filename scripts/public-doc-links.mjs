#!/usr/bin/env node

/**
 * Relative links in the Markdown a public candidate publishes, checked against
 * the paths that candidate holds.
 *
 * A public tree drops every path the release-tree policy rejects (the private
 * operating documents, the archive, the import records, ...). A published
 * document that still links one of them points a reader at a file their
 * installation does not have. This reads the policy through the same classifier
 * the builder and the verifier use (`scripts/release-tree-policy.mjs`), works
 * out what a candidate built from the tree would hold, at its published path
 * (a public replacement's source is published at its target, and its private
 * original is not), and reports every relative Markdown link, image or HTML
 * `href`/`src` in a published Markdown file whose target is not in it, and
 * every anchor (`#…`, within the document or into another published Markdown
 * file) that its target does not render as a heading or an explicit id.
 *
 * It runs on the private repository and equally on a candidate tree, where a
 * replacement's target is already the public file and its source is absent.
 *
 *   node scripts/public-doc-links.mjs [--root <git checkout>]
 *
 * Exit 0 with no output when every link resolves; exit 1 listing each one.
 * Read-only: it runs `git ls-files` and reads files, nothing else.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { explainPath, normalizePolicy } from "./release-tree-policy.mjs";

export const POLICY_PATH = "docs/public-release-tree-policy.json";

/**
 * The class of the community files the official repository writes and holds itself (README.md, SECURITY.md, ...).
 * A candidate leaves the development copies out, yet the published repository has those paths, so a link to one
 * resolves. Only a path every matching rule rejects as this class counts; any other rejection still dangles.
 */
export const OFFICIAL_COMMUNITY_CLASS = "official-repository-community-file";

/** True when the official repository, not the candidate, provides this path. */
export function officialRepositoryHolds(file, policy) {
  const result = explainPath(file, policy);
  return result.status === "rejected" && result.rejections.every((rejection) => rejection.classification === OFFICIAL_COMMUNITY_CLASS);
}

/**
 * Every path a candidate built from `tracked` would hold, mapped to the tracked
 * file whose bytes it publishes.
 */
export function publishedFiles(tracked, policy) {
  const trackedSet = new Set(tracked);
  const published = new Map();
  // A replacement whose source is in the tree publishes that source at its target, whatever order the files are in.
  for (const replacement of policy.replacements) {
    if (trackedSet.has(replacement.source)) published.set(replacement.target, replacement.source);
  }
  for (const file of tracked) {
    if (policy.replacements.some((replacement) => replacement.source === file)) continue;
    // The private original of a replacement published above: a candidate never carries it.
    if (published.has(file)) continue;
    // In a candidate tree the source is gone and a replacement's target IS the public file.
    if (policy.replacements.some((replacement) => replacement.target === file)) {
      published.set(file, file);
      continue;
    }
    if (explainPath(file, policy).status === "included") published.set(file, file);
  }
  return published;
}

/** The relative link targets in one Markdown text, with their 1-based lines. Fenced code and code spans are skipped. */
export function relativeLinks(markdown) {
  return markdownLinks(markdown).filter((link) => !link.href.startsWith("#"));
}

/**
 * The anchors GitHub renders for one Markdown text: each heading's slug (the rendered text, lowercased, without
 * punctuation, each space a hyphen; a repeated slug gets -1, -2, ...) and every explicit HTML `id` or `name`.
 * Fenced code is skipped.
 */
export function headingAnchors(markdown) {
  const anchors = new Set();
  const seen = new Map();
  const add = (heading) => {
    const base = headingSlug(heading);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  };
  let fence = null;
  const lines = markdown.split("\n");
  lines.forEach((rawLine, index) => {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/u.exec(rawLine);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      return;
    }
    if (fence !== null) return;
    for (const match of rawLine.matchAll(/<[a-z][^>]*?\s(?:id|name)\s*=\s*"([^"]+)"/giu)) anchors.add(match[1].toLowerCase());
    const atx = /^\s{0,3}#{1,6}(?:\s+(.*?))?\s*$/u.exec(rawLine);
    if (atx) {
      add((atx[1] ?? "").replace(/\s+#+$/u, ""));
      return;
    }
    // A setext heading: a paragraph line underlined with = or -.
    const next = lines[index + 1];
    if (next !== undefined && /^\s{0,3}(?:=+|-+)\s*$/u.test(next) && rawLine.trim() !== ""
      && !/^\s{0,3}(?:[-*+>|]|\d+[.)]\s|#)/u.test(rawLine)) add(rawLine.trim());
  });
  return anchors;
}

/** GitHub's slug for one heading's Markdown source. */
export function headingSlug(heading) {
  const rendered = heading
    .replace(/<[^>]*>/gu, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/`([^`]*)`/gu, (whole, code) => code.replace(/_/gu, "\u0000"))
    .replace(/(^|[^\p{L}\p{N}])_+([^_]+?)_+(?=[^\p{L}\p{N}]|$)/gu, "$1$2")
    .replace(/&[a-z]+;|&#\d+;/giu, "")
    .replace(/\u0000/gu, "_");
  return rendered.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /gu, "-");
}

/** Every link target in one Markdown text, in-document anchors (`#…`) included, with their 1-based lines. */
export function markdownLinks(markdown) {
  const links = [];
  let fence = null;
  markdown.split("\n").forEach((rawLine, index) => {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/u.exec(rawLine);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      return;
    }
    if (fence !== null) return;
    const line = rawLine.replace(/`[^`]*`/gu, "``");
    const hrefs = [];
    for (const match of line.matchAll(/\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/gu)) hrefs.push(match[1]);
    const definition = /^\s{0,3}\[[^\]]+\]:\s+(<[^>]*>|\S+)/u.exec(line);
    if (definition) hrefs.push(definition[1]);
    for (const match of line.matchAll(/<(?:a|img)\b[^>]*?\s(?:href|src)\s*=\s*"([^"]*)"/giu)) hrefs.push(match[1]);
    for (let href of hrefs) {
      if (href.startsWith("<") && href.endsWith(">")) href = href.slice(1, -1);
      if (href.length === 0 || href === "#" || /^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith("//")) continue;
      links.push({ line: index + 1, href });
    }
  });
  return links;
}

/**
 * Each link in a published Markdown file whose target the candidate does not hold ("missing", "not published"), and
 * each anchor (`#…`, in the same document or in another published Markdown file) that its target does not render
 * ("missing anchor"). A line anchor (`#L12`) is not checked; neither is an anchor into a file the official repository
 * provides, whose text is not in the tree.
 */
export function danglingPublicLinks(root = process.cwd()) {
  const policy = normalizePolicy(JSON.parse(readFileSync(path.join(root, POLICY_PATH), "utf8")), POLICY_PATH);
  const tracked = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  const trackedSet = new Set(tracked);
  const published = publishedFiles(tracked, policy);
  const publishedPaths = [...published.keys()];
  const holds = (target) => published.has(target) || publishedPaths.some((file) => file.startsWith(`${target.replace(/\/$/u, "")}/`))
    || officialRepositoryHolds(target, policy);
  const anchorsOf = new Map();
  const anchorsFor = (publishedPath) => {
    if (!anchorsOf.has(publishedPath)) anchorsOf.set(publishedPath, headingAnchors(readFileSync(path.join(root, published.get(publishedPath)), "utf8")));
    return anchorsOf.get(publishedPath);
  };
  const dangling = [];
  for (const [publishedPath, file] of [...published].sort(([left], [right]) => left.localeCompare(right, "en"))) {
    if (!publishedPath.endsWith(".md")) continue;
    for (const { line, href } of markdownLinks(readFileSync(path.join(root, file), "utf8"))) {
      const hashAt = href.indexOf("#");
      let target = (hashAt === -1 ? href : href.slice(0, hashAt)).split("?")[0];
      let fragment = hashAt === -1 ? "" : href.slice(hashAt + 1);
      try {
        target = decodeURIComponent(target);
        fragment = decodeURIComponent(fragment);
      } catch {
        // An undecodable escape is reported as written.
      }
      let normalized = publishedPath;
      if (target !== "") {
        const resolved = target.startsWith("/")
          ? path.posix.normalize(target.slice(1))
          : path.posix.normalize(path.posix.join(path.posix.dirname(publishedPath), target));
        normalized = resolved === "." ? "" : resolved.replace(/\/$/u, "");
        if (normalized === "") continue;
        if (!holds(normalized)) {
          const inTree = trackedSet.has(normalized) || tracked.some((entry) => entry.startsWith(`${normalized}/`));
          const kind = normalized.startsWith("..") || !inTree ? "missing" : "not published";
          dangling.push({ file, publishedPath, line, href, resolved: normalized, kind });
          continue;
        }
      }
      if (fragment === "" || /^L\d+(?:-L\d+)?$/u.test(fragment) || !normalized.endsWith(".md") || !published.has(normalized)) continue;
      if (!anchorsFor(normalized).has(fragment.toLowerCase())) {
        dangling.push({ file, publishedPath, line, href, resolved: `${normalized}#${fragment}`, kind: "missing anchor" });
      }
    }
  }
  return dangling;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let root = process.cwd();
  if (args.length === 2 && args[0] === "--root") root = path.resolve(args[1]);
  else if (args.length !== 0) {
    console.error("Usage: node scripts/public-doc-links.mjs [--root <git checkout>]");
    process.exit(2);
  }
  const dangling = danglingPublicLinks(root);
  for (const link of dangling) {
    console.log(`${link.kind}\t${link.file}:${link.line}\t${link.href} -> ${link.resolved}`);
  }
  process.exit(dangling.length === 0 ? 0 : 1);
}
