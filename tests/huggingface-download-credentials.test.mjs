import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Every credential and byte below is synthetic. Copying the entry points into a
// disposable repository prevents a developer's real .env.local or HF cache from
// becoming test input. Transports are local scripts; they cannot access HF.
const REPO = process.cwd();
const bytes = "tiny credential transport fixture";
const sha = (value) => createHash("sha256").update(value).digest("hex");
const tokens = {
  environment: "hf_TestEnvironmentCredential00001",
  dotenv: "hf_TestDotenvCredential000000001",
  explicit: "hf_TestExplicitFileCredential0001",
  hfhome: "hf_TestHomeFileCredential0000001",
  xdg: "hf_TestXdgFileCredential00000001",
  default: "hf_TestDefaultFileCredential0001",
};

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-hf-credentials-"));
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  for (const directory of [repo, home, bin]) mkdirSync(directory, { recursive: true });
  for (const file of [
    "ComfyUI/download-models.sh", "scripts/spark/fetch-models.sh",
    "scripts/studio-host.sh", "scripts/huggingface-credentials.py",
  ]) {
    const dest = path.join(repo, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(path.join(REPO, file), dest);
  }
  const calls = path.join(root, "calls.jsonl");
  writeFileSync(calls, "");
  const transport = `#!/usr/bin/python3
import hashlib,json,os,pathlib,shlex,sys
args=sys.argv[1:]
tool=pathlib.Path(sys.argv[0]).name
headers=[]
if tool=='curl':
    assert '--config' in args and args[args.index('--config')+1]=='-', 'credential config must use stdin'
    for line in sys.stdin.read().splitlines():
        fields=shlex.split(line)
        if fields and fields[0]=='header':
            headers.append(fields[-1])
    bearer=[header.removeprefix('Authorization: Bearer ') for header in headers if header.startswith('Authorization: Bearer ')]
    assert len(bearer)==1, 'expected one intact Authorization header'
    credential=bearer[0]
    target=pathlib.Path(args[args.index('-o')+1])
else:
    assert args[0]=='download' and '--token' not in args
    credential=os.environ.get('HF_TOKEN','')
    assert credential, 'HF_TOKEN must reach HF CLI through its environment'
    target=pathlib.Path(args[args.index('--local-dir')+1])/args[2]
record={'tool':tool,'argv':args,'credential_sha256':hashlib.sha256(credential.encode()).hexdigest(),'header_count':len(headers)}
with open(os.environ['ZB_TEST_TRANSPORT_CALLS'],'a') as stream: stream.write(json.dumps(record)+'\\n')
if os.environ.get('ZB_TEST_TRANSPORT_FAIL')=='1':
    message='fixture transport refused Authorization: Bearer '+credential+' hf_AnotherSyntheticCredential00001\\n'
    sys.stdout.write(message)
    sys.stderr.write(message)
    sys.exit(22)
target.parent.mkdir(parents=True,exist_ok=True)
target.write_bytes(os.environ['ZB_TEST_TRANSPORT_BYTES'].encode())
`;
  for (const executable of ["curl", "hf"]) {
    writeFileSync(path.join(bin, executable), transport);
    chmodSync(path.join(bin, executable), 0o755);
  }
  const baseManifest = path.join(root, "models.lock");
  const sparkManifest = path.join(root, "models.tsv");
  writeFileSync(baseManifest, `loras/fixture.safetensors|https://example.invalid/fixture|1|0|1|${Buffer.byteLength(bytes)}|${sha(bytes)}\n`);
  writeFileSync(sparkManifest, `Fixture/locked\tfixture.safetensors\tloras\t${sha(bytes)}\t${Buffer.byteLength(bytes)}\tfixture\trequired\n`);
  const env = {
    PATH: `${bin}:/usr/bin:/bin`, HOME: home,
    COCKPIT_HARDWARE_PROFILE: "dgx-spark",
    MODEL_ARTIFACT_MANIFEST_FILE: baseManifest, ZB_MODELS_LIST: sparkManifest,
    ZB_MODELS_STAGE: path.join(root, "stage"), ZB_HF_BIN: path.join(bin, "hf"),
    ZB_TEST_TRANSPORT_CALLS: calls, ZB_TEST_TRANSPORT_BYTES: bytes,
  };
  const write = (relative, value) => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, value);
    return file;
  };
  const run = (program, args = [], extra = {}) => spawnSync(program, args, {
    cwd: repo, encoding: "utf8", env: { ...env, ...extra }, timeout: 20_000,
  });
  return {
    root, repo, home, env, write,
    helper: (args = [], extra = {}, input) => spawnSync("python3", ["scripts/huggingface-credentials.py", "--repo-dir", repo, ...args], {
      cwd: repo, encoding: "utf8", env: { ...env, ...extra }, input, timeout: 20_000,
    }),
    downloader: (kind, args = [], extra = {}) => run("bash", [kind === "curl" ? "ComfyUI/download-models.sh" : "scripts/spark/fetch-models.sh", ...args], {
      COMFY_MODELS_DIR: path.join(root, `${kind}-models`), ...extra,
    }),
    calls: () => readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    clean: () => rmSync(root, { recursive: true, force: true }),
  };
}

