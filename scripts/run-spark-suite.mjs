#!/usr/bin/env node
/**
 * `npm run test:spark`: the mandatory Spark qualification lane.
 *
 * Some supported Forensics science tests need the pinned geometry interpreter: pycolmap 3.13.0 from
 * forensics-server/geometry-tool-lock.json, which conda-forge publishes for linux-aarch64 (the DGX Spark). The public
 * x86_64 CI cannot provide it, and the suite forbids skips (scripts/scan-test-skips.mjs), so those tests live in
 * tests/spark/, which the portable `npm test` glob (tests/*.test.mjs, not recursive) never reaches. This runner is
 * their only way in. It is mandatory on the Spark: a qualification runs `npm test` AND `npm run test:spark`.
 *
 * The lane is declared by tests/spark/manifest.json plus any sibling tests/spark/*.manifest.json. Before running
 * anything the runner refuses (exit 1, never a skip):
 *   - a tests/spark/*.test.mjs no manifest lists, or a listed file that is missing (the closed set);
 *   - no interpreter: FORENSICS_TEST_PYTHON, else $FORENSICS_GEOMETRY_DIR/env/bin/python3.12 (the production
 *     geometry root, ~/.local/share/zerobandwidth/forensics-geometry-v1 by default, as forensics-server.sh uses);
 *   - an interpreter whose Python, NumPy, Pillow or pycolmap version differs from the lock.
 * Then it runs every listed file under npm test's own CPU fence, node and options (tests/cpu_test_launcher.py), with
 * FORENSICS_TEST_PYTHON set to the checked interpreter, and exits with node's status.
 * tests/spark-lane-manifest.test.mjs holds this command to package.json "test" and the manifests to the tree.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SPARK_DIRECTORY = "tests/spark";
export const PUBLIC_MANIFEST = `${SPARK_DIRECTORY}/manifest.json`;
export const MANIFEST_SCHEMA = "zb-spark-qualification-lane/v1";
/** The node options `npm test` runs with (package.json "test"); lane files load exactly as portable ones. */
export const NODE_OPTIONS = [
  "--experimental-strip-types",
  "--experimental-test-module-mocks",
  "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
  "--disable-warning=ExperimentalWarning",
  "--conditions",
  "react-server",
  "--import",
  "./tests/setup.mjs",
];

/** The command that runs the lane: npm test's CPU fence, node and options verbatim, then the lane's files. */
export function sparkCommand(files) {
  return { command: "python3", args: ["tests/cpu_test_launcher.py", "--", "node", ...NODE_OPTIONS, "--test", ...files] };
}

/**
 * Every manifest of the lane: tests/spark/manifest.json (required) and each tests/spark/*.manifest.json.
 * @returns {{ path: string, manifest: object }[]}
 */
export function readLaneManifests(root = ROOT) {
  const directory = path.join(root, SPARK_DIRECTORY);
  const names = existsSync(directory) ? readdirSync(directory).filter((name) => name.endsWith(".manifest.json")).sort() : [];
  const paths = [PUBLIC_MANIFEST, ...names.map((name) => `${SPARK_DIRECTORY}/${name}`)];
  return paths.map((file) => {
    const manifest = JSON.parse(readFileSync(path.join(root, file), "utf8"));
    if (manifest.schema !== MANIFEST_SCHEMA) throw new Error(`${file}: schema must be ${MANIFEST_SCHEMA}`);
    if (!Array.isArray(manifest.tests) || !Array.isArray(manifest.portable)) throw new Error(`${file}: tests and portable must be lists`);
    return { path: file, manifest };
  });
}

/**
 * The lane's files and the closed-set findings (empty when the manifests and tests/spark/ agree).
 * @returns {{ files: string[], portable: string[], problems: string[] }}
 */
