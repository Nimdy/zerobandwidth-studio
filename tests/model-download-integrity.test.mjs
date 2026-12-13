import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

async function fileTransport(root, sourcePath, partialPath) {
  const bin = path.join(root, "transport");
  const headerLog = path.join(root, "transport-headers.json");
  const token = "test-token-with-no-network-authority";
  await mkdir(bin);
  const sourceUrl = new URL(`file://${sourcePath}`).href;
  // This fixture copies exactly its isolated file bytes. It cannot make a
  // network request or substitute the production downloader's integrity checks.
  await writeFile(path.join(bin, "curl"), `#!/usr/bin/python3
import argparse,json,pathlib,shlex,shutil,sys
parser=argparse.ArgumentParser(allow_abbrev=False)
parser.add_argument('-fL',action='store_true')
parser.add_argument('--config',required=True)
parser.add_argument('--retry',required=True)
parser.add_argument('-C',required=True)
parser.add_argument('-o',required=True)
parser.add_argument('url')
args=parser.parse_args()
assert args.fL and args.retry=='3' and args.C=='-'
assert args.url==${JSON.stringify(sourceUrl)}
assert pathlib.Path(args.o).resolve()==pathlib.Path(${JSON.stringify(partialPath)}).resolve()
assert args.config=='-'
headers=[fields[-1] for line in sys.stdin.read().splitlines() if (fields:=shlex.split(line)) and fields[0]=='header']
assert headers==[${JSON.stringify(`Authorization: Bearer ${token}`)}]
assert ${JSON.stringify(token)} not in sys.argv
shutil.copyfile(${JSON.stringify(sourcePath)},args.o)
pathlib.Path(${JSON.stringify(headerLog)}).write_text(json.dumps(headers))
`, { mode: 0o755 });
  return { headerLog, env: { PATH: `${bin}:${process.env.PATH}`, HF_TOKEN: token } };
}

function productionManifest(source) {
  const body = source.match(/MANIFEST=\$\(cat <<'EOF'\n([\s\S]*?)\nEOF\n\)/)?.[1];
  assert.ok(body, "download-models.sh must expose its production manifest");
  return body.split("\n").filter(Boolean).map((row) => row.split("|"));
}

/*
 * Trimmed to the shipped set on 2026-08-30, and made a CLOSED set in the same
 * commit -- the trim is only safe because of the closure test at the bottom.
 *
 * These three allowlists had drifted into pure allowance. The proven map still
 * blessed Wan 2.2, Wan 2.1, four LTX 2.3 repos, sam3.1, the Union-Control
 * IC-LoRA and a Z-Image ControlNet; the unresolved-gated set still blessed six
 * deleted IC-LoRA effect repos including Lipdub. None appears in the manifest,
 * so none was doing anything -- but each was a pre-approved commit waiting for
 * a row to come back and use it, which is the opposite of what a lock is for. A
 * resurrected 2.3 row would have passed this suite silently.
 *
 * No revision, byte length or SHA-256 was altered here, and the byte-lock
 * ratchet below is untouched. Rows left; nothing moved.
 */
const PROVEN_HUGGING_FACE_REVISIONS = new Map([
  ["Comfy-Org/Qwen-Image-Edit_ComfyUI", "e9e85de74a8f48c1e3e2656617626348675a2f21"],
  ["Comfy-Org/Qwen-Image_ComfyUI", "46839d338df81ce625d5fae27d7e370314c0fbc9"],
  // LTX 2.5 optional prompt enhancer. Ungated, resolved to its immutable head
  // via the HF API on 2026-08-14.
  ["Comfy-Org/gemma-4", "30fa69cbd0868b551dbb7741c45975f0c4b724df"],
  // The LTX 2.5 multi-subject-reference adapter (the two-wisp lane, #130 follow-on).
  // Ungated, resolved to its immutable head via the HF API on 2026-09-03; the
  // node pack that reads it is pinned in ComfyUI/candidate-runtime.env.
  ["LiconStudio/LTX-2.5-Multiple-Subject-Reference", "013109bb28a2e13f9643e2c238d5d6efb4371f99"],
  // Z-Image turbo, its text encoder and VAE (2026-11-05). The gated
  // Comfy-Org/z_image_ComfyUI they were locked against now answers 404 even to an
  // authorized token. This ungated repository serves the same bytes: each file's
  // X-Linked-Etag and X-Linked-Size at this commit equal the unchanged byte locks.
  ["Comfy-Org/Z-Image-Turbo", "6fc90a3b1b653e935a0d175e260736de25b84df5"],
]);
/**
 * Gated repositories whose immutable revision HAS been resolved with an authorized
 * token, so their rows are pinned to a commit rather than left on `main`. This is
 * the state `docs/OPEN_SOURCE_RELEASE_GATE.md` asks every gated row to reach; being
 * gated is about who may download, not about whether the revision is provable.
 */