function credentials(h) {
  writeFileSync(path.join(h.repo, ".env.local"), `HF_TOKEN='${tokens.dotenv}'\n`);
  const explicit = h.write("explicit/token", `${tokens.explicit}\n`);
  const hfhome = path.dirname(h.write("hfhome/token", `${tokens.hfhome}\n`));
  const xdg = path.join(h.root, "xdg");
  h.write("xdg/huggingface/token", `${tokens.xdg}\n`);
  h.write("home/.cache/huggingface/token", `${tokens.default}\n`);
  return { HF_TOKEN: tokens.environment, HF_TOKEN_PATH: explicit, HF_HOME: hfhome, XDG_CACHE_HOME: xdg };
}

test("the shared HF resolver follows the documented precedence without printing credentials in --check", () => {
  const h = fixture();
  try {
    const env = credentials(h);
    const expect = (token) => {
      const selected = h.helper([], env);
      assert.equal(selected.status, 0, selected.stderr);
      assert.equal(selected.stdout.trim(), token);
      const checked = h.helper(["--check"], env);
      assert.equal(checked.status, 0, checked.stderr);
      assert.equal(JSON.parse(checked.stdout).configured, true);
      for (const value of Object.values(tokens)) assert.ok(!(checked.stdout + checked.stderr).includes(value));
    };
    expect(tokens.environment);
    delete env.HF_TOKEN;
    expect(tokens.dotenv);
    rmSync(path.join(h.repo, ".env.local"));
    expect(tokens.explicit);
    delete env.HF_TOKEN_PATH;
    expect(tokens.hfhome);
    delete env.HF_HOME;
    expect(tokens.xdg);
    delete env.XDG_CACHE_HOME;
    expect(tokens.default);
  } finally { h.clean(); }
});

test("placeholder credentials fall through, while literal shell syntax is never executed", () => {
  const h = fixture();
  try {
    const env = credentials(h);
    env.HF_TOKEN = "hf_xxxxxxxxxxxxxxxxx";
    assert.equal(h.helper([], env).stdout.trim(), tokens.dotenv);
    writeFileSync(path.join(h.repo, ".env.local"), "HF_TOKEN=hf_yourtokenhere\n");
    assert.equal(h.helper([], env).stdout.trim(), tokens.explicit);
    const marker = path.join(h.root, "must-not-exist");
    const literal = `hf_$(touch ${marker})\`touch ${marker}\``;
    writeFileSync(path.join(h.repo, ".env.local"), `HF_TOKEN='${literal}'\n`);
    const selected = h.helper([], {});
    if (selected.status === 0) assert.equal(selected.stdout.trim(), literal);
    else assert.ok(!(selected.stderr + selected.stdout).includes(literal));
    assert.equal(existsSync(marker), false, "dotenv values cannot execute shell substitutions");
  } finally { h.clean(); }
});

test("selected multiline credentials fail with a generic error and no secret disclosure", () => {
  const h = fixture();
  try {
    for (const credential of [`${tokens.environment}\nInjected: header`, `${tokens.environment}\rInjected: header`]) {
      const selected = h.helper([], { HF_TOKEN: credential });
      assert.notEqual(selected.status, 0);
      assert.match(selected.stderr, /single line/i);
      assert.ok(!(selected.stdout + selected.stderr).includes(tokens.environment));
    }
  } finally { h.clean(); }
});