export function laneMembership(root = ROOT) {
  const manifests = readLaneManifests(root);
  const problems = [];
  const files = [];
  const portable = [];
  for (const { path: from, manifest } of manifests) {
    for (const entry of manifest.tests) {
      const file = entry?.file;
      if (typeof file !== "string" || !file.startsWith(`${SPARK_DIRECTORY}/`) || !file.endsWith(".test.mjs") || file.slice(SPARK_DIRECTORY.length + 1).includes("/")) {
        problems.push(`${from}: ${String(file)} is not a tests/spark/*.test.mjs file`);
        continue;
      }
      if (typeof entry.needs !== "string" || !entry.needs.trim()) problems.push(`${from}: ${file} does not say what it needs the interpreter for`);
      if (files.includes(file)) problems.push(`${from}: ${file} is listed twice`);
      else files.push(file);
      if (!existsSync(path.join(root, file))) problems.push(`${from}: ${file} is listed but missing`);
    }
    for (const entry of manifest.portable) {
      const file = entry?.file;
      if (typeof file !== "string" || !/^tests\/[^/]+\.test\.mjs$/u.test(file)) {
        problems.push(`${from}: portable ${String(file)} is not a tests/*.test.mjs file`);
        continue;
      }
      if (typeof entry.why !== "string" || !entry.why.trim()) problems.push(`${from}: portable ${file} does not say why it runs without the interpreter`);
      if (portable.includes(file)) problems.push(`${from}: portable ${file} is listed twice`);
      else portable.push(file);
      if (!existsSync(path.join(root, file))) problems.push(`${from}: portable ${file} is listed but missing`);
    }
  }
  const directory = path.join(root, SPARK_DIRECTORY);
  const present = readdirSync(directory, { withFileTypes: true });
  for (const entry of present) {
    const file = `${SPARK_DIRECTORY}/${entry.name}`;
    if (entry.isDirectory()) problems.push(`${file}/ is a directory; the lane reads only the top level, so a test in it would run in neither suite`);
    else if (entry.name.endsWith(".test.mjs") && !files.includes(file)) problems.push(`${file} is in tests/spark/ but no manifest lists it, so it would run in neither suite`);
  }
  return { files: files.sort(), portable: portable.sort(), problems };
}

function expandHome(value) {
  return value === "~" || value.startsWith("~/") ? path.join(os.homedir(), value.slice(1)) : value;
}

/** The interpreter the lane uses: FORENSICS_TEST_PYTHON, else the production geometry root's. */
export function laneInterpreter(spec, env = process.env) {
  if (env[spec.env]) return { python: env[spec.env], from: spec.env };
  const root = env[spec.defaultRootEnv] || expandHome(spec.defaultRoot);
  return { python: path.join(root, spec.python), from: `${spec.defaultRootEnv} or ${spec.defaultRoot}` };
}

/** The pinned versions of the packages the lane checks, read from the conda lock. */
export function pinnedVersions(spec, root = ROOT) {
  const lock = JSON.parse(readFileSync(path.join(root, spec.lock), "utf8"));
  const pinned = {};
  for (const name of spec.packages) {
    const entry = lock.packages.find((item) => item.name === name);
    if (!entry) throw new Error(`${spec.lock} pins no ${name}`);
    pinned[name] = entry.version;
  }
  return pinned;
}

const PROBE = "import json,platform,sys,numpy,PIL,pycolmap;print(json.dumps({'python':sys.version.split()[0],'numpy':numpy.__version__,'pillow':PIL.__version__,'pycolmap':pycolmap.__version__,'machine':platform.machine()}))";

function checkInterpreter(spec) {
  const { python, from } = laneInterpreter(spec);
  try {
    accessSync(python, constants.X_OK);
  } catch {
    return { error: `no pinned geometry interpreter at ${python} (from ${from}). The Spark qualification lane needs it and never skips: set ${spec.env}, or provision the geometry environment (forensics-server/provision_geometry.py; for a test copy, python3 scripts/forensics-test-env.py provision).` };
  }
  const run = spawnSync(python, ["-I", "-B", "-c", PROBE], { encoding: "utf8", timeout: 120_000, env: { PATH: "/usr/bin:/bin", OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" } });
  if (run.status !== 0) return { error: `${python} cannot import the geometry packages: ${(run.stderr || String(run.error ?? "")).trim().split("\n").pop()}` };
  const found = JSON.parse(run.stdout.trim().split("\n").pop());
  const pinned = pinnedVersions(spec);
  const differs = Object.entries(pinned).filter(([name, version]) => found[name] !== version).map(([name, version]) => `${name} ${found[name]} (lock ${version})`);
  if (differs.length > 0) return { error: `${python} is not the pinned geometry interpreter: ${differs.join(", ")}` };
  return { python, found };
}

function main() {
  const { files, problems } = laneMembership();
  if (problems.length > 0) {
    for (const problem of problems) console.error(`test:spark: ${problem}`);
    process.exit(1);
  }
  const spec = readLaneManifests()[0].manifest.interpreter;
  const interpreter = checkInterpreter(spec);
  if (interpreter.error) {
    console.error(`test:spark: ${interpreter.error}`);
    process.exit(1);
  }
  const { found } = interpreter;
  console.log(`test:spark: ${files.length} files on ${interpreter.python} (Python ${found.python}, NumPy ${found.numpy}, Pillow ${found.pillow}, pycolmap ${found.pycolmap}, ${found.machine})`);
  const { command, args } = sparkCommand(files);
  const run = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, [spec.env]: interpreter.python } });
  if (run.error) {
    console.error(`test:spark: ${run.error.message}`);
    process.exit(1);
  }
  process.exit(run.status ?? 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
