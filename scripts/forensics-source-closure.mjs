#!/usr/bin/env node
/** Plan/copy exact reviewed source into an explicitly disposable build tree.
 * This does not deploy, admit a capsule, install dependencies or control services.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const revisionPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const codePattern = /\.(?:[cm]?[jt]sx?)$/;
const requiredExports = {
  "components/rnd/forensics/forensics-workspace.tsx": ["ForensicsWorkspace"],
  "components/rnd/forensics/known-lineage-workbench.tsx": ["KnownLineageWorkbench"],
  "components/rnd/forensics/case-report-workbench.tsx": ["CaseReportWorkbench"],
  "components/rnd/forensics/spatial-workbench.tsx": ["SpatialWorkbench"],
  "components/rnd/forensics/spatial-viewer.tsx": ["SpatialQualificationNotice", "SpatialViewer", "parseSpatialView"],
  "components/rnd/forensics/research-scene-viewer.tsx": ["ResearchSceneWorkbench", "ResearchSceneViewer"],
};
// Non-JavaScript companions are not discoverable through TypeScript imports.
// Keep the externally trusted offline verifier and its prospective reader together.
const requiredCompanions = {
  "scripts/verify-forensic-bundle.py": ["scripts/verify-investigator-report.py"],
};
// Reviewed native deployment overlay, extended only by owned F6–F10 CPU tools.
// Retired experiment trees and unrelated scientific/provisioning sources are not promoted.
const nativeOverlay = new Set([
  "analyzers.py", "metadata_projection.py", "jpeg_structure.py", "pixel_domain.py", "video_timing.py", "video_inspection.py", "video_navigation.py", "visual_continuity.py", "capture_residual.py", "audio_inspection.py", "audio_encoding_endpoints.py", "audio_navigation.py", "candidate/candidate_entry.py", "candidate/cuda_workload.py", "candidate/proc_cpu.py",
  "forensics-server.sh", "protocol.py", "research_gpu_child.py", "research_scene.py", "research_scene_cli.py",
  "runtime.py", "server.py", "spatial_candidate_driver.py", "spatial_gpu_runtime.py",
  "reference_reconstruction/__init__.py", "reference_reconstruction/cameras.py", "reference_reconstruction/config.py",
  "reference_reconstruction/datasets.py", "reference_reconstruction/gaussian_model.py",
].map(relative => `forensics-server/${relative}`));
function requireValue(value, message) { if (!value) throw new Error(message); }
function fileStat(file) {
  try { return lstatSync(file); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
function safeRelative(relative) {
  requireValue(typeof relative === "string" && relative.length > 0 && !relative.includes("\\") &&
    !path.posix.isAbsolute(relative) && relative.split("/").every(part => part && part !== "." && part !== ".."),
  `Unsafe source path: ${relative}`);
  return relative;
}
function leaf(root, relative, allowMissing = false) {
  safeRelative(relative);
  let current = path.resolve(root);
  requireValue(lstatSync(current).isDirectory() && !lstatSync(current).isSymbolicLink(), `Source root is not a real directory: ${root}`);
  for (const [index, part] of relative.split("/").entries()) {
    current = path.join(current, part);
    const stat = fileStat(current);
    if (allowMissing && stat === null) continue;
    requireValue(stat, `Source path is missing: ${relative}`);
    requireValue(!stat.isSymbolicLink() && (index === relative.split("/").length - 1 ? stat.isFile() : stat.isDirectory()),
      `Non-regular source path: ${relative}`);
  }
  return current;
}
function readPinned(root, record) {
  const bytes = readFileSync(leaf(root, record.path));
  requireValue(bytes.length === record.byteLength && digest(bytes) === record.sha256, `Source identity mismatch: ${record.path}`);
  return bytes;
}
function recordsByPath(records) {
  requireValue(Array.isArray(records) && records.length > 0, "Source file identities are missing");
  const files = new Map();
  for (const record of records) {
    safeRelative(record.path);
    requireValue(!files.has(record.path) && digestPattern.test(record.sha256) && Number.isSafeInteger(record.byteLength) && record.byteLength >= 0,
      `Invalid/duplicate source identity: ${record.path}`);
    if (record.mode !== undefined) requireValue(Number.isSafeInteger(record.mode) && record.mode >= 0 && record.mode <= 0o777 && !(record.mode & 0o022), `Unsafe source mode: ${record.path}`);
    files.set(record.path, record);
  }
  return files;
}
function sourceFile(relative, bytes) {
  return ts.createSourceFile(relative, bytes.toString("utf8"), ts.ScriptTarget.Latest, true,
    relative.endsWith(".tsx") || relative.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}
function moduleSpecifiers(ast) {
  const result = new Set();
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) result.add(node.moduleSpecifier.text);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) result.add(node.argument.literal.text);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require") && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) result.add(node.arguments[0].text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return [...result].sort();
}
function resolveLocal(from, specifier, files) {
  if (!(specifier.startsWith(".") || specifier.startsWith("@/"))) return null;
  const base = path.posix.normalize(specifier.startsWith("@/") ? specifier.slice(2) : path.posix.join(path.posix.dirname(from), specifier));
  safeRelative(base);
  const candidates = [base, ...[".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"].map(ext => base + ext),
    ...[".ts", ".tsx", ".js", ".mjs", ".json"].map(ext => `${base}/index${ext}`)];
  if (/\.[cm]?js$/.test(base)) candidates.push(base.replace(/\.[cm]?js$/, ".ts"), base.replace(/\.[cm]?js$/, ".tsx"));
  const resolved = candidates.find(candidate => files.has(candidate));
  requireValue(resolved, `Unresolved reviewed source import: ${from} -> ${specifier}`);
  return resolved;
}
function exportsOf(ast) {
  const result = new Set();
  for (const node of ast.statements) {
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const element of node.exportClause.elements) result.add(element.name.text);
    }
    if (!node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (node.name && ts.isIdentifier(node.name)) result.add(node.name.text);
    if (ts.isVariableStatement(node)) for (const declaration of node.declarationList.declarations) if (ts.isIdentifier(declaration.name)) result.add(declaration.name.text);
  }
  return [...result].sort();
}
function isRoot(relative) {
  return /^(?:components\/rnd\/forensics|lib\/forensics|app\/(?:api\/forensics|rnd\/forensics))\//.test(relative) ||
    relative === "app/icon.svg" ||
    /^(?:app\/(?:rnd\/)?(?:layout|error|loading|not-found|template)\.[jt]sx?|instrumentation(?:-node)?\.[cm]?[jt]s|middleware\.[jt]s|proxy\.[jt]s|next\.config\.[cm]?[jt]s|postcss\.config\.[cm]?[jt]s)$/.test(relative) ||
    /^(?:scripts\/(?:verify-forensic-bundle\.py|verify-investigator-report\.py|forensics-browser-load-gate\.py|check-runtime\.mjs|forensics-source-closure\.mjs|check-next-build-log\.mjs|ci-next-build\.mjs|spark\/studio-ensure\.sh))$/.test(relative) ||
    nativeOverlay.has(relative);
}

export function planForensicsClosure(sourceRoot, sourceManifest, sourceRevision) {
  requireValue(revisionPattern.test(sourceRevision) && sourceManifest.schema === "forensics-reviewed-source/v1" && sourceManifest.revision === sourceRevision,
    "Reviewed source revision differs");
  const files = recordsByPath(sourceManifest.files);
  const roots = [...files.keys()].filter(isRoot).sort();
  for (const relative of Object.keys(requiredExports)) requireValue(roots.includes(relative), `Required Forensics entry missing: ${relative}`);
  for (const [owner, companions] of Object.entries(requiredCompanions)) if (files.has(owner)) {
    for (const relative of companions) requireValue(roots.includes(relative), `Required Forensics companion missing: ${owner} -> ${relative}`);
  }
  const pending = [...roots], selected = new Set(), imports = [], moduleExports = {};
  while (pending.length) {
    const relative = pending.pop();
    if (selected.has(relative)) continue;
    selected.add(relative);
    const bytes = readPinned(sourceRoot, files.get(relative));
    if (!codePattern.test(relative)) continue;
    const ast = sourceFile(relative, bytes);
    if (relative in requiredExports) {
      const names = exportsOf(ast);
      for (const name of requiredExports[relative]) requireValue(names.includes(name), `Required export missing: ${relative} -> ${name}`);
      moduleExports[relative] = names;
    }
    for (const specifier of moduleSpecifiers(ast)) {
      const resolved = resolveLocal(relative, specifier, files);
      if (resolved) { imports.push({ from: relative, specifier, path: resolved }); pending.push(resolved); }
    }
  }
  return {
    schema: "forensics-deployment-source-closure/v1", sourceRevision,
    roots, moduleExports, imports: imports.sort((a, b) => `${a.from}:${a.specifier}`.localeCompare(`${b.from}:${b.specifier}`)),
    files: [...selected].sort().map(relative => ({ path: relative, sha256: files.get(relative).sha256, byteLength: files.get(relative).byteLength,
      mode: files.get(relative).mode ?? (lstatSync(leaf(sourceRoot, relative)).mode & 0o777) })),
    nativeOverlay: [...nativeOverlay].filter(relative => selected.has(relative)).sort(),
    dependencyRuntime: "Native package/lock/node_modules identities require a separately recorded reviewed exception; no install or package replacement is performed.",
  };
}

export function verifyForensicsClosure(targetRoot, closure, sourceRevision) {
  requireValue(closure.schema === "forensics-deployment-source-closure/v1" && closure.sourceRevision === sourceRevision && revisionPattern.test(sourceRevision), "Closure source revision differs");
  const files = recordsByPath(closure.files);
  for (const record of files.values()) readPinned(targetRoot, record);
  return { sourceRevision, verifiedFiles: files.size, unresolvedModuleDiagnostics: "requires strict production-build log gate" };
}

export function stageForensicsClosure(sourceRoot, targetRoot, closure, sourceRevision) {
  requireValue(path.resolve(sourceRoot) !== path.resolve(targetRoot), "Staging must use a separate disposable target");
  const marker = JSON.parse(readFileSync(leaf(targetRoot, ".forensics-disposable-source.json"), "utf8"));
  requireValue(marker.schema === "forensics-disposable-source/v1" && marker.sourceRevision === sourceRevision, "Disposable staging authorization differs");
  verifyForensicsClosure(sourceRoot, closure, sourceRevision);
  const modeExceptions = [];
  for (const record of closure.files) {
    const target = leaf(targetRoot, record.path, true);
    mkdirSync(path.dirname(target), { recursive: true });
    const sourceMode = record.mode ?? (lstatSync(leaf(sourceRoot, record.path)).mode & 0o777);
    requireValue(Number.isSafeInteger(sourceMode) && sourceMode >= 0 && sourceMode <= 0o777 && !(sourceMode & 0o022), `Unsafe source mode: ${record.path}`);
    const targetMode = existsSync(target) ? lstatSync(target).mode & 0o777 : sourceMode;
    requireValue(!(targetMode & 0o022), `Unsafe existing target mode: ${record.path}`);
    if (targetMode !== sourceMode) modeExceptions.push({ path: record.path, sourceMode, preservedTargetMode: targetMode });
    const temporary = `${target}.forensics-stage-${process.pid}`;
    writeFileSync(temporary, readPinned(sourceRoot, record), { flag: "wx", mode: targetMode });
    chmodSync(temporary, targetMode);
    renameSync(temporary, target);
  }
  return { ...verifyForensicsClosure(targetRoot, closure, sourceRevision), modeExceptions };
}

function pinnedJson(file, expected) {
  requireValue(digestPattern.test(expected), "Exact expected manifest/closure SHA-256 required");
  const bytes = readFileSync(file);
  requireValue(digest(bytes) === expected, `Manifest/closure identity differs: ${file}`);
  return JSON.parse(bytes);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, ...args] = process.argv.slice(2), options = {};
    requireValue(args.length % 2 === 0, "Every option requires a value");
    for (let i = 0; i < args.length; i += 2) { requireValue(args[i].startsWith("--") && !(args[i] in options), `Invalid option: ${args[i]}`); options[args[i]] = args[i + 1]; }
    const revision = options["--source-revision"];
    if (command === "plan") {
      const source = pinnedJson(options["--source-manifest"], options["--expected-manifest-sha256"]);
      const closure = planForensicsClosure(options["--source-root"], source, revision);
      closure.sourceManifestSha256 = options["--expected-manifest-sha256"];
      const bytes = Buffer.from(JSON.stringify(closure, null, 2) + "\n");
      writeFileSync(options["--output"], bytes, { flag: "wx", mode: 0o600 });
      console.log(JSON.stringify({ sourceRevision: revision, files: closure.files.length, sha256: digest(bytes), output: options["--output"] }));
    } else {
      const closure = pinnedJson(options["--closure"], options["--expected-closure-sha256"]);
      requireValue(command === "stage" || command === "verify", "Expected plan, stage or verify command");
      const result = command === "stage" ? stageForensicsClosure(options["--source-root"], options["--target-root"], closure, revision) : verifyForensicsClosure(options["--target-root"], closure, revision);
      console.log(JSON.stringify(result));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