const PROVEN_GATED_HUGGING_FACE_REVISIONS = new Map([
  // Moved from ce298b12 to 49b093a3 on 2026-11-06: only the Gemma 4 12B int8 encoder
  // differs, replaced upstream on 2026-08-17 by the file every LTX package model
  // manifest already pins (6ce688a0..., 15372969374 bytes). The other seven
  // Lightricks/LTX-2.5 files are byte-identical at both commits.
  ["Lightricks/LTX-2.5", "49b093a39c19169a8a81721dcc541e07e945232f"],
  /* Slow Motion Control (2026-09-21), pinned at the repository revision reported
     by the Hugging Face API rather than left on resolve/main, so its byte lock
     is anchored to a commit the way this file's header asks for. */
  ["Lightricks/LTX-2.5-22b-LoRA-Slow-Motion-Control", "c7a014b985023874de6000fc791b959dbd46a0a8"],
]);

const UNRESOLVED_GATED_HUGGING_FACE_REPOS = new Set([
  // Moved off 2.3 on 2026-09-18. The 2.3-trained adapter was the only published
  // Ingredients LoRA and was run on the 2.5 transformer; Lightricks have since
  // released the 2.5 one -- same 960 tensors, identical key names and shapes, a
  // drop-in. The node pack's own example_workflows/2.5/ still names the 2.3 file,
  // which is a stale example rather than evidence that 2.3 is correct for 2.5.
  // Its six deleted siblings -- Deblur, Water Simulation, Decompression,
  // In/Outpainting, Cross-Eyed and Lipdub -- left this set on 2026-08-30 with the
  // effect lanes they served.
  "Lightricks/LTX-2.5-22b-IC-LoRA-Ingredients",
]);
test("authoritatively verified Hugging Face artifacts use immutable revisions without changing their byte locks", async () => {
  const source = await readFile("ComfyUI/download-models.sh", "utf8");
  const manifest = productionManifest(source);
  let immutableRows = 0;
  let unresolvedGatedRows = 0;

  for (const [subpath, url, gated] of manifest) {
    const match = url.match(
      /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/([^/]+)\//,
    );
    assert.ok(match, `model URL must expose a Hugging Face repository revision: ${subpath}`);
    const [, repository, revision] = match;

    if (gated === "1") {
      const provenGatedRevision = PROVEN_GATED_HUGGING_FACE_REVISIONS.get(repository);
      if (provenGatedRevision) {
        immutableRows += 1;
        assert.equal(
          revision,
          provenGatedRevision,
          `${subpath} must use the commit resolved for its gated repository`,
        );
        assert.match(revision, /^[a-f0-9]{40}$/);
        continue;
      }
      unresolvedGatedRows += 1;
      assert.ok(
        UNRESOLVED_GATED_HUGGING_FACE_REPOS.has(repository),
        `unexpected unresolved gated repository: ${repository}`,
      );
      assert.equal(
        revision,
        "main",
        `${subpath} cannot be pinned until token-authenticated artifact metadata proves its lock`,
      );
      continue;
    }

    immutableRows += 1;
    assert.equal(
      revision,
      PROVEN_HUGGING_FACE_REVISIONS.get(repository),
      `${subpath} must use the commit independently proven against its byte lock`,
    );
    assert.match(revision, /^[a-f0-9]{40}$/);
  }

  // 28 -> 12 and 10 -> 4 on 2026-08-18: twenty-two rows were removed
  // with their model files when LTX 2.3, WAN, SAM3, pose control and the Gemma 3
  // encoder were trimmed. Every surviving row keeps its original pinned revision
  // and byte lock — the counts move because rows left, not because any lock did.
  // 12 -> 13 on 2026-09-03: one ungated immutable row ADDED (the MSR adapter,
  // byte-locked from the file on this rig). No existing lock moved.
  // 13 -> 14 on 2026-09-21: the Slow Motion Control LoRA, pinned at its commit.
  // 14 -> 17 and 4 -> 1 on 2026-11-05: the three Z-Image rows left the deleted
  // gated Comfy-Org/z_image_ComfyUI (404 even with a token) for the identical bytes,
  // ungated and pinned, in Comfy-Org/Z-Image-Turbo. The byte-lock digest below is
  // unchanged, which is the proof that no lock moved.
  assert.equal(immutableRows, 17);
  assert.equal(unresolvedGatedRows, 1);

  const byteLockDigest = createHash("sha256")
    .update(
      manifest
        .map(([subpath, , , , , byteLength, sha256]) =>
          [subpath, byteLength, sha256].join("|"),
        )
        .join("\n"),
    )
    .digest("hex");
  // MOVED 2026-08-18, and only because rows LEFT. Twenty-two model rows were
  // deleted with their files (LTX 2.3, WAN, SAM3, pose ControlNet, the Gemma 3
  // encoder those 2.3 graphs used). Verified before changing this pin: of the
  // sixteen surviving rows, ZERO had their url, byte length or SHA-256 altered —
  // diffed against HEAD:ComfyUI/download-models.sh. This digest is a ratchet on
  // the LOCKS, and no lock moved; the set they cover got smaller.
  // MOVED 2026-09-03 because a row was ADDED (loras/LTX-2.5-Licon-MSR-V1): every
  // earlier row keeps its url, byte length and SHA-256; the set they cover grew by one.
  // MOVED 2026-09-18 because ONE row was REPLACED: the Ingredients IC-LoRA moved
  // from the 2.3-trained adapter to Lightricks' released 2.5 one. Its url, byte
  // length and SHA-256 all change together, by intent, and the new bytes were
  // verified on the Spark before this pin moved: 1,308,787,472 bytes,
  // ff873a5b…, 960 tensors whose key names and shapes are identical to the 2.3
  // file, so it loads as a drop-in. Every OTHER row keeps its lock untouched.
  // MOVED AGAIN 2026-09-21 because ONE row was ADDED and no existing row changed:
  // Lightricks' Slow Motion Control LoRA, the single official LTX 2.5 adapter
  // this install lacked. Its 654,474,448 bytes and 59d2b02b… come from the
  // Hugging Face API, and its URL is pinned at the repository commit rather than
  // resolve/main. The addition is the whole delta; every prior lock is untouched.
  // MOVED 2026-11-06 because ONE row was REPLACED: the Gemma 4 12B int8 text encoder,
  // 15372971786 bytes / 09a89e08... at ce298b12 -> 15372969374 bytes / 6ce688a0... at
  // 49b093a3, the vendor's 2026-08-17 file and the identity every LTX package model
  // manifest already requires. Every other row's path, length and SHA-256 is unchanged.
  assert.equal(byteLockDigest, "a68d143f1c816bfbea1401c91462b60a324c839e48f18a831046c6045f6b99c9");
});

