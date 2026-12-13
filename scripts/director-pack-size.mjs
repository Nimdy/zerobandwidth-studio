#!/usr/bin/env node
/**
 * DOES THE DIRECTOR'S CONTEXT PACK FIT A REAL BUILT FILM? (director-architecture U1, 2026-11-23)
 *
 * ## Why this exists
 *
 * Every general Director turn on a Film is built by `buildDirectorContextPack`
 * to a 4,096-token budget on the DGX Spark, and when even the smallest
 * production reading cannot fit, the builder throws and the artist gets
 * scripted guidance with no model call. The pack tests could not see whether
 * that happens on a real take: they count `characters / 4`, which prices a
 * UUID at 9 tokens where Qwen's pre-tokenizer (one token per digit) charges
 * about 25, and their largest production fixture has seven Shots. The live
 * Director evaluation runs in a project with no Shots at all. So the size of
 * the pack a 32- or 40-Shot take actually builds had only ever been ESTIMATED.
 *
 * This measures it, with the real builder, on the real takes, and writes
 * nothing to them:
 *
 *   fetch  reads each project by GET only -- its exact Director reading (the
 *          same reading the conversation route builds the pack from), its
 *          planning table, board and build preview (the program's inputs), and
 *          the character library -- into `<out>/snapshots/`, one request at a
 *          time.
 *   size   rebuilds, from those snapshots, exactly the input the route hands
 *          `answerDirectorConversation` for six fixed general messages, runs
 *          `buildDirectorContextPack` at the route's budget, and records every
 *          section's status and cost. Where 4,096 cannot hold the smallest
 *          production reading, it also finds the smallest budget that can.
 *
 * ## Counting
 *
 * `--count estimate` (the default) uses the Qwen-like estimator in
 * `tests/qwen-token-estimate.mjs`, offline. `--count verify` runs the same
 * builds and then asks the Director brain's OWN `/tokenize` (no generation)
 * for the final prompt of every pack, for the smallest pack that builds when
 * 4,096 does not, and for the sections of each project's first pack, so the
 * estimate is checked against the model that would read it. The 4B on :8090
 * is the live Director brain, so tokenize calls are sequential, memoised and
 * capped (`--max-tokenize`), and any pack whose real count lands within 3% of
 * its budget, or that `--real-build projectId:messageId` names, is rebuilt end
 * to end with the real counter. A counted call never falls back to a guess: an
 * unreadable `/tokenize` stops the run.
 *
 * ## Where to run it
 *
 * On the Spark, from a disposable checkout (never the served tree), with the
 * test runtime's flags:
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning \
 *     --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --conditions react-server \
 *     --import ./scripts/register-path-aliases.mjs scripts/director-pack-size.mjs \
 *     fetch --out <evidence dir> --projects <id,id,...>
 *   ... scripts/director-pack-size.mjs size --out <evidence dir> --label before [--count verify]
 *
 * Every Studio request is a GET; the only POST is `/tokenize` on the brain.
 * Imported modules open no real store: the script points the planning database
 * at a fresh temporary file before importing them and refuses to run inside a
 * tree that holds runtime data. What the pack's board line reads from accepted
 * design artifacts is therefore computed without them; it changes only the
 * words after "approved" in the board's one-line lead.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { qwenPromptTokens, qwenTokenEstimate } from "../tests/qwen-token-estimate.mjs";

const USAGE = "usage: director-pack-size.mjs fetch --out DIR --projects ID[,ID...] [--studio URL]\n"
  + "       director-pack-size.mjs size --out DIR --label NAME [--count estimate|verify] [--brain URL] [--context N] [--max-tokenize N] [--projects ID,...] [--messages id,...] [--real-build ID:message,...] [--save-messages DIR]";

/**
 * Six general turns that reach the context pack rather than a records answer
 * or a closed command (each is checked against the route's own predicates and
 * the result recorded). They differ in what the production reading carries:
 * quality findings, a focused Shot, a request for full records.
 */
