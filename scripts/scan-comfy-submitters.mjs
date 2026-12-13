/**
 * Every code path that can submit a prompt to ComfyUI.
 *
 * WHY
 *
 * The guardian — `prepareEngine` for model residency plus the sqlite-backed
 * heavy lease — is what keeps two heavy models off a 32GB card. Two resident at
 * once freezes the machine, and a CUDA OOM corrupts the allocator badly enough
 * that ComfyUI has to be restarted.
 *
 * The lease alone is NOT the guardian. A caller can hold a valid lease and still
 * be wrong, because the lease does not unload models, does not free VRAM on
 * completion, and — critically — does not make the job visible to the
 * orchestrator. A prompt the Cockpit did not queue is a prompt no Cockpit
 * control can cancel or release: the "release stuck" button truthfully reports
 * "nothing stuck" while the card sits pinned, because it can only reach jobs the
 * job ledger owns.
 *
 * That failure has happened. It is the reason this scanner exists.
 *
 * So the rule is not "hold the lease" but "go through the orchestrator", and
 * every submitter must be classified accordingly. `scan-ui-controls` closed this
 * loop for UI controls and `scan-module-reachability` for library modules; this
 * closes it for the one action that can take the machine down.
 */

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdirSync } from "node:fs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The transport itself — it is allowed to define the call it is named for. */
const TRANSPORT = "lib/comfy/client.ts";

const SUBMIT = /\bqueuePrompt(WithId)?\s*\(/;
const MENTION = /\bqueuePrompt(WithId)?\b/;

/*
 * THE TRANSPORT CAN BE REACHED THREE WAYS, and this scanner used to see one.
 *
 * Proven by mutation on 2026-08-23. Each of these passed the guard 5/0:
 *
 *   1. AN UNTRACKED FILE. The enumeration was `git ls-files`, which lists the
 *      INDEX. A scratch script, a work-in-progress module, anything not yet
 *      `git add`ed, could import queuePrompt and call it with no prepareEngine
 *      and no lease, and this said nothing. The same file caught fire the moment
 *      it was staged, which is exactly backwards: the dangerous moment is while
 *      you are experimenting, not after you have committed.
 *   2. AN ALIASED IMPORT. `import { queuePrompt as submitGraph }` satisfies
 *      MENTION, so the file is not skipped, but SUBMIT never matches the
 *      `submitGraph(` call site.
 *   3. A RAW FETCH. Posting straight to `${COMFY_URL}/prompt` never mentions
 *      queuePrompt at all.
 *
 * AGENTS.md calls an unledgered prompt "the action that can take the machine
 * down": ~24 GB pinned on a 32 GB card that no Cockpit control can release.
 * A guard on that must not be evadable by forgetting to stage a file.
 */

/** Every .ts/.mjs in the working tree, index or not. */
/*
 * SKIPPED AT THE ROOT ONLY, except the two that are real at any depth.
 *
 * Found 2026-08-27: the skip list was applied at EVERY depth, and one of its
 * entries is "build". So `app/api/projects/[projectId]/storyboard-board/build/`
 * -- an ordinary route segment named after what it does -- was never walked, and
 * nothing inside it was scanned at all.
 *
 * On THIS scanner that is a hole in the GPU closed set: a file calling
 * queuePrompt from any directory named build, dist or coverage was invisible,
 * and the guard stayed green. It is the same class of defect as the
 * git-ls-files version recorded above, which this scanner was changed to fix --
 * a guard that can be evaded by where a file happens to sit.
 *
 * `node_modules` and `.git` stay skipped everywhere, because nested ones are
 * genuinely build artifacts wherever they appear. The rest are root artifacts
 * of THIS project and are only meaningful at the root.
 */
const ROOT_ONLY_SKIP = new Set([".next", "dist", "build", "coverage"]);
const ALWAYS_SKIP = new Set(["node_modules", ".git"]);

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ALWAYS_SKIP.has(entry.name)) continue;
    if (dir === ROOT && ROOT_ONLY_SKIP.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(abs, out);
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".mjs")) {
      out.push(path.relative(ROOT, abs));
    }
  }
  return out;
}