test("every downloadable model is byte-locked and existing files are never trusted by size alone", async () => {
  const source = await readFile("ComfyUI/download-models.sh", "utf8");
  const manifest = productionManifest(source);

  assert.ok(manifest.length > 0);
  for (const row of manifest) {
    assert.equal(row.length, 7, `model lock row must have seven fields: ${row[0]}`);
    const [subpath, url, gated, legacyOptional, alphaRequired, byteLength, sha256] = row;
    assert.ok(subpath);
    assert.match(url, /^https:\/\/huggingface\.co\//);
    assert.match(gated, /^[01]$/);
    assert.match(legacyOptional, /^[01]$/);
    assert.match(alphaRequired, /^[01]$/);
    assert.match(byteLength, /^[1-9][0-9]*$/);
    assert.match(sha256, /^[a-f0-9]{64}$/);
  }

  assert.match(source, /sha256sum/);
  assert.doesNotMatch(source, /size the remote file, compare to local/);
  assert.doesNotMatch(source, /stat -c%s[^\n]*= "\$remote"/);
  assert.match(source, /\.partial/);
  assert.match(source, /ionice -c3 nice -n 19 sha256sum/);
});

test("full Doctor verifies exact locked model bytes while fast Doctor stays lightweight", async () => {
  const [source, verifier] = await Promise.all([
    readFile("scripts/doctor.mjs", "utf8"),
    readFile("scripts/doctor-model-locks.mjs", "utf8"),
  ]);

  assert.match(source, /if \(!FAST\)[\s\S]+?verifyDoctorModelLocks/);
  assert.match(verifier, /ComfyUI\/download-models\.sh/);
  assert.match(verifier, /\["--verify-only", `--\$\{profile\}`\]/);
  assert.match(source, /exact model byte lock skipped in fast mode/i);
});

test("verify-only rejects same-size byte drift without modifying the existing model", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-model-lock-"));
  const subpath = "checkpoints/fixture.safetensors";
  const destination = path.join(root, subpath);
  const expected = Buffer.from("qualified model bytes");
  const drifted = Buffer.from("unqualified-modelbyte");
  assert.equal(drifted.byteLength, expected.byteLength);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, drifted);

  const manifest = path.join(root, "models.lock");
  await writeFile(
    manifest,
    `${subpath}|https://example.invalid/fixture|0|0|1|${expected.byteLength}|${createHash("sha256").update(expected).digest("hex")}\n`,
  );

  const result = spawnSync("bash", ["ComfyUI/download-models.sh", "--verify-only"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      COMFY_MODELS_DIR: root,
      MODEL_ARTIFACT_MANIFEST_FILE: manifest,
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /SHA-256 DRIFT/);
  assert.deepEqual(await readFile(destination), drifted);
});

