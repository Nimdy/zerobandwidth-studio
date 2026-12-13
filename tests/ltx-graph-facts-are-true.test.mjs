/**
 * THE CAPABILITY AUDIT MUST BE TRUE OF THE GRAPH IT DESCRIBES.
 *
 * `LTX_SHOT_GRAPH_FACTS` is shown to a producer, in the shot configuration
 * panel, under the words "These are visible facts, not editable Shot controls."
 * Every string in it is hand-typed, and until now nothing checked one against
 * the template it claims to describe. A package could say "joint audio" with no
 * audio node in the graph and the panel would say it anyway.
 *
 * That is the CLAIMS failure class AGENTS.md names — "assert against the VALUE,
 * not the prose" — and this repo has already paid for it twice in shipped tests:
 * `tests/public-feature-matrix.test.mjs` asserted the string
 * "| Legacy render batches | Paused |" and passed for the whole period the flag
 * was `true`, and a second test pinned copy promising a reference sheet the
 * render discards.
 *
 * So this reads each package's TEMPLATE BYTES and asserts the structural claims
 * its facts make. It does not check style, tone or completeness; it checks the
 * handful of claims that are decidable from the graph, and REPORTS its own
 * coverage so a fact nobody can check is visible rather than silently trusted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const { LTX_SHOT_GRAPH_FACTS } = await import("@/lib/projects/ltx-shot-configuration");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

const REPO = process.cwd();

function graphFor(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((e) => e.id === packageId);
  if (!entry) return null;
  return JSON.parse(readFileSync(path.join(REPO, "templates", entry.relativePath), "utf8"));
}

const classCount = (graph, classType) =>
  Object.values(graph).filter((node) => node?.class_type === classType).length;

/**
 * claim keyword -> what the graph must show for it to be true.
 *
 * Deliberately narrow. Each entry is a claim a producer could act on and that
 * the graph settles outright; anything vaguer is left to the coverage report
 * rather than guessed at.
 */
