import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CORE_OMITTED_MODEL_BASENAMES,
  LOCKED_MODEL_BASENAMES,
  PUBLIC_ALPHA_MODEL_BASENAMES,
  missingModelDisposition,
} from "../scripts/doctor-model-profile.mjs";

function parseDownloadManifest(source) {
  const body = source.match(/MANIFEST=\$\(cat <<'EOF'\n([\s\S]*?)\nEOF\n\)/)?.[1];
  assert.ok(body, "download-models.sh must expose its model manifest");
  return body
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [subpath, url, gated, legacyOptional, alphaRequired, bytes, sha256] =
        line.split("|");
      assert.ok(
        subpath && url && gated && legacyOptional && alphaRequired && bytes && sha256,
        `invalid model manifest row: ${line}`,
      );
      return {
        subpath,
        legacyOptional: legacyOptional === "1",
        alphaRequired: alphaRequired === "1",
      };
    });
}

test("Doctor profile sets exactly match the downloader's auditable manifest fields", async () => {
  const manifest = parseDownloadManifest(
    await readFile("ComfyUI/download-models.sh", "utf8"),
  );
  const basenames = manifest.map((entry) => path.basename(entry.subpath)).sort();
  const publicAlpha = manifest
    .filter((entry) => entry.alphaRequired)
    .map((entry) => path.basename(entry.subpath))
    .sort();
  const coreOmitted = manifest
    .filter((entry) => entry.legacyOptional)
    .map((entry) => path.basename(entry.subpath))
    .sort();

  // 38 -> 16 on 2026-08-18: twenty-two rows were removed with their files when
  // LTX 2.3, WAN, SAM3, pose control and the Gemma 3 encoder were trimmed. This
  // guard is what caught the doctor's mirrored copy still describing them.
  // 16 -> 17 on 2026-09-03: the MSR adapter row (full profile only).
  // 17 -> 18 on 2026-09-21: Lightricks' Slow Motion Control LoRA, the one
  // official LTX 2.5 adapter this install was missing. Found by diffing Hugging
  // Face's base_model:adapter:Lightricks/LTX-2.5 listing against models/loras —
  // a check nobody had run, because the manifest had only ever been compared
  // against our own templates. Full profile only until the speed lane exists.
  assert.equal(manifest.length, 18);
  assert.deepEqual([...LOCKED_MODEL_BASENAMES].sort(), basenames);
  assert.deepEqual([...PUBLIC_ALPHA_MODEL_BASENAMES].sort(), publicAlpha);
  assert.deepEqual([...CORE_OMITTED_MODEL_BASENAMES].sort(), coreOmitted);
  // Regenerated with the trim. The six LTX 2.5 files the clip lane loads are
  // public-alpha REQUIRED now; they had all been flagged outside it while the
  // deleted 2.3 base was flagged inside — a fresh install fetched 27 GB the
  // product never used and skipped what it renders every clip through.
  assert.deepEqual(publicAlpha, [
    "ae.safetensors",
    "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
    "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
    "ltx-2.5-22b-ic-lora-ingredients-0.9.safetensors",
    "ltx-2.5-audio-vae-bf16.safetensors",
    "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
    "ltx-2.5-video-vae-bf16.safetensors",
    "qwen_2.5_vl_7b_fp8_scaled.safetensors",
    "qwen_3_4b.safetensors",
    "qwen_image_edit_2511_fp8mixed.safetensors",
    "qwen_image_vae.safetensors",
    "z_image_turbo_bf16.safetensors",
  ]);

});

test("Doctor applies the same public-alpha, full, and legacy-core boundaries", async () => {
  const manifest = parseDownloadManifest(
    await readFile("ComfyUI/download-models.sh", "utf8"),
  );

  for (const entry of manifest) {
    const basename = path.basename(entry.subpath);
    assert.deepEqual(missingModelDisposition(basename, "full"), {
      level: "fail",
      reason: "required-by-full-profile",
    });

    assert.deepEqual(
      missingModelDisposition(basename, "public-alpha"),
      entry.alphaRequired
        ? { level: "fail", reason: "required-by-public-alpha-profile" }
        : { level: "warn", reason: "outside-public-alpha-profile" },
    );

    assert.deepEqual(
      missingModelDisposition(basename, "core"),
      entry.legacyOptional
        ? { level: "warn", reason: "omitted-by-legacy-core-profile" }
        : { level: "fail", reason: "required-by-legacy-core-profile" },
    );
  }

  assert.deepEqual(
    missingModelDisposition("future_unclassified_model.safetensors", "public-alpha"),
    { level: "fail", reason: "unclassified-model" },
  );
  assert.throws(
    () => missingModelDisposition("anything.safetensors", "mystery"),
    /Unknown model profile/,
  );
});

