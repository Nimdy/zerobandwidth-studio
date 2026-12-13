/**
 * The public release-tree policy's path classifier, shared by the read-only
 * verifier (`scripts/verify-public-release-tree.mjs`) and the release-time
 * candidate builder (`scripts/build-public-candidate.mjs`).
 *
 * The policy classifies paths; it does not grant rights or make legal choices.
 * `normalizePolicy` reads only the fields it enforces (schema, id, required
 * paths, classification dispositions and reasons, rules, public replacements).
 * Other keys, such as a classification's `licence` and `basis` or the policy's
 * `excludedDependents`, are release records that the builder validates on its
 * own; the verifier ignores them.
 *
 * PUBLIC REPLACEMENTS. `publicReplacements` publishes a public file at a path
 * whose private original the policy rejects: the private root `AGENTS.md` stays
 * in the private repository, and the candidate carries the public instructions
 * written in `docs/public/AGENTS.md` at the root instead. Each entry is
 * `{ source, target, why }`. It fails closed: the target must be a path the
 * policy rejects (a replacement never overwrites a published file, and never
 * softens a rejection by itself), and the source must be a path the policy
 * includes (so its class records a licence and a basis). In a candidate the
 * target is classified as its source, and the source itself never appears at
 * its own path (`classifyCandidatePath`).
 */

import path from "node:path";

export const POLICY_SCHEMA = "public-release-tree-policy-v1";

export function portableRepositoryPath(value, label) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.includes("\\") ||
    path.posix.isAbsolute(value) ||
    /^[a-zA-Z]:/u.test(value)
  ) {
    throw new Error(`${label} must be a portable repository-relative path.`);
  }
  const segments = value.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw new Error(`${label} must be a normalized portable repository-relative path.`);
  }
  return value;
}

export function normalizePolicy(source, repositoryPath) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("Release-tree policy must be a JSON object.");
  }
  if (source.schemaVersion !== POLICY_SCHEMA) {
    throw new Error(`Release-tree policy schema must be ${POLICY_SCHEMA}.`);
  }
  if (typeof source.policyId !== "string" || source.policyId.trim().length === 0) {
    throw new Error("Release-tree policy requires policyId.");
  }
  if (!source.classifications || typeof source.classifications !== "object" || Array.isArray(source.classifications)) {
    throw new Error("Release-tree policy requires classifications.");
  }
  const classifications = new Map();
  for (const [id, classification] of Object.entries(source.classifications)) {
    if (!classification || typeof classification !== "object" || Array.isArray(classification)) {
      throw new Error(`Classification ${id} must be an object.`);
    }
    if (classification.disposition !== "include" && classification.disposition !== "reject") {
      throw new Error(`Classification ${id} disposition must be include or reject.`);
    }
    if (
      classification.disposition === "reject" &&
      (typeof classification.reason !== "string" || classification.reason.trim().length === 0)
    ) {
      throw new Error(`Rejected classification ${id} requires a reason.`);
    }
    classifications.set(id, {
      disposition: classification.disposition,
      reason: classification.reason?.trim() ?? null,
    });
  }

  if (!Array.isArray(source.requiredPaths)) {
    throw new Error("Release-tree policy requires requiredPaths.");
  }
  const requiredPaths = source.requiredPaths.map((value, index) =>
    portableRepositoryPath(value, `requiredPaths[${index}]`));
  if (!requiredPaths.includes(repositoryPath)) {
    throw new Error("Release-tree policy must require its own repository path.");
  }
  if (new Set(requiredPaths).size !== requiredPaths.length) {
    throw new Error("Release-tree policy requiredPaths must be unique.");
  }

  if (!Array.isArray(source.rules) || source.rules.length === 0) {
    throw new Error("Release-tree policy requires at least one path rule.");
  }
  const ruleIds = new Set();
  const rules = source.rules.map((rule, index) => {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
      throw new Error(`rules[${index}] must be an object.`);
    }
    if (typeof rule.id !== "string" || rule.id.trim().length === 0 || ruleIds.has(rule.id)) {
      throw new Error(`rules[${index}] requires a unique id.`);
    }
    ruleIds.add(rule.id);
    if (!classifications.has(rule.classification)) {
      throw new Error(`Rule ${rule.id} names unknown classification ${String(rule.classification)}.`);
    }
    if (!rule.match || typeof rule.match !== "object" || Array.isArray(rule.match)) {
      throw new Error(`Rule ${rule.id} requires a match object.`);
    }
    const hasPaths = Array.isArray(rule.match.paths);
    const hasPrefix = typeof rule.match.prefix === "string";
    if (hasPaths === hasPrefix) {
      throw new Error(`Rule ${rule.id} must select exactly one of paths or prefix.`);
    }
    let paths = null;
    let prefix = null;
    if (hasPaths) {
      if (rule.match.paths.length === 0) throw new Error(`Rule ${rule.id} paths cannot be empty.`);
      paths = rule.match.paths.map((value, pathIndex) =>
        portableRepositoryPath(value, `Rule ${rule.id} paths[${pathIndex}]`));
      if (new Set(paths).size !== paths.length) throw new Error(`Rule ${rule.id} paths must be unique.`);
      if (rule.match.extensions !== undefined) {
        throw new Error(`Rule ${rule.id} cannot combine exact paths with extensions.`);
      }
    } else {
      if (!rule.match.prefix.endsWith("/")) throw new Error(`Rule ${rule.id} prefix must end with /.`);
      prefix = `${portableRepositoryPath(rule.match.prefix.slice(0, -1), `Rule ${rule.id} prefix`)}/`;
    }
    let extensions = null;
    if (rule.match.extensions !== undefined) {
      if (
        !Array.isArray(rule.match.extensions) ||
        rule.match.extensions.length === 0 ||
        rule.match.extensions.some((extension) =>
          typeof extension !== "string" || !/^\.[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(extension))
      ) {
        throw new Error(`Rule ${rule.id} extensions must be a non-empty array of extensions.`);
      }
      extensions = [...new Set(rule.match.extensions)].sort();
      if (extensions.length !== rule.match.extensions.length) {
        throw new Error(`Rule ${rule.id} extensions must be unique.`);
      }
    }
    return {
      id: rule.id,
      classification: rule.classification,
      paths,
      prefix,
      extensions,
    };
  });

  const policy = {
    id: source.policyId.trim(),
    requiredPaths: [...requiredPaths].sort(),
    classifications,
    rules,
    replacements: [],
  };
  policy.replacements = normalizeReplacements(source.publicReplacements, policy);
  return policy;
}