test("a missing model is promoted only after the downloaded bytes match the lock", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-model-download-"));
  const sourcePath = path.join(root, "source.safetensors");
  const sourceBytes = Buffer.from("exact upstream artifact bytes");
  await writeFile(sourcePath, sourceBytes);

  const subpath = "checkpoints/fixture.safetensors";
  const destination = path.join(root, "models", subpath);
  const transport = await fileTransport(root, sourcePath, `${destination}.partial`);
  const manifest = path.join(root, "models.lock");
  await writeFile(
    manifest,
    `${subpath}|${new URL(`file://${sourcePath}`).href}|0|0|1|${sourceBytes.byteLength}|${createHash("sha256").update(sourceBytes).digest("hex")}\n`,
  );

  const result = spawnSync("bash", ["ComfyUI/download-models.sh"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      COMFY_MODELS_DIR: path.join(root, "models"),
      MODEL_ARTIFACT_MANIFEST_FILE: manifest,
      ...transport.env,
    },
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(await readFile(destination), sourceBytes);
  await assert.rejects(readFile(`${destination}.partial`), { code: "ENOENT" });
});

test("a gated model passes one intact Authorization header to curl through stdin", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-model-gated-"));
  const sourcePath = path.join(root, "source.safetensors");
  const sourceBytes = Buffer.from("exact gated artifact bytes");
  await writeFile(sourcePath, sourceBytes);

  const subpath = "checkpoints/gated-fixture.safetensors";
  const destination = path.join(root, "models", subpath);
  const transport = await fileTransport(root, sourcePath, `${destination}.partial`);
  const manifest = path.join(root, "models.lock");
  await writeFile(
    manifest,
    `${subpath}|${new URL(`file://${sourcePath}`).href}|1|0|1|${sourceBytes.byteLength}|${createHash("sha256").update(sourceBytes).digest("hex")}\n`,
  );

  const result = spawnSync("bash", ["ComfyUI/download-models.sh"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      COMFY_MODELS_DIR: path.join(root, "models"),
      MODEL_ARTIFACT_MANIFEST_FILE: manifest,
      ...transport.env,
    },
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(await readFile(destination), sourceBytes);
  assert.deepEqual(JSON.parse(await readFile(transport.headerLog, "utf8")), ["Authorization: Bearer test-token-with-no-network-authority"]);
});

