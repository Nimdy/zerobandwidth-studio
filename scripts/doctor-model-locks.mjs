import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { missingModelDisposition } from "./doctor-model-profile.mjs";

const exec = promisify(execFile);

function lock(entry, source) {
  if (!entry.subpath || entry.subpath.startsWith("/") || entry.subpath.split("/").includes("..")
    || !/^https:\/\/huggingface\.co\//.test(entry.url)
    || !/^[1-9][0-9]*$/.test(entry.bytes) || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
    throw new Error(`Invalid ${source} model lock: ${entry.subpath ?? "missing path"}`);
  }
  return { ...entry, source, basename: path.basename(entry.subpath) };
}

export function parsePrimaryModelLocks(source) {
  const manifest = source.match(/MANIFEST=\$\(cat <<'EOF'\n([\s\S]*?)\nEOF\n\)/)?.[1];
  if (!manifest) throw new Error("Primary model manifest is missing");
  return manifest.split("\n").filter(Boolean).map((line) => {
    const fields = line.split("|");
    const [subpath, url, gated, legacyOptional, alphaRequired, bytes, sha256] = fields;
    if (fields.length !== 7 || ![gated, legacyOptional, alphaRequired].every((value) => /^[01]$/.test(value))) {
      throw new Error(`Invalid primary model lock: ${subpath}`);
    }
    return lock({ subpath, url, gated, bytes, sha256 }, "primary");
  });
}

export function parseSparkModelLocks(source) {
  return source.split("\n").filter((line) => line.trim() && !line.startsWith("#")).map((line) => {
    const fields = line.split("\t");
    const [repo, file, directory, sha256, bytes, group, requirement = "required"] = fields;
    if (fields.length < 6 || fields.length > 7 || !repo || !file || !group
      || !["required", "optional"].includes(requirement)) throw new Error(`Invalid Spark model lock: ${file}`);
    return lock({
      subpath: `${directory}/${path.basename(file)}`,
      url: `https://huggingface.co/${repo}/resolve/main/${file}`,
      gated: "0", bytes, sha256, group, requirement,
    }, "spark");
  });
}

/** The host's template requirements come from workflow-hosts.json, never a second host list. */
export function doctorModelLockPlan({ primaryLocks, sparkLocks = [], requirements, hostId, profile }) {
  const locks = new Map();
  for (const entry of [...primaryLocks, ...(hostId === "dgx-spark" ? sparkLocks : [])]) {
    const previous = locks.get(entry.basename);
    if (previous && (previous.subpath !== entry.subpath || previous.bytes !== entry.bytes || previous.sha256 !== entry.sha256)) {
      throw new Error(`Conflicting model byte locks: ${entry.basename}`);
    }
    locks.set(entry.basename, entry);
  }
  const models = new Map();
  for (const model of requirements.required.keys()) {
    const basename = path.basename(model);
    const entry = locks.get(basename);
    let disposition = missingModelDisposition(basename, profile);
    if (hostId === "dgx-spark" && entry?.source === "spark") {
      disposition = entry.requirement === "optional" && profile !== "full"
        ? { level: "warn", reason: "optional-dgx-capability" }
        : { level: "fail", reason: "required-dgx-capability" };
    }
    models.set(basename, { lock: entry, disposition });
  }
  // Retain the existing non-DGX profile boundaries for preserved locks that no
  // current template references. Explicitly off-host files are always excluded.
  const offHost = new Set([...requirements.elsewhere.keys()].map((model) => path.basename(model)));
  const selected = [...locks.values()].filter((entry) => {
    if (offHost.has(entry.basename)) return false;
    if (hostId === "dgx-spark") return models.get(entry.basename)?.disposition.level === "fail";
    return missingModelDisposition(entry.basename, profile).level === "fail";
  });
  return { models, selected };
}

export function readDoctorModelLockPlan({ repoDir, requirements, hostId, profile }) {
  return doctorModelLockPlan({
    primaryLocks: parsePrimaryModelLocks(readFileSync(path.join(repoDir, "ComfyUI/download-models.sh"), "utf8")),
    sparkLocks: hostId === "dgx-spark"
      ? parseSparkModelLocks(readFileSync(path.join(repoDir, "scripts/spark/models.tsv"), "utf8")) : [],
    requirements, hostId, profile,
  });
}

/** Reuse the existing offline SHA-256 verifier, with only this host's selected locks. */
export async function verifyDoctorModelLocks({ selected, repoDir, modelsDir, profile, env = process.env }) {
  const directory = await mkdtemp(path.join(tmpdir(), "zb-doctor-locks-"));
  try {
    const manifest = path.join(directory, "models.lock");
    await writeFile(manifest, selected.map((entry) =>
      [entry.subpath, entry.url, entry.gated, "0", "1", entry.bytes, entry.sha256].join("|")).join("\n") + "\n", { mode: 0o600 });
    return await exec(path.join(repoDir, "ComfyUI/download-models.sh"), ["--verify-only", `--${profile}`], {
      cwd: repoDir,
      env: { ...env, COMFY_MODELS_DIR: modelsDir, MODEL_ARTIFACT_MANIFEST_FILE: manifest },
      timeout: 30 * 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
