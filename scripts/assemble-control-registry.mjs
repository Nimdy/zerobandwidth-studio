/**
 * Assemble tests/live/control-registry.mjs from the per-surface partials, and
 * backfill each LIVE control's `coveredBy` from the endpoint it calls.
 *
 * WHY coveredBy IS DERIVED AND NOT HAND-WRITTEN
 *
 * The registry's promise is that every live control is backed by a test that
 * actually runs. If a human typed the test name into 73 entries, the entries
 * would drift from the tests the first time one was renamed, and the coverage
 * check would fail for a bookkeeping reason rather than a real one — which is
 * how a guard rail gets bulk-edited into meaninglessness.
 *
 * So the link is computed: ENDPOINT_COVERAGE below maps an endpoint to the live
 * tests that exercise it, and anything with no mapping is reported as an
 * UNCOVERED endpoint rather than silently given a plausible name. That report is
 * the honest output — it says exactly which parts of the UI still have no proof.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The folder holding the per-surface partials (registry-<group>.js). It used to
// default to one past session's private scratch folder; it is now always named.
const SCRATCH = process.env.ZB_REGISTRY_PARTS;
if (!SCRATCH) {
  console.error("set ZB_REGISTRY_PARTS to the folder that holds the registry-<group>.js partials");
  process.exit(1);
}

const GROUPS = ["shot-card", "ltx", "scene", "project", "timeline", "director"];

/**
 * endpoint (normalised) -> the live test(s) that drive it.
 *
 * Matching is by normalised endpoint string: method + path with concrete ids
 * replaced by their bracket placeholders. A control whose endpoint is not here
 * is not silently covered — it is listed as a gap.
 */
const ENDPOINT_COVERAGE = {
  "POST /api/projects": "a project is created and readable back with its defaults",
  "PATCH /api/projects/[projectId]":
    "every project setting the producer can choose survives a write and a read|changing the project aspect reaches the shots that already exist|the render budget accepts every id it advertises and refuses one it does not",
  "DELETE /api/projects/[projectId]": "a project is listed, then gone after it is deleted",
  "GET /api/projects": "a project is listed, then gone after it is deleted",
  "GET /api/projects/[projectId]": "a project is created and readable back with its defaults",

  "POST /api/projects/[projectId]/shots": "a shot is created with server defaults and read back",
  "PATCH /api/projects/[projectId]/shots/[shotId]":
    "shot geometry, duration and fps round-trip through PATCH|the prompt and the motion prompt are separately editable|the LTX craft dials are stored per shot|scenes are made by numbering shots, and a shot can move between them|per-shot cast and location attachment is stored|a shot can override the project negative, and the override is what the render binds",
  "DELETE /api/projects/[projectId]/shots/[shotId]": "a shot is deleted and disappears from the project",
  "POST /api/projects/[projectId]/shots/reorder":
    "shots can be reordered and the order is what the timeline reads",
  "POST /api/projects/[projectId]/shots/[shotId]/review":
    "a review is refused until there is something to review|a producer can review the take that was actually rendered",

  "POST /api/projects/[projectId]/shots/[shotId]/keyframe/render":
    "a keyframe renders through the governed route",
  "POST /api/comfy/render": "a second heavy render is REFUSED while one is in flight",
  "GET /api/gpu/busy": "the app can say whether the GPU is busy",

  "GET /api/director": "the Director reports its own authority, and it is the fenced one",
  "POST /api/director": "a re-check runs the validators and returns findings the panel can render",
  "POST /api/director/chat":
    "the Director answers a question with evidence, and says whether the brain spoke",
  "POST /api/director/feedback":
    "reward feedback IS accepted — the learning loop is not fenced off|finding status stays validator-owned — a client cannot mark its own finding resolved",
  "POST /api/director/execute": "every Director mutation route refuses, in words a producer can read",
  "POST /api/director/autonomy": "every Director mutation route refuses, in words a producer can read",

  "PUT /api/projects/[projectId]/scene-look": "scene cast attachment refuses a body with no scene number",
  "POST /api/projects/[projectId]/scenes/reorder": "scenes are reordered by scene number, and the shots follow",
  "POST /api/projects/[projectId]/director":
    "the project Director answers in-context and changes nothing|the project Director refuses an empty question",
  "POST /api/projects/[projectId]/export": "export refuses a project with nothing rendered",
  "POST /api/projects/[projectId]/shots/[shotId]/render-stop":
    "stopping a render on an idle shot is refused or a no-op, never a lie",
  "POST /api/projects/[projectId]/shots/[shotId]/render-failed":
    "marking a shot render-failed clears it out of flight",
  "POST /api/projects/[projectId]/shots/[shotId]/prompt-candidates":
    "prompt candidates are listed, and accepting an unknown one is refused",
  "POST /api/projects/[projectId]/shots/[shotId]/prompt-candidates/[candidateId]/accept":
    "prompt candidates are listed, and accepting an unknown one is refused",
  "POST /api/projects/[projectId]/shots/[shotId]/restore-take":
    "restoring a take a shot does not have is refused",
  "POST /api/projects/[projectId]/shots/[shotId]/approve": "approving a shot with nothing rendered is refused",

  // Scene Builder Studio and the batch/candidate lanes. These are multi-step
  // session flows; the live tests prove each endpoint is REAL and FAILS CLOSED
  // rather than driving the whole flow, which needs source images and the GPU.
  // That is the property the registry needs — a control wired to a route that
  // does not exist looks identical in the UI to one that works.
  "POST /api/projects/[projectId]/scene-builder/studio":
    "the Scene Builder Studio session endpoint is real and validates its input",
  "POST /api/projects/[projectId]/scene-builder/studio/[sessionId]/shot-plan":
    "every Scene Builder Studio sub-route rejects a session that does not exist",
  "DELETE /api/projects/[projectId]/scene-builder/studio/[sessionId]/shot-plan":
    "every Scene Builder Studio sub-route rejects a session that does not exist",
  "POST /api/projects/[projectId]/scene-builder/studio/[sessionId]/adopt":
    "every Scene Builder Studio sub-route rejects a session that does not exist",
  "PATCH /api/projects/[projectId]/scene-builder/studio/[sessionId]/style-anchor":
    "every Scene Builder Studio sub-route rejects a session that does not exist",
  "POST /api/projects/[projectId]/scene-builder/studio/[sessionId]/style-proof/runs":
    "every Scene Builder Studio sub-route rejects a session that does not exist",
  "POST /api/projects/[projectId]/scene-builder/studio/[sessionId]/style-proof/runs/[runId]/decision":
    "every Scene Builder Studio sub-route rejects a session that does not exist",
  "DELETE /api/projects/[projectId]/scene-builder/studio/analysis/[batchId]":
    "the Studio analysis batch delete rejects a batch that does not exist",
  "POST /api/projects/[projectId]/scene-builder": "the Scene Builder plan endpoint is real",
  "POST /api/projects/[projectId]/shots/[shotId]/keyframe/render/conditioned":
    "the conditioned keyframe lane refuses a shot that does not exist",
  "DELETE /api/projects/[projectId]/shots/[shotId]/take": "deleting a take that does not exist is refused",
  "DELETE /api/projects/[projectId]/render-batch":
    "cancelling a render batch that is not running is refused or a no-op",
  "GET /api/projects/[projectId]/render-batch":
    "the render batch endpoint answers without starting work on a GET",
};