test("both model downloaders select the same literal repo credential without placing it in argv or output", () => {
  const h = fixture();
  try {
    const env = credentials(h);
    env.HF_TOKEN = "hf_xxxxxxxxxxxxxxxxx";
    for (const kind of ["curl", "hf"]) {
      const result = h.downloader(kind, [], env);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(readFileSync(path.join(h.root, `${kind}-models/loras/fixture.safetensors`), "utf8"), bytes);
      for (const token of Object.values(tokens)) assert.ok(!(result.stdout + result.stderr).includes(token));
    }
    const calls = h.calls();
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.credential_sha256, sha(tokens.dotenv));
      for (const token of Object.values(tokens)) assert.ok(!JSON.stringify(call).includes(token));
      assert.ok(!call.argv.includes("--token"));
    }
    assert.equal(calls.find((call) => call.tool === "curl").header_count, 1);
  } finally { h.clean(); }
});

test("both model downloaders honor the HF CLI token cache when env and dotenv are absent", () => {
  const h = fixture();
  try {
    const xdg = path.join(h.root, "xdg");
    h.write("xdg/huggingface/token", `${tokens.xdg}\n`);
    for (const kind of ["curl", "hf"]) {
      const result = h.downloader(kind, [], { XDG_CACHE_HOME: xdg });
      assert.equal(result.status, 0, result.stderr + result.stdout);
    }
    assert.deepEqual(h.calls().map((call) => call.credential_sha256), [sha(tokens.xdg), sha(tokens.xdg)]);
  } finally { h.clean(); }
});

test("curl stdin configuration preserves literal quotes and backslashes in a selected credential", () => {
  const h = fixture();
  try {
    const credential = 'hf_Test"Quoted\\Credential0001';
    const result = h.downloader("curl", [], { HF_TOKEN: credential });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(h.calls()[0].credential_sha256, sha(credential));
    assert.ok(!(result.stdout + result.stderr + JSON.stringify(h.calls())).includes(credential));
  } finally { h.clean(); }
});

test("transport failures cannot expose the selected token or echoed HF tokens in output or private error logs", () => {
  const h = fixture();
  try {
    for (const kind of ["curl", "hf"]) {
      const result = h.downloader(kind, [], { HF_TOKEN: tokens.environment, ZB_TEST_TRANSPORT_FAIL: "1" });
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout + result.stderr, /hf_(?:TestEnvironmentCredential00001|AnotherSyntheticCredential00001)/);
    }
    const log = path.join(h.root, "stage/fixture/hf-errors.log");
    assert.ok(existsSync(log), "HF diagnostics remain available after redaction");
    assert.match(readFileSync(log, "utf8"), /fixture transport refused/);
    assert.doesNotMatch(readFileSync(log, "utf8"), /hf_(?:TestEnvironmentCredential00001|AnotherSyntheticCredential00001)/);
    assert.equal(statSync(log).mode & 0o077, 0, "credential-related diagnostic logs are private");
  } finally { h.clean(); }
});

test("offline verification bypasses credentials and both download transports", () => {
  const h = fixture();
  try {
    // A directory in place of .env.local plus an invalid env credential would
    // fail the resolver. Offline model verification must never invoke it.
    mkdirSync(path.join(h.repo, ".env.local"));
    const env = { HF_TOKEN: `${tokens.environment}\ninvalid`, HF_TOKEN_PATH: "/not-a-real-token-file" };
    for (const kind of ["curl", "hf"]) {
      const dest = path.join(h.root, `${kind}-models/loras/fixture.safetensors`);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
      const result = h.downloader(kind, [kind === "curl" ? "--verify-only" : "--check"], env);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.doesNotMatch(result.stderr, /credential|single line/i);
    }
    assert.deepEqual(h.calls(), []);
    assert.equal(existsSync(path.join(h.root, "stage")), false, "offline checks create no staging tree");
  } finally { h.clean(); }
});