export function scanComfySubmitters() {
  const tracked = walkSourceFiles(ROOT);

  const found = [];
  for (const file of tracked) {
    if (file === TRANSPORT) continue;
    // Tests reference the call to ASSERT on it; they never reach a GPU. Including
    // them would bury the handful of real submitters in noise.
    if (file.startsWith("tests/")) continue;
    let body;
    try {
      body = readFileSync(path.join(ROOT, file), "utf8");
    } catch {
      continue;
    }
    // MENTION is the cheap pre-filter. A raw POST to /prompt never mentions the
    // function at all, so it gets its own gate below rather than riding this one.
    /*
     * Anchored on the ComfyUI HOST, not on the word "prompt". A first cut matched
     * any URL ending /prompt and flagged lib/api-client.ts, whose
     * `.../shots/${id}/prompt-candidates` is a cockpit route and reaches no GPU.
     * A scanner that cries wolf gets ignored, and an ignored scanner protects
     * nothing -- the same reasoning this file already applies to comments.
     *
     * COMFY_URL is the only HTTP knob for the engine (AGENTS.md), so a POST that
     * builds its URL from it, or hard-codes the :8188 default, is the real shape.
     */
    const postsRawPrompt =
      /\bfetch\s*\(/.test(body)
      && /\/prompt(?=["'`?\s])/.test(body)
      && /COMFY_URL|127\.0\.0\.1:8188|localhost:8188/.test(body);
    if (!MENTION.test(body) && !postsRawPrompt) continue;

    // A comment naming the function is not a submission path. Strip line and
    // block comments before deciding, so prose about `queuePrompt` does not
    // make a file look dangerous — a scanner that flags documentation gets
    // ignored, and an ignored scanner protects nothing.
    const code = body
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
      .join("\n");
    /*
     * An alias binds the transport under another name, so the call site no
     * longer says queuePrompt. Resolve the local name from the import and look
     * for THAT being called.
     */
    const aliased = [...code.matchAll(/\bqueuePrompt(?:WithId)?\s+as\s+([A-Za-z_$][\w$]*)/g)]
      .map((m) => m[1]);
    const callsAlias = aliased.some((name) =>
      new RegExp(`\\b${name}\\s*\\(`).test(code));

    if (!SUBMIT.test(code) && !callsAlias && !postsRawPrompt) continue;

    found.push({
      file,
      /** How this file reaches ComfyUI, so an evasion is named rather than hidden. */
      via: SUBMIT.test(code) ? "queuePrompt" : callsAlias ? "aliased-import" : "raw-fetch",
      prepares: /\bprepare(Engine|HeavyLibraryEngine|WorkflowPackageEngine)\s*\(/.test(code),
      leases:
        /\b(withDirectHeavyGpu|reserveDirectHeavyGpu|claimLtxSlotGuarded|claimLtxSlot)\s*\(/.test(code),
      renewsLease: /\brenewLtxSlot\s*\(/.test(code),
    });
  }
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

/* ================================================================
 * TRAINER SPAWNS (issue #181, 2026-09-28). The other process that can take
 * the whole GPU pool: a LoRA trainer. It is started by ONE module and nowhere
 * else, so that everything that starts one holds the heavy slot, has run the
 * guardian's external-trainer row, gives it a scope of its own and a watchdog,
 * and records it on the ledger where the sync guard and /api/queue see it.
 *
 *   TRAINER_SPAWN_OWNERS   may start a trainer process: the Cockpit's one
 *                          owner module (it starts the supervisor), the
 *                          supervisor itself (it starts the trainer), and the
 *                          ltx-trainer launcher, which IS that trainer and
 *                          starts one child of its own: the vendor's
 *                          scripts/preprocess.py with the trainer's python,
 *                          inside the supervised process group (2026-11-13).
 *                          LTX_LAUNCHER_CHILD holds it to exactly that.
 *   TRAINER_LAUNCH_CALLERS may use the owner's launch (call it, or pass it
 *                          as a dependency): the GPU worker's training runner,
 *                          inside the slot it holds.
 *
 * A file SPAWNS when it can start a process (TS/JS: it imports
 * child_process, under any name, which is what makes an aliased spawn
 * visible; Python: subprocess or os.exec/spawn/fork; shell: a line that runs
 * python, systemd-run, nohup or exec) AND its code (comments stripped) names a
 * trainer. A TS/JS file also names one when it reaches for the backend seam
 * (lib/training/trainer-backends), which hands out a trainer's command line
 * without any trainer's name in it: it imports that module, calls a
 * backend's `.argv(`, or reads `install.python` or `install.entry`. (Review
 * of 2026-09-28: a spawner that took its argv from the seam, and a Python
 * script given the trainer's path as an argument, both passed with no
 * violation.) Unlike the ComfyUI list above, which is an inventory classified by
 * tests/comfy-submitter-guard.test.mjs, this one FAILS the CLI: a trainer
 * spawned anywhere else is a second, unguarded GPU owner.
 * ================================================================ */

export const TRAINER_SPAWN_OWNERS = Object.freeze([
  "lib/training/trainer-process-server.ts",
  "scripts/trainer/trainer_supervisor.py",
  "scripts/trainer/ltx_trainer_launch.py",
]);

/**
 * The ltx-trainer launcher may start exactly one kind of process: the vendor's preprocessing, with its own python
 * (sys.executable), as a separate process so the 26 GB text encoder leaves the pool before training loads the
 * transformer. Every subprocess/os spawn in it must be this call; anything else is a violation.
 */
export const LTX_LAUNCHER = "scripts/trainer/ltx_trainer_launch.py";
const LTX_LAUNCHER_CHILD = /subprocess\.run\(\[sys\.executable, "scripts\/preprocess\.py", str\(vendor_config\)\], cwd=spec\["trainerCwd"\], check=True\)/g;
const PY_SPAWN = /\bsubprocess\.\w+\(|\bos\.(exec|spawn|fork|posix_spawn|system|popen)\w*\(/g;

export const TRAINER_LAUNCH_CALLERS = Object.freeze([
  "lib/training/training-job-server.ts",
]);

const TRAINER_MARKER = /trainer_supervisor|SUPERVISOR_SCRIPT|ai-toolkit|ltx-trainer|ltx_trainer|run_train\.py|\brun\.py\b|trainers\/runs|\/trainers\//;
/* TS/JS only: the backend seam, which yields a trainer's argv with no trainer named in the caller. */
const TRAINER_SEAM = /trainer-backends(\.ts)?["'`]|\.argv\s*\(|\binstall\.(python|entry)\b/;
/* Any use of the name, called or passed: `launch: launchTrainerSupervisor` is a launch too. */
const LAUNCH_USE = /\blaunchTrainerSupervisor\b/;
/* This scanner names the markers it looks for; it starts no trainer. */
const TRAINER_SCAN_SELF = "scripts/scan-comfy-submitters.mjs";
/**
 * TRAINER INSTALLERS (2026-12-02): a script that BUILDS a trainer's environment runs that environment's python for
 * pip, freezes and import checks, so its lines name a trainer and a python together. It is not a spawn when it hides
 * the GPU from every step and never names a training entry point; a listed installer that breaks either rule is
 * reported as a trainer spawn again (tests/comfy-submitter-guard.test.mjs).
 */
export const TRAINER_INSTALLERS = Object.freeze(["scripts/spark/setup-trainers.sh"]);
const INSTALLER_HIDES_GPU = /^export CUDA_VISIBLE_DEVICES=""/m;
const TRAINING_ENTRY = /\brun\.py\b|run_train\.py|trainer_supervisor|SUPERVISOR_SCRIPT|scripts\/train\.py|scripts\/preprocess\.py|ltx_trainer_launch|trainers\/runs/;
export function trainerInstallerIsInert(code) {
  return INSTALLER_HIDES_GPU.test(code) && !TRAINING_ENTRY.test(code);
}

function walkAll(root, dir = root, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ALWAYS_SKIP.has(entry.name)) continue;
    if (dir === root && ROOT_ONLY_SKIP.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkAll(root, abs, out);
    else if (/\.(ts|tsx|mts|mjs|js|cjs|sh|py)$/.test(entry.name)) out.push(path.relative(root, abs).split(path.sep).join("/"));
  }
  return out;
}

function stripComments(file, body) {
  if (/\.(sh|py)$/.test(file)) {
    return body.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n")
      .replace(/("""|''')[\s\S]*?\1/g, "");
  }
  return body
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

function canSpawn(file, code) {
  if (file.endsWith(".py")) return /\bsubprocess\b|\bos\.(exec|spawn|fork|posix_spawn|system|popen)/.test(code);
  if (file.endsWith(".sh")) {
    return code.split("\n").some((line) => /\b(python3?|systemd-run|nohup|exec|setsid)\b/.test(line) && TRAINER_MARKER.test(line));
  }
  return /["'](node:)?child_process["']/.test(code) || /\bBun\.spawn\b/.test(code);
}

/**
 * Every trainer spawn and every call of the owner's launch in `root`, and the
 * ones that are not allowed. Tests are skipped: they start the fake trainer on
 * purpose and never reach a GPU.
 */
export function scanTrainerSpawns(root = ROOT) {
  const spawners = [];
  const launchers = [];
  const launcherStrays = [];
  for (const file of walkAll(root)) {
    if (file.startsWith("tests/") || file === TRAINER_SCAN_SELF) continue;
    let body;
    try {
      body = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    const code = stripComments(file, body);
    const namesTrainer = TRAINER_MARKER.test(code) || (!/\.(sh|py)$/.test(file) && TRAINER_SEAM.test(code));
    if (namesTrainer && canSpawn(file, code) && !(TRAINER_INSTALLERS.includes(file) && trainerInstallerIsInert(code))) spawners.push(file);
    if (file === LTX_LAUNCHER && (code.match(PY_SPAWN) ?? []).length !== (code.match(LTX_LAUNCHER_CHILD) ?? []).length) launcherStrays.push(file);
    if (LAUNCH_USE.test(code) && !TRAINER_SPAWN_OWNERS.includes(file)) launchers.push(file);
  }
  return {
    spawners: spawners.sort(),
    launchers: launchers.sort(),
    violations: [
      ...spawners.filter((file) => !TRAINER_SPAWN_OWNERS.includes(file)).map((file) => ({ file, why: "starts a trainer process outside the one owner module" })),
      ...launchers.filter((file) => !TRAINER_LAUNCH_CALLERS.includes(file)).map((file) => ({ file, why: "calls launchTrainerSupervisor outside the GPU worker's training runner" })),
      ...launcherStrays.map((file) => ({ file, why: "the ltx-trainer launcher starts something other than the vendor's preprocessing" })),
    ],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = scanComfySubmitters();
  console.log(`${found.length} file(s) submit prompts to ComfyUI\n`);
  for (const s of found) {
    const marks = [
      s.prepares ? "prepare" : null,
      s.leases ? "lease" : null,
      s.renewsLease ? "renews" : null,
    ].filter(Boolean).join(" ");
    console.log(`  ${marks ? marks.padEnd(22) : "(no guardian call)".padEnd(22)} ${s.file}`);
  }
  const trainers = scanTrainerSpawns();
  console.log(`\n${trainers.spawners.length} file(s) start a trainer process; ${trainers.launchers.length} call its launch\n`);
  for (const file of trainers.spawners) console.log(`  spawns                 ${file}`);
  for (const file of trainers.launchers) console.log(`  launches               ${file}`);
  if (trainers.violations.length > 0) {
    console.error(`\n${trainers.violations.length} trainer spawn(s) outside the owner:`);
    for (const violation of trainers.violations) console.error(`  ${violation.file}: ${violation.why}`);
    process.exit(1);
  }
}