function normalizeReplacements(value, policy) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Release-tree policy publicReplacements must be an array.");
  const sources = new Set();
  const targets = new Set();
  const replacements = value.map((entry, index) => {
    const label = `publicReplacements[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${label} must be an object.`);
    const sourcePath = portableRepositoryPath(entry.source, `${label}.source`);
    const target = portableRepositoryPath(entry.target, `${label}.target`);
    if (typeof entry.why !== "string" || entry.why.trim().length === 0) throw new Error(`${label} must say why.`);
    if (sourcePath === target) throw new Error(`${label} replaces ${target} with itself.`);
    if (sources.has(sourcePath)) throw new Error(`${label} source ${sourcePath} is used twice.`);
    if (targets.has(target)) throw new Error(`${label} target ${target} is replaced twice.`);
    sources.add(sourcePath);
    targets.add(target);
    const original = explainPath(target, policy);
    if (original.status !== "rejected") {
      throw new Error(`${label} target ${target} is ${original.status} by the policy; a public replacement may only stand in for a path the policy rejects.`);
    }
    const published = explainPath(sourcePath, policy);
    if (published.status !== "included") {
      throw new Error(`${label} source ${sourcePath} is ${published.status} by the policy; a public replacement's source must be a path the policy includes.`);
    }
    return { source: sourcePath, target, classification: published.classification, ruleId: published.ruleId };
  });
  for (const replacement of replacements) {
    if (targets.has(replacement.source)) throw new Error(`publicReplacements source ${replacement.source} is also a replacement target.`);
  }
  return replacements.sort((left, right) => left.target.localeCompare(right.target, "en"));
}

export function matchesRule(repositoryPath, rule) {
  if (rule.paths) return rule.paths.includes(repositoryPath);
  if (!repositoryPath.startsWith(rule.prefix)) return false;
  return rule.extensions === null || rule.extensions.includes(path.posix.extname(repositoryPath));
}

/**
 * One path's classification without throwing: `included`, `rejected` (every
 * matching rejection, sorted), `unclassified` or `ambiguous`. `classifyPath`
 * is this function's throwing form, so the verifier and the builder can never
 * disagree about a path.
 */
export function explainPath(repositoryPath, policy) {
  const matched = policy.rules.filter((rule) => matchesRule(repositoryPath, rule));
  if (matched.length === 0) return { status: "unclassified" };
  const rejected = matched.filter((rule) =>
    policy.classifications.get(rule.classification).disposition === "reject");
  if (rejected.length > 0) {
    const rejections = rejected
      .map((rule) => ({
        classification: rule.classification,
        ruleId: rule.id,
        reason: policy.classifications.get(rule.classification).reason,
      }))
      .sort((left, right) =>
        `${left.classification} (${left.ruleId})`.localeCompare(`${right.classification} (${right.ruleId})`, "en"));
    return { status: "rejected", rejections };
  }
  // Exact-path declarations deliberately specialize broad source/documentation
  // prefixes. Rejections above always win, so specialization can never soften
  // a blocked path.
  const exactMatches = matched.filter((rule) => rule.paths !== null);
  const included = exactMatches.length > 0 ? exactMatches : matched;
  const includedClassifications = new Set(included.map((rule) => rule.classification));
  if (includedClassifications.size !== 1 || included.length !== 1) {
    return { status: "ambiguous", ruleIds: included.map((rule) => rule.id).sort() };
  }
  return {
    status: "included",
    classification: included[0].classification,
    ruleId: included[0].id,
  };
}

export function classifyPath(repositoryPath, policy) {
  const result = explainPath(repositoryPath, policy);
  if (result.status === "unclassified") {
    throw new Error(`Tracked candidate path is unclassified: ${repositoryPath}`);
  }
  if (result.status === "rejected") {
    const details = result.rejections
      .map((rejection) => `${rejection.classification} (${rejection.ruleId}): ${rejection.reason}`)
      .sort()
      .join("; ");
    throw new Error(`Tracked candidate path is rejected: ${repositoryPath}: ${details}`);
  }
  if (result.status === "ambiguous") {
    throw new Error(`Tracked candidate path has ambiguous include rules: ${repositoryPath}`);
  }
  return {
    classification: result.classification,
    ruleId: result.ruleId,
  };
}

/**
 * One path of a CANDIDATE tree: a public replacement's target is classified as
 * its source (and says where it was published from); a replacement's source
 * never appears at its own path; every other path is `classifyPath`.
 */
export function classifyCandidatePath(repositoryPath, policy) {
  const replacement = policy.replacements.find((entry) => entry.target === repositoryPath);
  if (replacement) {
    return { classification: replacement.classification, ruleId: replacement.ruleId, publishedFrom: replacement.source };
  }
  if (policy.replacements.some((entry) => entry.source === repositoryPath)) {
    throw new Error(`Tracked candidate path is a public replacement source, published only at its target: ${repositoryPath}`);
  }
  return classifyPath(repositoryPath, policy);
}