test("downloader defaults to public alpha and profile selection changes verified bytes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-model-profiles-"));
  const models = path.join(root, "models");
  const manifestPath = path.join(root, "models.lock");
  const exact = Buffer.from("exact bytes");
  const drift = Buffer.from("wrong bytes");
  assert.equal(exact.byteLength, drift.byteLength);
  const digest = createHash("sha256").update(exact).digest("hex");

  const rows = [
    `checkpoints/alpha.safetensors|https://example.invalid/alpha|0|0|1|${exact.byteLength}|${digest}`,
    `checkpoints/preserved.safetensors|https://example.invalid/preserved|0|0|0|${exact.byteLength}|${digest}`,
    `checkpoints/legacy-optional.safetensors|https://example.invalid/optional|0|1|0|${exact.byteLength}|${digest}`,
  ];
  await writeFile(manifestPath, `${rows.join("\n")}\n`);
  await mkdir(path.join(models, "checkpoints"), { recursive: true });
  await writeFile(path.join(models, "checkpoints/alpha.safetensors"), exact);
  await writeFile(path.join(models, "checkpoints/preserved.safetensors"), drift);
  await writeFile(path.join(models, "checkpoints/legacy-optional.safetensors"), drift);

  const run = (...profileArguments) =>
    spawnSync(
      "bash",
      ["ComfyUI/download-models.sh", "--verify-only", ...profileArguments],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: {
          ...process.env,
          COMFY_MODELS_DIR: models,
          MODEL_ARTIFACT_MANIFEST_FILE: manifestPath,
        },
      },
    );

  const implicitAlpha = run();
  assert.equal(implicitAlpha.status, 0, implicitAlpha.stderr || implicitAlpha.stdout);
  assert.match(implicitAlpha.stdout, /Verifying public-alpha models/);
  assert.match(implicitAlpha.stdout, /skip \(outside public alpha\): checkpoints\/preserved/);

  const explicitAlpha = run("--public-alpha");
  assert.equal(explicitAlpha.status, 0, explicitAlpha.stderr || explicitAlpha.stdout);

  const full = run("--full");
  assert.equal(full.status, 1);
  assert.match(full.stdout, /SHA-256 DRIFT: checkpoints\/preserved/);
  assert.match(full.stdout, /SHA-256 DRIFT: checkpoints\/legacy-optional/);

  const core = run("--core");
  assert.equal(core.status, 1);
  assert.match(core.stdout, /SHA-256 DRIFT: checkpoints\/preserved/);
  assert.match(core.stdout, /skip \(legacy core optional\): checkpoints\/legacy-optional/);

  const conflicting = run("--public-alpha", "--full");
  assert.equal(conflicting.status, 2);
  assert.match(conflicting.stderr, /Choose exactly one model profile/);
});

test("Doctor and cockpit launcher propagate one explicit selected profile", async () => {
  const doctor = await readFile("scripts/doctor.mjs", "utf8");
  const cockpitUp = await readFile("cockpit-up.sh", "utf8");

  assert.match(doctor, /\?\? "public-alpha"/);
  assert.match(doctor, /verifyDoctorModelLocks\(\{[\s\S]*?profile: MODEL_PROFILE/);
  assert.match(doctor, /Choose exactly one model profile/);

  assert.match(cockpitUp, /COCKPIT_MODEL_PROFILE:-public-alpha/);
  assert.match(cockpitUp, /public-alpha\|full\|core/);
  assert.match(cockpitUp, /MODEL_PROFILE_ARGS=\("--\$MODEL_PROFILE"\)/);
  assert.match(cockpitUp, /legacy --core model profile selected/);
  assert.match(cockpitUp, /doctor\.mjs --fast "\$\{MODEL_PROFILE_ARGS\[@\]\}"/);
});