export const DIRECTOR_PACK_SIZE_MESSAGES = Object.freeze([
  { id: "general", text: "How would you make the whole film stronger? Suggest the first change you would make." },
  { id: "constraints", text: "Suggest how to make the ending feel warmer while keeping her outfit and the order of the seasons unchanged." },
  { id: "quality", text: "Recommend how to fix the problems the quality review found, starting with the most serious defects." },
  { id: "focused", text: "Suggest how Shot 12 could feel more like early spring without changing who is in it." },
  { id: "continuity", text: "Help me check the story's continuity across the seasons: which moments break it, and how would you repair them?" },
  { id: "full-records", text: "Using the full records and receipts, recommend the next step for this film." },
]);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index];
    if (!key.startsWith("--")) throw new Error(`Unexpected argument ${key}.\n${USAGE}`);
    const value = rest[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${key} needs a value.\n${USAGE}`);
    options[key.slice(2)] = value;
    index += 1;
  }
  return { command, options };
}

const list = (value) => (value ? String(value).split(",").map((item) => item.trim()).filter(Boolean) : []);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The served tree and any tree holding runtime data are never a place to run this. */
function refuseLiveTree() {
  const here = realpathSync(process.cwd());
  if (/\/work\/zb-studio\/(?:ai-cockpit|zerobandwidth-studio)(?:\/|$)/.test(here)) throw new Error(`Refusing to run inside the served tree (${here}). Use a disposable checkout.`);
  if (existsSync(path.join(here, "data", "db.json"))) throw new Error(`Refusing to run in a tree with runtime data (${here}/data/db.json).`);
}

/* ── fetch: GET only, one request at a time ───────────────────────────────── */

async function studioGet(studio, route) {
  if (!route.startsWith("/api/")) throw new Error(`Only Studio API reads are allowed: ${route}`);
  const started = performance.now();
  const response = await fetch(`${studio}${route}`, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(300_000) });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { unparsed: text.slice(0, 2000) }; }
  return { route, method: "GET", status: response.status, ms: Math.round(performance.now() - started), fetchedAt: new Date().toISOString(), body };
}

async function fetchSnapshots(options) {
  const out = options.out, studio = options.studio ?? "http://127.0.0.1:3000";
  const projects = list(options.projects);
  if (!out || projects.length === 0) throw new Error(USAGE);
  for (const id of projects) if (!UUID.test(id)) throw new Error(`Not a project id: ${id}`);
  const root = path.join(out, "snapshots");
  mkdirSync(root, { recursive: true });
  const log = [];
  const save = (file, reading) => {
    writeFileSync(file, `${JSON.stringify(reading)}\n`);
    log.push({ route: reading.route, status: reading.status, ms: reading.ms, bytes: JSON.stringify(reading.body).length });
    console.log(`GET ${reading.route} -> ${reading.status} in ${reading.ms} ms`);
  };
  save(path.join(root, "characters.json"), await studioGet(studio, "/api/characters"));
  for (const id of projects) {
    const dir = path.join(root, id);
    mkdirSync(dir, { recursive: true });
    save(path.join(dir, "director.json"), await studioGet(studio, `/api/projects/${id}/director?mediaEvidence=exact`));
    save(path.join(dir, "planning.json"), await studioGet(studio, `/api/projects/${id}/planning`));
    save(path.join(dir, "board.json"), await studioGet(studio, `/api/projects/${id}/storyboard-board`));
    save(path.join(dir, "build.json"), await studioGet(studio, `/api/projects/${id}/storyboard-board/build`));
  }
  writeFileSync(path.join(root, "fetch.json"), `${JSON.stringify({ studio, projects, fetchedAt: new Date().toISOString(), requests: log }, null, 1)}\n`);
}

/* ── size: the route's own input, rebuilt from the snapshots ──────────────── */

function readSnapshot(file) {
  const reading = JSON.parse(readFileSync(file, "utf8"));
  if (reading.method !== "GET") throw new Error(`${file} was not a GET reading.`);
  return reading;
}

/** Counts through the brain's own tokenizer, exactly as `brainPromptTokens` frames them, with no fallback. */
function tokenizer(brain, maxCalls, framing) {
  const memo = new Map();
  const state = { calls: 0, ms: 0, pairs: [] };
  async function tokens(content) {
    if (memo.has(content)) return memo.get(content);
    if (state.calls >= maxCalls) throw new Error(`The tokenize cap (${maxCalls}) was reached; nothing was guessed.`);
    state.calls += 1;
    const started = performance.now();
    const response = await fetch(`${brain}/tokenize`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }), cache: "no-store", signal: AbortSignal.timeout(30_000) });
    state.ms += performance.now() - started;
    if (!response.ok) throw new Error(`/tokenize answered ${response.status}; the run stops rather than estimating.`);
    const body = await response.json();
    if (!Array.isArray(body.tokens)) throw new Error("/tokenize returned no token list.");
    memo.set(content, body.tokens.length);
    state.pairs.push({ chars: content.length, estimate: qwenTokenEstimate(content), real: body.tokens.length });
    return body.tokens.length;
  }
  const count = async (messages) => (await tokens(messages.map((message) => message.content).join("\n"))) + messages.length * framing;
  return { tokens, count, state };
}

const PRODUCTION_TIERS = {
  5: ["omitted", "compact", "operational", "essential", "relevant", "full"],
  4: ["omitted", "operational", "essential", "relevant", "full"],
  3: ["omitted", "essential", "relevant", "full"],
  2: ["omitted", "relevant", "full"],
  1: ["omitted", "full"],
};
function productionReading(section) {
  if (!section) return "absent";
  if (section.status === "absent") return "absent";
  return PRODUCTION_TIERS[section.total]?.[section.shown] ?? `${section.shown}/${section.total}`;
}

function summarizeSections(pack) {
  return pack.sections.map((section) => ({ id: section.id, status: section.status, shown: section.shown, total: section.total,
    tokens: section.tokens, note: section.note ? section.note.slice(0, 240) : null }));
}

async function sizeSnapshots(options) {
  const out = options.out, label = options.label;
  if (!out || !label || !/^[a-z0-9-]+$/.test(label)) throw new Error(USAGE);
  const mode = options.count ?? "estimate";
  if (mode !== "estimate" && mode !== "verify") throw new Error(`--count must be estimate or verify.\n${USAGE}`);
  refuseLiveTree();
  // Isolate every store an imported module could open before any of them loads.
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "director-pack-size-"));
  process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;

  const { buildDirectorContextPack, directorPackBudgetTokens, DIRECTOR_ANSWER_TOKENS } = await import("@/lib/director/context-pack");
  const { BRAIN_RESERVE_MARGIN_TOKENS, BRAIN_TEMPLATE_TOKENS_PER_MESSAGE } = await import("@/lib/brain/client");
  const { directorProgram } = await import("@/lib/director/program");
  const { hostCharacterManagedReferenceEngine } = await import("@/lib/projects/character-managed-reference-host-server");
  const { filmPlanningApplies } = await import("@/lib/projects/planning/film-sources");
  const { parseShotRef, resolveTargets } = await import("@/lib/projects/director-intent");
  const { directorMotionProposalRequested, directorMotionDraftRequested } = await import("@/lib/director/motion-proposal");
  const { directorFactRequest } = await import("@/lib/director/project-facts");
  const { directorFirstConversationApplies } = await import("@/lib/director/first-conversation");
  const { currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
  if (currentRuntimePolicy().id !== "dgx-spark") throw new Error("The DGX Spark runtime profile did not resolve.");

  const contextTokens = Number(options.context ?? 16_384);
  const budget = directorPackBudgetTokens(contextTokens, DIRECTOR_ANSWER_TOKENS, BRAIN_RESERVE_MARGIN_TOKENS, { role: "chat", hardwareProfileId: "dgx-spark" });
  const real = mode === "verify" ? tokenizer(options.brain ?? "http://127.0.0.1:8090", Number(options["max-tokenize"] ?? 400), BRAIN_TEMPLATE_TOKENS_PER_MESSAGE) : null;
  const root = path.join(out, "snapshots");
  const characters = readSnapshot(path.join(root, "characters.json")).body.characters ?? [];
  const fetched = JSON.parse(readFileSync(path.join(root, "fetch.json"), "utf8"));
  const projectIds = list(options.projects).length ? list(options.projects) : fetched.projects;
  const messages = list(options.messages).length ? DIRECTOR_PACK_SIZE_MESSAGES.filter((row) => list(options.messages).includes(row.id)) : DIRECTOR_PACK_SIZE_MESSAGES;
  // `--real-build projectId:messageId,...` also rebuilds those packs end to end with the real counter.
  const realBuilds = new Set(list(options["real-build"]));
  const results = [];

  for (const projectId of projectIds) {
    const director = readSnapshot(path.join(root, projectId, "director.json"));
    if (director.status !== 200) throw new Error(`The Director reading of ${projectId} answered ${director.status}.`);
    const { project, ...snapshot } = director.body;
    const planning = readSnapshot(path.join(root, projectId, "planning.json"));
    const board = readSnapshot(path.join(root, projectId, "board.json"));
    const build = readSnapshot(path.join(root, projectId, "build.json"));
    // `readProgram`, from the same owners' GET answers.
    let planningStages = null, planningBuild = null, planningError = null;
    if (filmPlanningApplies(project)) {
      if (planning.status === 200) planningStages = planning.body.stages;
      else planningError = planning.body?.error ?? "The Film planning state could not be read.";
      if (build.status === 200) planningBuild = { approved: build.body.approved, builtPanelIds: build.body.builtPanelIds, plan: build.body.plan };
      else if (build.status >= 500) planningError = build.body?.error ?? "The Film planning state could not be read.";
    }
    const program = directorProgram(project, characters, { staleSketchPanelIds: board.status === 200 ? board.body.staleSketchPanelIds ?? [] : [],
      managedReferenceEngine: hostCharacterManagedReferenceEngine(), planningStages, planningBuild, planningError });
    const turns = (snapshot.messages ?? []).map((turn) => ({ role: turn.role, text: turn.text,
      ...(turn.role === "assistant" && turn.conversation?.starter ? { starter: turn.conversation.starter } : {}) }));
    const shots = project.shots ?? [];
    const retrievalShots = snapshot.state?.retrieval?.shots ?? [];
    const projectRow = { projectId, name: project.name, shots: shots.length, stills: shots.filter((shot) => shot.keyframe).length,
      clips: shots.filter((shot) => shot.clip).length, turns: turns.length, retrievalShots: retrievalShots.length,
      mediaEvidence: snapshot.state?.retrieval?.mediaEvidence ?? "exact", stateSourceSha: snapshot.state?.retrieval?.sourceSha ?? null,
      fetchedAt: director.fetchedAt, readMs: director.ms, programStep: program.current?.id ?? "done", packs: [] };

    for (const [messageIndex, message] of messages.entries()) {
      // The route's own target resolution: a multi-Shot request focuses nothing.
      const multiIds = resolveTargets(message.text, shots.map((shot) => ({ id: shot.id, index: shot.index, method: shot.method, energy: shot.energy })));
      let single = null;
      if (multiIds.length === 0) { const ref = parseShotRef(message.text); if (ref != null) single = shots.find((shot) => shot.index === ref) ?? null; }
      const targets = multiIds.length ? shots.filter((shot) => multiIds.includes(shot.id)) : single ? [single] : [];
      const focusShot = targets.length > 1 ? null : targets[0] ?? single ?? null;
      const motionReading = directorMotionProposalRequested(project, focusShot, message.text);
      const route = { recordsAnswer: !!directorFactRequest(message.text, focusShot), motionDraft: directorMotionDraftRequested(message.text),
        firstConversation: !focusShot && directorFirstConversationApplies(project, snapshot.state), motionReading,
        focusShotIndex: focusShot?.index ?? null };
      const input = { project, focusShot, program, turns, message: message.text, hardwareProfileId: "dgx-spark",
        productionSummary: snapshot.summary, production: snapshot, libraryCharacters: characters, motionReading };
      const attempt = async (budgetTokens, countTokens = qwenPromptTokens) => {
        try { return { pack: await buildDirectorContextPack(input, { countTokens, budgetTokens }) }; }
        catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
      };
      const row = { message: message.id, route, budget };
      const at = await attempt(budget);
      let smallest = null;
      // `--save-messages DIR` keeps each built pack's exact messages, for replaying them on an isolated brain (U4).
      if (at.pack && options["save-messages"]) {
        mkdirSync(options["save-messages"], { recursive: true });
        writeFileSync(path.join(options["save-messages"], `${projectId}-${message.id}.json`),
          `${JSON.stringify({ projectId, message: message.id, text: message.text, budget, promptTokensEstimate: at.pack.promptTokens, messages: at.pack.messages })}\n`);
      }
      if (at.pack) {
        row.outcome = "built";
        row.promptTokensEstimate = at.pack.promptTokens;
        row.production = productionReading(at.pack.sections.find((section) => section.id === "production"));
        row.sections = summarizeSections(at.pack);
      } else {
        row.outcome = "refused";
        row.error = at.error;
        // The smallest budget at which the smallest production reading fits, by the estimator.
        const fits = async (tokens) => { const result = await attempt(tokens); return result.pack && result.pack.sections.find((section) => section.id === "production")?.status !== "omitted" ? result.pack : null; };
        let low = budget, high = budget * 2;
        smallest = await fits(high);
        while (!smallest && high < 262_144) { low = high; high *= 2; smallest = await fits(high); }
        while (smallest && high - low > 16) {
          const middle = Math.floor((low + high) / 2), pack = await fits(middle);
          if (pack) { high = middle; smallest = pack; } else low = middle;
        }
        row.minimumBudgetEstimate = smallest ? high : null;
        if (smallest) {
          row.smallestPack = { promptTokensEstimate: smallest.promptTokens, production: productionReading(smallest.sections.find((section) => section.id === "production")),
            sections: summarizeSections(smallest) };
        }
      }
      if (real) {
        const counted = row.outcome === "built" ? at.pack : smallest;
        if (counted) {
          const realTokens = await real.count(counted.messages);
          if (row.outcome === "built") row.promptTokensReal = realTokens; else row.smallestPack.promptTokensReal = realTokens;
          // Calibration on each project's first pack: every section of its system prompt, then the turns.
          if (messageIndex === 0) {
            const system = counted.messages[0].content;
            row.calibration = [];
            for (const part of system.split(/\n\n(?=## )/)) row.calibration.push({ heading: part.split("\n", 1)[0].slice(0, 80), chars: part.length, estimate: qwenTokenEstimate(part), real: await real.tokens(part) });
          }
          // Near or over the budget, the estimator's choices are not trusted: rebuild with the real counter.
          // So too when the estimator refused but the real smallest pack would fit, or when the case was named.
          if ((row.outcome === "built" ? realTokens > budget * 0.97 : realTokens <= budget * 1.03)
            || realBuilds.has(`${projectId}:${message.id}`)) {
            const exact = await attempt(budget, real.count);
            if (exact.pack && options["save-messages"]) {
              writeFileSync(path.join(options["save-messages"], `${projectId}-${message.id}-real.json`),
                `${JSON.stringify({ projectId, message: message.id, text: message.text, budget, promptTokensReal: exact.pack.promptTokens, messages: exact.pack.messages })}\n`);
            }
            row.realCounterBuild = exact.pack ? { outcome: "built", promptTokensReal: exact.pack.promptTokens,
              production: productionReading(exact.pack.sections.find((section) => section.id === "production")), sections: summarizeSections(exact.pack) }
              : { outcome: "refused", error: exact.error };
          }
        }
      }
      projectRow.packs.push(row);
      console.log(`${projectId.slice(0, 8)} ${message.id}: ${row.outcome}${row.outcome === "built" ? ` ${row.promptTokensEstimate}${row.promptTokensReal ? `/${row.promptTokensReal} real` : ""} tokens, production ${row.production}`
        : `; smallest reading needs ~${row.minimumBudgetEstimate ?? "?"}${row.smallestPack?.promptTokensReal ? ` (${row.smallestPack.promptTokensReal} real)` : ""} tokens`}`);
    }
    results.push(projectRow);
  }

  const calibration = real ? real.state.pairs : [];
  const ratios = calibration.filter((pair) => pair.real > 50).map((pair) => pair.estimate / pair.real);
  const report = {
    schema: "director-pack-size-v1", label, mode, generatedAt: new Date().toISOString(), host: os.hostname(),
    budget: { contextTokens, answerTokens: DIRECTOR_ANSWER_TOKENS, marginTokens: BRAIN_RESERVE_MARGIN_TOKENS, profile: "dgx-spark", budgetTokens: budget },
    snapshots: { fetchedAt: fetched.fetchedAt, studio: fetched.studio },
    tokenize: real ? { calls: real.state.calls, ms: Math.round(real.state.ms),
      estimateOverReal: ratios.length ? { n: ratios.length, min: Math.min(...ratios), max: Math.max(...ratios), mean: ratios.reduce((sum, value) => sum + value, 0) / ratios.length } : null,
      pairs: calibration } : null,
    messages: messages.map(({ id, text }) => ({ id, text })),
    projects: results,
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `${label}-${mode}.json`), `${JSON.stringify(report, null, 1)}\n`);
  const lines = [`# Director pack size: ${label} (${mode})`, "", `Budget ${budget} prompt tokens (context ${contextTokens}, answer ${DIRECTOR_ANSWER_TOKENS}, margin ${BRAIN_RESERVE_MARGIN_TOKENS}, dgx-spark). Snapshots read ${fetched.fetchedAt}.`,
    real ? `Real /tokenize calls: ${real.state.calls} (${Math.round(real.state.ms)} ms). Estimate/real over ${ratios.length} texts: ${ratios.length ? `${Math.min(...ratios).toFixed(3)}-${Math.max(...ratios).toFixed(3)}, mean ${(ratios.reduce((sum, value) => sum + value, 0) / ratios.length).toFixed(3)}` : "n/a"}.` : "Counted by the Qwen-like estimator only.",
    "", "| project | Shots (stills/clips) | message | reaches pack | at budget | prompt tokens (est/real) | production reading (est tokens) | smallest reading needs (est) | smallest pack (est/real) | real-counter build |", "|---|---|---|---|---|---|---|---|---|---|"];
  for (const project of results) for (const pack of project.packs) {
    const production = pack.sections?.find((section) => section.id === "production");
    const exact = pack.realCounterBuild ? `${pack.realCounterBuild.outcome}${pack.realCounterBuild.promptTokensReal ? ` ${pack.realCounterBuild.promptTokensReal}, ${pack.realCounterBuild.production}` : ""}` : "-";
    lines.push(`| ${project.name} | ${project.shots} (${project.stills}/${project.clips}) | ${pack.message} | ${pack.route.recordsAnswer || pack.route.motionDraft || pack.route.firstConversation ? "no" : pack.route.motionReading ? "motion reading" : "yes"} | ${pack.outcome} | ${pack.outcome === "built" ? `${pack.promptTokensEstimate}/${pack.promptTokensReal ?? "-"}` : "-"} | ${pack.outcome === "built" ? `${pack.production} (${production?.tokens ?? "-"})` : "-"} | ${pack.minimumBudgetEstimate ?? "-"} | ${pack.smallestPack ? `${pack.smallestPack.promptTokensEstimate}/${pack.smallestPack.promptTokensReal ?? "-"}` : "-"} | ${exact} |`);
  }
  writeFileSync(path.join(out, `${label}-${mode}.md`), `${lines.join("\n")}\n`);
  console.log(`wrote ${path.join(out, `${label}-${mode}.json`)} and .md`);
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === "fetch") return fetchSnapshots(options);
  if (command === "size") return sizeSnapshots(options);
  throw new Error(USAGE);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("director-pack-size.mjs")) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
