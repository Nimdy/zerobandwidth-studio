import { loadRepoLocalEnv } from "./load-repo-env.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

loadRepoLocalEnv();
const version = process.version;
const qualifiedRuntime = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

if (process.versions.node !== qualifiedRuntime.engines.node) {
  console.error(
    `Node ${version} is unqualified. The cockpit release runtime is exactly v${qualifiedRuntime.engines.node}.`,
  );
  console.error("Run: nvm install && nvm use");
  process.exit(1);
}

let npmVersion = "unavailable";
try {
  npmVersion = execFileSync("npm", ["--version"], { encoding: "utf8", timeout: 10_000 }).trim();
} catch {
  // The exact comparison below owns the failure message.
}
if (npmVersion !== qualifiedRuntime.engines.npm) {
  console.error(
    `npm ${npmVersion} is unqualified. The cockpit release runtime is exactly npm ${qualifiedRuntime.engines.npm}.`,
  );
  process.exit(1);
}

try {
  const sqlite = await import("node:sqlite");
  if (!sqlite.DatabaseSync) throw new Error("DatabaseSync export missing");
} catch (error) {
  console.error(`Node ${version} does not expose node:sqlite DatabaseSync.`);
  console.error("Upgrade/use current Node 22 LTS, then rerun: npm run db:init");
  if (error instanceof Error) console.error(error.message);
  process.exit(1);
}

// Fast QA-venv sanity (~400ms): the gate inspector dies SILENTLY when cv2 is
// clobbered (opencv-5 shadow incident, 2026-07-05) — so every dev start proves
// the one symbol the gate needs. Venv absent = warn (UI-only work is valid);
// venv present but broken = hard fail, because the QA gate would lie all day.
const venvPy = process.env.COCKPIT_PYTHON ?? path.join(process.env.HOME ?? "~", "cockpit-audio-venv", "bin", "python");
if (!existsSync(venvPy)) {
  console.warn(`QA/audio venv not found at ${venvPy} — audio analysis and the QA gate are offline. Run ./ComfyUI/setup.sh`);
} else {
  try {
    const out = execFileSync(venvPy, ["-c",
      "import importlib.metadata as md, cv2;" +
      "n=[d.metadata['Name'] for d in md.distributions() if d.metadata['Name'] and 'opencv' in d.metadata['Name'].lower()];" +
      "assert len(n)==1 and n[0]=='opencv-python-headless', f'opencv distributions: {n}';" +
      "assert hasattr(cv2,'CascadeClassifier'), f'cv2 {cv2.__version__} has no CascadeClassifier';" +
      "print('ok')",
    ], { timeout: 15_000 }).toString();
    if (!out.includes("ok")) throw new Error(out);
  } catch (error) {
    console.error("QA venv is BROKEN — the gate inspector would silently skip every shot:");
    console.error((error.stderr?.toString() || error.message || "").slice(0, 400));
    console.error("Fix: node scripts/doctor.mjs  (or re-run ./ComfyUI/setup.sh)");
    process.exit(1);
  }
}