/** Reduce a concrete endpoint to its route shape so ids do not defeat matching. */
function normaliseEndpoint(raw) {
  if (!raw) return "";
  let s = String(raw).trim().replace(/\s+/g, " ");
  // Some entries carry a trailing note after the path; keep method + path only.
  const m = /^([A-Z]+)\s+(\/[^\s(]+)/.exec(s);
  if (!m) return s;
  let [, method, route] = m;
  route = route
    .replace(/\{([a-zA-Z]+)\}/g, "[$1]")
    .replace(/\/:([a-zA-Z]+)/g, "/[$1]")
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/[projectId]")
    .replace(/\?.*$/, "")
    .replace(/\/$/, "");
  return `${method} ${route}`;
}

const parts = [];
const missing = [];
for (const group of GROUPS) {
  const file = path.join(SCRATCH, `registry-${group}.js`);
  if (!existsSync(file)) {
    missing.push(group);
    continue;
  }
  parts.push({ group, body: readFileSync(file, "utf8").trim() });
}
if (missing.length) {
  console.error(`missing partials: ${missing.join(", ")}`);
  process.exitCode = 1;
}

// Parse each partial by evaluating it as an object literal. This is the honest
// check that the generated text is real JavaScript rather than something that
// only looks like it — a syntax error here must fail the build loudly, not
// produce a half-registry.
const merged = {};
const provenance = {};
for (const { group, body } of parts) {
  let obj;
  try {
    obj = new Function(`"use strict"; return {${body}};`)();
  } catch (error) {
    console.error(`registry-${group}.js does not parse: ${error.message}`);
    process.exitCode = 1;
    continue;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key in merged) {
      console.error(`duplicate key ${key} (in ${provenance[key]} and ${group})`);
      process.exitCode = 1;
    }
    merged[key] = value;
    provenance[key] = group;
  }
}

// Backfill coveredBy for LIVE entries.
const uncovered = new Map();
for (const [key, entry] of Object.entries(merged)) {
  if (entry.bucket !== "LIVE") continue;
  const normalised = normaliseEndpoint(entry.endpoint);
  const covered = ENDPOINT_COVERAGE[normalised];
  if (covered) {
    entry.coveredBy = covered;
  } else {
    uncovered.set(normalised, (uncovered.get(normalised) ?? 0) + 1);
    delete entry.coveredBy;
  }
}

const HEADER = readFileSync(path.join(ROOT, "tests/live/control-registry.header.mjs"), "utf8");
const serialised = Object.entries(merged)
  .map(([key, entry]) => {
    const fields = Object.entries(entry)
      .map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`)
      .join("\n");
    return `  ${JSON.stringify(key)}: {\n${fields}\n  },`;
  })
  .join("\n");

writeFileSync(
  path.join(ROOT, "tests/live/control-registry.mjs"),
  `${HEADER}\nexport const CONTROLS = {\n${serialised}\n};\n\nexport const BUCKETS = ["LIVE", "LOCAL", "PAUSED", "DEAD"];\n\n/** Entries whose bucket demands each supporting field. */\nexport const REQUIRED_FIELDS = {\n  LIVE: ["endpoint", "effect", "coveredBy"],\n  LOCAL: ["why"],\n  PAUSED: ["gate"],\n  DEAD: ["proof"],\n};\n\nexport function entriesByBucket(bucket) {\n  return Object.entries(CONTROLS).filter(([, v]) => v.bucket === bucket);\n}\n`,
);

const tally = {};
for (const e of Object.values(merged)) tally[e.bucket] = (tally[e.bucket] ?? 0) + 1;
console.log(`${Object.keys(merged).length} controls:`, tally);
if (uncovered.size) {
  console.log(`\n${uncovered.size} LIVE endpoint(s) with no live test — these are the real gaps:`);
  for (const [endpoint, n] of [...uncovered].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(3)} control(s)  ${endpoint}`);
  }
}
