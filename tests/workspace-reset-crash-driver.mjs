/**
 * Runs one workspace-reset operation in a process of its own and kills that process
 * with SIGKILL at a chosen point, as a power cut or the OOM killer would: no catch
 * block, no finally, nothing written but what was already written. Used by
 * tests/workspace-reset.test.mjs to produce interrupted operations; the tool never
 * loads it.
 *
 * The kill is taken inside the clock the operation is handed (`deps.now`), which it
 * reads before every journal line and every state write. So the process dies just
 * before the first write that follows the moment the chosen condition holds, which
 * makes each crash point exact rather than a race.
 *
 *   node tests/workspace-reset-crash-driver.mjs '<JSON spec>'
 *
 * spec: { op: "apply" | "restore" | "resume", layout: resolveLayout's arguments,
 *         archiveId?, confirm?, approvedFile?, capture?, crash?: { when, ... } }
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applyReset, restoreArchive, resumeRestore } from "../scripts/workspace-reset/archive.mjs";
import { resolveLayout } from "../scripts/workspace-reset/layout.mjs";

const spec = JSON.parse(process.argv[2]);
const layout = resolveLayout(spec.layout);

function journalLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function archiveDirs() {
  if (!existsSync(layout.archiveBase)) return [];
  return readdirSync(layout.archiveBase).filter((name) => name.startsWith("ws-")).map((name) => path.join(layout.archiveBase, name));
}

function phaseOf(archiveDir) {
  try {
    return JSON.parse(readFileSync(path.join(archiveDir, "state.json"), "utf8")).phase;
  } catch {
    return null;
  }
}

const conditions = {
  // A restore's pre-restore archive is sealed, and nothing of the archive being restored has moved.
  "pre-restore-sealed": () => archiveDirs().some((dir) => dir.includes("-pre-restore-") && phaseOf(dir) === "sealed"),
  // The restore is being undone: its pre-restore archive is coming back into the workspace.
  "pre-restore-reversing": () => archiveDirs().some((dir) => dir.includes("-pre-restore-") && phaseOf(dir) === "reversing"),
  // The journal of the archive being restored holds `count` "returned" lines, or `count` "reversed" ones.
  returned: () => journalLines(spec.crash.journal).filter((line) => line.op === "returned").length >= spec.crash.count,
  // The empty fixture at `path`, which the restore replaces with its archived original, is gone.
  "fixture-removed": () => !existsSync(spec.crash.path),
  // The restore's final proof passed and is recorded (restored.json), and its state does not say so yet.
  "proof-recorded": () => existsSync(path.join(path.dirname(spec.crash.journal), "restored.json")),
  reversed: () => journalLines(spec.crash.journal).filter((line) => line.op === "reversed").length >= spec.crash.count,
  // A path an apply recreates exists after its original moved out, and is not yet journalled as created.
  "created-pending": () => existsSync(spec.crash.path) && archiveDirs().some((dir) => {
    const lines = journalLines(path.join(dir, "journal.jsonl"));
    return lines.some((line) => line.op === "moved" && `${line.root}/${line.name}` === spec.crash.entry)
      && !lines.some((line) => line.op === "created" && line.path === spec.crash.path);
  }),
};

function die() {
  process.kill(process.pid, "SIGKILL");
}

const deps = {
  now: () => {
    if (spec.crash && conditions[spec.crash.when]?.()) die();
    return new Date();
  },
  hashConcurrency: 2,
  services: {
    preflight: async () => undefined,
    stop: async () => structuredClone(spec.capture ?? {}),
    assertStopped: async () => undefined,
    start: async () => ({ started: true }),
  },
  comfy: { read: async () => ({ running: 0, pending: 0, newestPromptId: "prompt-1" }) },
  // A fresh database as small as the apply's checks allow, or a death the moment it exists.
  initDatabase: (dbPath) => {
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE fresh_marker (x TEXT)");
    db.close();
    if (spec.crash?.when === "in-init-db") die();
  },
};

if (spec.op === "apply") {
  await applyReset({ layout, confirm: spec.confirm, approved: JSON.parse(readFileSync(spec.approvedFile, "utf8")), deps });
} else if (spec.op === "restore") {
  await restoreArchive({ layout, archiveId: spec.archiveId, confirm: `RESTORE-${spec.archiveId}`, deps });
} else if (spec.op === "resume") {
  await resumeRestore({ layout, archiveId: spec.archiveId, confirm: `RESTORE-${spec.archiveId}`, deps });
} else {
  throw new Error(`Unknown operation ${spec.op}`);
}
process.stdout.write("finished\n");