const CHECKS = [
  {
    match: /two-pass sampling|two-stage/i,
    label: "two-pass sampling",
    holds: (g) => classCount(g, "SamplerCustomAdvanced") >= 2,
    why: "claims two passes; the graph has fewer than two samplers",
  },
  {
    match: /single-stage (decode|sampling)/i,
    label: "single-stage",
    holds: (g) => classCount(g, "SamplerCustomAdvanced") === 1,
    why: "claims a single stage; the graph does not have exactly one sampler",
  },
  {
    match: /joint audio/i,
    label: "joint audio",
    holds: (g) => classCount(g, "LTXVEmptyLatentAudio") >= 1 && classCount(g, "LTXVAudioVAEDecode") >= 1,
    why: "claims joint audio; the graph has no audio latent or no audio decode",
  },
  /*
   * The A2V lane's replacement for "joint audio", and the reason it needs its
   * own check: the claim is about what is ABSENT (no generator, no decode) as
   * much as what is present, and an absence is exactly what a hand-typed fact
   * gets away with. All three halves are decidable from the bytes.
   */
  {
    match: /given audio/i,
    label: "given audio, frozen",
    holds: (g) =>
      classCount(g, "LTXVAudioVAEEncode") >= 1
      && classCount(g, "SetLatentNoiseMask") >= 2
      && Object.values(g)
        .filter((node) => node?.class_type === "SolidMask")
        .every((node) => node.inputs?.value === 0)
      && classCount(g, "LTXVEmptyLatentAudio") === 0,
    why: "claims the audio is given and frozen; the graph either does not encode it, does not mask it to zero on both stages, or still makes an empty audio latent",
  },
  {
    match: /muxed unchanged/i,
    label: "waveform muxed unchanged",
    holds: (g) => {
      if (classCount(g, "LTXVAudioVAEDecode") !== 0) return false;
      const trim = Object.entries(g).find(([, node]) => node?.class_type === "TrimAudioDuration")?.[0];
      const create = Object.values(g).find((node) => node?.class_type === "CreateVideo");
      return Boolean(trim) && Array.isArray(create?.inputs?.audio) && create.inputs.audio[0] === trim;
    },
    why: "claims the trimmed waveform is muxed unchanged; the graph either decodes an audio latent or CreateVideo takes its audio from something other than the trim",
  },
  {
    match: /latent 2x upscale/i,
    label: "latent 2x upscale",
    holds: (g) => classCount(g, "LTXVLatentUpsampler") >= 1,
    why: "claims a latent upscale; the graph has no LTXVLatentUpsampler",
  },
  {
    match: /frame count derived in-graph/i,
    label: "in-graph frame count",
    holds: (g) => classCount(g, "ComfyMathExpression") >= 1,
    why: "claims the frame count is derived in-graph; there is no expression node",
  },
  {
    match: /tiled decode/i,
    label: "tiled decode",
    holds: (g) => classCount(g, "VAEDecodeTiled") >= 1,
    why: "claims a tiled decode; the graph decodes some other way",
  },
  /*
   * The Spark master encode (2026-09-26). "CRF 12" is a claim about the SAVE,
   * and "8-bit 4:2:0" is the half that keeps the clip playable in a browser:
   * both are decided by two nodes' literals, so both are checked here.
   */
  {
    match: /\bsaved as H\.264\b.*\bat CRF (\d+)\b/,
    label: "master encode CRF",
    holds: (g, fact) => {
      const crf = Number(/\bat CRF (\d+)\b/.exec(fact)[1]);
      const saves = Object.values(g).filter((node) => node?.class_type === "SaveVideo");
      const creates = Object.values(g).filter((node) => node?.class_type === "CreateVideo");
      return saves.length === 1
        && saves[0].inputs?.codec === "h264"
        && saves[0].inputs?.["codec.encoding"] === "re-encode"
        && saves[0].inputs?.["codec.encoding.crf"] === crf
        && creates.length >= 1
        && creates.every((node) => node.inputs?.bit_depth === 8);
    },
    why: "claims an explicit H.264 re-encode at that CRF in 8-bit; the graph's SaveVideo or CreateVideo says otherwise",
  },
  {
    match: /CFG 1\b/i,
    label: "CFG 1",
    holds: (g) =>
      Object.values(g)
        .filter((node) => node?.class_type === "CFGGuider")
        .every((node) => node.inputs?.cfg === 1),
    why: "claims CFG 1; a guider in the graph runs at another cfg",
  },
];

test("every structural claim the capability audit makes is true of its template", () => {
  const failures = [];
  for (const [packageId, facts] of Object.entries(LTX_SHOT_GRAPH_FACTS)) {
    const graph = graphFor(packageId);
    if (!graph) {
      failures.push(`${packageId}: declares graph facts and has no template in the catalog`);
      continue;
    }
    for (const fact of facts) {
      for (const check of CHECKS) {
        if (!check.match.test(fact)) continue;
        if (!check.holds(graph, fact)) {
          failures.push(`${packageId} [${check.label}] ${check.why}\n      fact: "${fact}"`);
        }
      }
    }
  }
  assert.deepEqual(failures, [], `the panel tells a producer something its graph does not do:\n  ${failures.join("\n  ")}`);
});

test("the checks actually reach the facts, so a green result means something", () => {
  /*
   * A checker that matches nothing passes forever. This asserts COVERAGE: most
   * packages must have at least one fact a check could decide, and the total
   * number of decided claims is pinned so that silently losing the ability to
   * check them fails here rather than going quiet.
   */
  let decided = 0;
  const undecidedPackages = [];
  for (const [packageId, facts] of Object.entries(LTX_SHOT_GRAPH_FACTS)) {
    const hits = facts.flatMap((fact) => CHECKS.filter((check) => check.match.test(fact)));
    decided += hits.length;
    if (hits.length === 0) undecidedPackages.push(packageId);
  }
  assert.ok(
    decided >= 20,
    `only ${decided} structural claims are being checked; the checker has stopped reaching the facts`,
  );
  assert.ok(
    undecidedPackages.length <= 3,
    `too many packages make no checkable claim at all: ${undecidedPackages.join(", ")}`,
  );
});
