#!/usr/bin/env node
/**
 * profile-decision — the OPERATOR's explicit admit_profile / retire_profile action for the export profile
 * adaptive-pcm/v1 (docs/riemann/06 §5, docs/riemann/11 §9). Run it on the serving host, against the Studio's own
 * routes; it is a plain HTTP client (no app imports, no database access) and sends no browser headers, which is what
 * POST /api/riemann/decisions requires (a page's request is refused as operator_only).
 *
 *   node scripts/riemann/profile-decision.mjs status [--server http://127.0.0.1:3000] [--source <artifactId>]
 *   node scripts/riemann/profile-decision.mjs admit --evidence-run <runId> --max-input-bytes <n> \
 *        --operator "<label>" --rationale "<why>" --acknowledge encode-cost,small-corpus,flac-baseline,not-general-codec
 *   node scripts/riemann/profile-decision.mjs retire --admission <decisionId> --operator "<label>" --rationale "<why>"
 *
 * The server verifies everything (the cited run's report is re-hashed and the frozen H-CMP-2 rule re-applied); this
 * client only states the decision. It reads the profile's current decision first and sends it as
 * expectedCurrentDecisionId, so a decision made in the meantime is refused, not overwritten. --json prints the route's
 * response. Exit: 0 recorded/read, 2 usage, 4 refused by the server, 5 the server could not be reached.
 */
import { randomUUID } from "node:crypto";
import process from "node:process";
import { fileURLToPath } from "node:url";

const API = "riemann-api/v1";
const PROFILE = "adaptive-pcm/v1";
const USAGE = `usage:
  profile-decision status [--server URL] [--source ARTIFACT_ID] [--json]
  profile-decision admit --evidence-run RUN_ID --max-input-bytes N --operator LABEL --rationale TEXT --acknowledge IDS [--server URL] [--json]
  profile-decision retire --admission DECISION_ID --operator LABEL --rationale TEXT [--server URL] [--json]`;

function parse(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--json") { opts.json = true; continue; }
    if (!a.startsWith("--") || i + 1 >= rest.length) return null;
    opts[a.slice(2)] = rest[++i];
  }
  return { command, opts };
}

/** Runs one command; `io.fetch` and the writers are injectable for tests. Returns the exit code. */
export async function run(argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(s));
  const err = io.stderr ?? ((s) => process.stderr.write(s));
  const doFetch = io.fetch ?? globalThis.fetch;
  const parsed = parse(argv);
  if (!parsed || !["status", "admit", "retire"].includes(parsed.command)) { err(`${USAGE}\n`); return 2; }
  const { command, opts } = parsed;
  const server = (opts.server ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
  const call = async (method, path, body) => {
    const headers = { accept: "application/json" };
    if (body) { headers["content-type"] = "application/json"; headers["idempotency-key"] = `profile-decision-${randomUUID()}`; }
    const response = await doFetch(`${server}${path}`, { method, headers, body: body ? JSON.stringify({ apiVersion: API, ...body }) : undefined });
    return { status: response.status, body: await response.json() };
  };
  try {
    const query = command === "status" && opts.source ? `?artifactId=${encodeURIComponent(opts.source)}` : "";
    const read = await call("GET", `/api/riemann/profiles${query}`);
    if (read.status !== 200) { err(`status refused: ${read.body?.error?.code ?? read.status}: ${read.body?.error?.message ?? ""}\n`); return 4; }
    const profile = read.body.items.find((p) => p.profileId === PROFILE);
    if (command === "status") {
      if (opts.json) out(`${JSON.stringify(read.body)}\n`);
      else {
        out(`${PROFILE}: ${profile.state}\n`);
        out(`eligibility: ${profile.eligibility.eligible ? `eligible on run ${profile.eligibility.evidenceRunId}` : `not eligible (${profile.eligibility.reason})`}\n`);
        out(profile.admission ? `admission ${profile.admission.decisionId} by ${profile.admission.operator} at ${profile.admission.createdAt}: ${profile.admission.rationale}\n` : "no current admission\n");
        if (profile.source) out(`source ${profile.source.artifactId}: ${profile.source.eligible ? "eligible" : `not eligible (${profile.source.reason}) ${profile.source.detail ?? ""}`}\n`);
      }
      return 0;
    }
    const expectedCurrentDecisionId = profile.currentDecision ? profile.currentDecision.decisionId : null;
    let body;
    if (command === "admit") {
      for (const k of ["evidence-run", "max-input-bytes", "operator", "rationale", "acknowledge"]) if (!opts[k]) { err(`admit needs --${k}\n${USAGE}\n`); return 2; }
      body = {
        decision: "admit_profile", profileId: PROFILE, dataClass: "pcm-wav", evidenceRunId: opts["evidence-run"], scope: { maxInputBytes: opts["max-input-bytes"] },
        acknowledgedCaveats: opts.acknowledge.split(",").map((s) => s.trim()).filter(Boolean), operator: opts.operator, rationale: opts.rationale, expectedCurrentDecisionId,
      };
    } else {
      for (const k of ["admission", "operator", "rationale"]) if (!opts[k]) { err(`retire needs --${k}\n${USAGE}\n`); return 2; }
      body = { decision: "retire_profile", profileId: PROFILE, admissionId: opts.admission, operator: opts.operator, rationale: opts.rationale, expectedCurrentDecisionId };
    }
    const written = await call("POST", "/api/riemann/decisions", body);
    if (opts.json) out(`${JSON.stringify(written.body)}\n`);
    if (written.status !== 201 && written.status !== 200) {
      const e = written.body?.error ?? {};
      err(`refused: ${e.code ?? written.status} (${e.details?.reason ?? "no reason"}): ${e.message ?? ""}\n`);
      return 4;
    }
    if (!opts.json) out(`recorded ${written.body.decision.decision} ${written.body.decision.decisionId} at ${written.body.decision.createdAt}\n`);
    return 0;
  } catch (error) {
    err(`could not reach ${server}: ${error?.message ?? error}\n`);
    return 5;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await run(process.argv.slice(2));