test("a downloaded artifact that disagrees with the lock is never installed", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-model-mismatch-"));
  const sourcePath = path.join(root, "source.safetensors");
  const receivedBytes = Buffer.from("unexpected upstream bytes");
  const expectedBytes = Buffer.from("qualified upstream bytes!");
  assert.equal(receivedBytes.byteLength, expectedBytes.byteLength);
  await writeFile(sourcePath, receivedBytes);

  const subpath = "checkpoints/fixture.safetensors";
  const destination = path.join(root, "models", subpath);
  const transport = await fileTransport(root, sourcePath, `${destination}.partial`);
  const manifest = path.join(root, "models.lock");
  await writeFile(
    manifest,
    `${subpath}|${new URL(`file://${sourcePath}`).href}|0|0|1|${expectedBytes.byteLength}|${createHash("sha256").update(expectedBytes).digest("hex")}\n`,
  );

  const result = spawnSync("bash", ["ComfyUI/download-models.sh"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      COMFY_MODELS_DIR: path.join(root, "models"),
      MODEL_ARTIFACT_MANIFEST_FILE: manifest,
      ...transport.env,
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /ARTIFACT MISMATCH/);
  await assert.rejects(readFile(destination), { code: "ENOENT" });
  await assert.rejects(readFile(`${destination}.partial`), { code: "ENOENT" });
});

test("the model allowlists are closed sets, so no deleted lane keeps a pre-approved commit", async () => {
  /*
   * The guards above ask "is this manifest row allowed?". Nothing asked the
   * reverse -- whether every allowance is still spent on a row -- so an entry
   * outlived its lane and sat there as a blessing waiting to be claimed.
   *
   * This is the closure. It is a BEHAVIOUR check, not a source scan: it reads
   * the shipped manifest and the live allowlist objects, so a stale key fails
   * here whether it was left behind or freshly pasted in.
   */
  const source = await readFile("ComfyUI/download-models.sh", "utf8");
  const used = { plain: new Set(), gatedProven: new Set(), gatedUnresolved: new Set() };
  for (const [, url, gated] of productionManifest(source)) {
    const match = url.match(/^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/([^/]+)\//);
    if (!match) continue;
    const [, repository, revision] = match;
    if (gated !== "1") used.plain.add(repository);
    else if (revision === "main") used.gatedUnresolved.add(repository);
    else used.gatedProven.add(repository);
  }

  const closed = [
    ["PROVEN_HUGGING_FACE_REVISIONS", [...PROVEN_HUGGING_FACE_REVISIONS.keys()], used.plain],
    ["PROVEN_GATED_HUGGING_FACE_REVISIONS", [...PROVEN_GATED_HUGGING_FACE_REVISIONS.keys()], used.gatedProven],
    ["UNRESOLVED_GATED_HUGGING_FACE_REPOS", [...UNRESOLVED_GATED_HUGGING_FACE_REPOS], used.gatedUnresolved],
  ];
  for (const [label, keys, spent] of closed) {
    const stale = keys.filter((repository) => !spent.has(repository));
    assert.deepEqual(
      stale,
      [],
      `${label} blesses ${stale.length} repository/ies the manifest never downloads: ` +
        `${stale.join(", ")}. Delete the entry with the lane, or the next row that ` +
        "names that repository is pre-approved on a commit nobody re-proved.",
    );
    // And the direction the other tests already cover, asserted here too so the
    // pair reads as one closed set rather than two half-guards in two files.
    const unblessed = [...spent].filter((repository) => !keys.includes(repository));
    assert.deepEqual(unblessed, [], `${label} is missing shipped repositories: ${unblessed.join(", ")}`);
  }
});
