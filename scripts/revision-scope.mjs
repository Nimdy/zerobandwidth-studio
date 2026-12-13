#!/usr/bin/env node
/**
 * THE SCOPE OF EVERY RECORDED CORRECTION, READ BACK (wave 2 corr-2, 2026-11-24). GET only.
 *
 * For each project named, this reads its Director conversation (`GET /api/projects/[id]/director?mediaEvidence=omit`:
 * every planning version with its inputs and findings, every pass with its note, every story draft) and pairs each
 * version with what it revised (`revisionPairOf`: an artist edit with what it edited; a correction with its recorded
 * base; a correction written from the guidance alone with the version before it, labelled "did not read its base"),
 * and each story draft with the draft before it. Each pair is measured by `planningRevisionScope` / `storyRevisionScope`:
 * the parts changed, the sentences, the fields, and the parts outside what was asked. It prints a table and writes the
 * rows as JSON with an INDEX.md.
 *
 * `--check-eval` first reproduces the evaluation of 2026-11-23 on its own project (5cb4c5b2): its index-leaf counts
 * P1-P8, the aligned counts it gave for P5 and P8, its sentence counts for P2 and P6, which corrections read their base,
 * and the story revisions C1b, C2 and v4. If any differs it prints PROBE INVALID and no table: an instrument that cannot
 * reproduce the numbers it is measured against is not a baseline.
 *
 * Run on the Spark from a disposable checkout, with the test runtime's flags:
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning \
 *     --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --conditions react-server \
 *     --import ./scripts/register-path-aliases.mjs scripts/revision-scope.mjs \
 *     --out <dir> [--studio URL] [--project ID ...] [--takes] [--check-eval]
 *
 * `--out` is a new scratch directory outside any served tree (on the development Spark, a registered disposable root).
 * Every request passes `requestGuard`: GET, under /api/projects, nothing else; there is no write path.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { planningRevisionScope, revisionEvaluationCounts, revisionIndexLeaves, revisionNamesFromVersions, revisionPairOf, revisionPassOf, revisionScopeSentence, revisionSentences,
  storyRevisionScope } from "@/lib/projects/planning/revision-scope";

export const USAGE = "usage: revision-scope.mjs --out DIR [--studio URL] [--project ID ...] [--takes] [--check-eval]";
export const EVAL_PROJECT_ID = "5cb4c5b2-bedf-428c-be29-5e8e48476d2a";

/**
 * The evaluation's own numbers (corrections-ev, 2026-11-23), each case by its stage, key and versions. `index` is its
 * vdiff count of `content`; `fields`, `units` and `sentences` are the aligned counts it gave; `readBase` says whether the
 * correction read the version it revised. A story case names its outline's sentences (before, after, kept), the
 * sentences of the earlier draft it lost (1-based), and the parts that changed. `beyond` is the evaluation's own label:
 * whether the version changed anything that was not asked for (its "Not asked" column, corrections-ev §5).
 */
export const EVAL_EXPECTED = Object.freeze([
  { case: "P1", agreed: true, beyond: true, stage: "film-design-style", key: "", from: 1, to: 2, index: [2, 64], readBase: true },
  { case: "P2", agreed: true, beyond: true, stage: "film-design-place", key: "golden-wheat-field", from: 1, to: 2, index: [2, 18], sentences: [6, 11], readBase: true },
  { case: "P3", agreed: true, beyond: false, stage: "film-design-place", key: "lake-jetty", from: 1, to: 2, index: [1, 25], readBase: true },
  { case: "P4", agreed: true, beyond: false, stage: "film-design-place", key: "lake-jetty", from: 2, to: 3, index: [1, 26], readBase: true },
  { case: "P5", agreed: true, beyond: true, stage: "film-design-place", key: "lake-jetty", from: 3, to: 4, index: [14, 28], fields: [18, 31], readBase: true },
  { case: "P6", agreed: true, beyond: true, stage: "film-design-place", key: "stone-farmhouse", from: 1, to: 2, index: [3, 22], sentences: [4, 16], readBase: true },
  { case: "P7", beyond: true, stage: "film-blocking", from: 1, to: 2, index: [36, 280], readBase: false },
  { case: "P8", beyond: true, stage: "film-shots", from: 1, to: 2, index: [173, 923], fields: [67, null], units: [10, 10], readBase: false },
  { case: "C1b", agreed: true, beyond: true, stage: "story", from: 1, to: 2, outline: [10, 10, 9], lost: [10], changed: ["field:outline", "locations:Stone Farmhouse"] },
  { case: "C2", agreed: true, beyond: false, stage: "story", from: 2, to: 3, outline: [10, 9, 9], lost: [9], changed: ["field:outline"] },
  { case: "v4", agreed: true, beyond: true, stage: "story", from: 3, to: 4, outline: [9, 9, 8], lost: [6], changed: ["field:outline", "characters:Bandwidth", "locations:Stone Farmhouse", "locations:Golden Wheat Field"] },
]);

/* ── requests: GET under /api/projects, nothing else ──────────────────────── */

export function requestGuard(method, url, studio) {
  const target = new URL(url), base = new URL(studio);
  if (method !== "GET") throw new Error(`revision-scope reads only; refused ${method} ${target.pathname}.`);
  if (target.origin !== base.origin || !/^\/api\/projects(?:\/[0-9a-f-]{36}\/director)?$/.test(target.pathname)) throw new Error(`revision-scope reads only the project list and Director conversations; refused ${target.pathname}.`);
}
async function getJson(runtime, pathname) {
  const url = new URL(pathname, runtime.studio).toString();
  requestGuard("GET", url, runtime.studio);
  /* A redirect is refused, never followed: the guard checked this URL, not wherever a redirect would lead (fix round, finding 12). */
  const response = await runtime.fetch(url, { method: "GET", redirect: "error", headers: { accept: "application/json" } });
  if (response.redirected || response.status >= 300 && response.status < 400) throw new Error(`GET ${pathname} redirected; revision-scope follows no redirect.`);
  if (!response.ok) throw new Error(`GET ${pathname} answered ${response.status}.`);
  return response.json();
}

/* ── pairs ────────────────────────────────────────────────────────────────── */

/** The 1-based sentences of `a` with no match in `b` (a longest common subsequence). */
export function lostSentences(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const lost = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; } else if (table[i + 1][j] >= table[i][j + 1]) { lost.push(i + 1); i++; } else j++;
  }
  while (i < a.length) lost.push(++i);
  return lost;
}

/** Every planning pair and story pair of one project's conversation. */
export function projectPairs(projectId, conversation) {
  const state = conversation?.state ?? {}, stages = state.planningStages ?? [], artifacts = (state.artifacts ?? []).filter((row) => row.projectId === projectId);
  const stageOf = (kind) => stages.find((row) => row.kind === kind)?.stage ?? kind;
  const jobs = stages.flatMap((row) => row.keys.flatMap((key) => key.jobs ?? []));
  /* The names the record itself gives (places, facets, palettes, props, lines); the conversation carries no cast list. */
  const names = revisionNamesFromVersions(artifacts);
  const rows = [];
  for (const version of artifacts) {
    const pair = revisionPairOf(version, artifacts);
    if (!pair) continue;
    const stage = stageOf(version.kind), job = jobs.find((row) => row.artifactId === version.id);
    const note = job?.note ?? null;
    const scope = planningRevisionScope(stage, pair.base.content, version.content, { note, findings: pair.base.findings ?? [], pass: revisionPassOf(pair.how), names });
    rows.push({ projectId, stage, key: version.key, from: pair.base.version, to: version.version, baseId: pair.base.id, id: version.id, how: pair.how, readBase: pair.readBase,
      note, index: revisionIndexLeaves(pair.base.content, version.content), evaluation: revisionEvaluationCounts(stage, pair.base.content, version.content),
      scope, sentence: revisionScopeSentence(scope, pair.base.version) });
  }
  const messages = [...(conversation?.messages ?? [])].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const drafts = messages.filter((row) => row.conversation?.story?.binding?.projectId === projectId).map((row) => ({ message: row, story: row.conversation.story }));
  for (const draft of drafts) {
    const revision = draft.story.binding.revision, parent = drafts.find((row) => row.story.binding.revision === revision - 1);
    if (!parent) continue;
    const at = messages.indexOf(draft.message);
    const note = messages.slice(0, at).reverse().find((row) => row.role === "user")?.text ?? null;
    const scope = storyRevisionScope(parent.story.content, draft.story.content, note);
    const a = revisionSentences(parent.story.content.outline ?? ""), b = revisionSentences(draft.story.content.outline ?? "");
    rows.push({ projectId, stage: "story", key: "", from: revision - 1, to: revision, baseId: parent.message.id, id: draft.message.id, how: "story", readBase: true, note,
      index: revisionIndexLeaves(parent.story.content, draft.story.content), evaluation: revisionEvaluationCounts("story", parent.story.content, draft.story.content),
      scope, sentence: revisionScopeSentence(scope, revision - 1),
      outline: { before: a.length, after: b.length, kept: a.length - lostSentences(a, b).length, lost: lostSentences(a, b) } });
  }
  return rows.sort((x, y) => x.stage.localeCompare(y.stage) || x.key.localeCompare(y.key) || x.to - y.to);
}

/* ── the evaluation's numbers ─────────────────────────────────────────────── */

const pairText = ([changed, total]) => `${changed}/${total ?? "*"}`;
const countText = (count) => `${count.changed}/${count.total}`;
/** Each expectation against the rows: the cases that did not reproduce, with what was read instead. */
export function checkEval(rows, expected = EVAL_EXPECTED) {
  const failures = [];
  const equal = (want, got) => want[0] === got.changed && (want[1] === null || want[1] === got.total);
  for (const want of expected) {
    const row = rows.find((entry) => entry.stage === want.stage && (want.key === undefined || entry.key === want.key) && entry.from === want.from && entry.to === want.to);
    if (!row) { failures.push(`${want.case}: no ${want.stage}${want.key ? ` ${want.key}` : ""} v${want.from}→v${want.to} pair was read`); continue; }
    if (want.index && !equal(want.index, row.index)) failures.push(`${want.case}: index leaves ${countText(row.index)}, the evaluation's ${pairText(want.index)}`);
    /* The aligned counts by the method that reproduced them (`revisionEvaluationCounts`), not the artist's reading. */
    const counts = row.evaluation;
    if (want.fields && !equal(want.fields, counts.fields)) failures.push(`${want.case}: aligned fields ${countText(counts.fields)}, the evaluation's ${pairText(want.fields)}`);
    if (want.units && !equal(want.units, counts.units)) failures.push(`${want.case}: parts ${countText(counts.units)}, the evaluation's ${pairText(want.units)}`);
    if (want.sentences && !equal(want.sentences, counts.sentences)) failures.push(`${want.case}: sentences ${countText(counts.sentences)}, the evaluation's ${pairText(want.sentences)}`);
    if (want.readBase !== undefined && row.readBase !== want.readBase) failures.push(`${want.case}: read its base ${row.readBase}, the evaluation's ${want.readBase}`);
    if (want.outline) {
      const got = [row.outline?.before, row.outline?.after, row.outline?.kept];
      if (got.join() !== want.outline.join()) failures.push(`${want.case}: story sentences ${got.join("/")} (before/after/kept), the evaluation's ${want.outline.join("/")}`);
      if ((row.outline?.lost ?? []).join() !== want.lost.join()) failures.push(`${want.case}: lost sentence ${(row.outline?.lost ?? []).join(", ")}, the evaluation's ${want.lost.join(", ")}`);
    }
    if (want.changed && [...counts.unitIds].sort().join() !== [...want.changed].sort().join()) {
      failures.push(`${want.case}: changed ${counts.unitIds.join(", ")}, the evaluation's ${want.changed.join(", ")}`);
    }
  }
  return failures;
}

/**
 * The instrument's own label against the evaluation's, case by case: it went beyond the ask when a changed part lies
 * outside its target. An unknown target is no label, so it never agrees. The failure criterion: more than one of the
 * eleven disagreeing (corr-2). A diagnostic of the targets, never part of `--check-eval`'s counts.
 */
export function evalLabelAgreement(rows, expected = EVAL_EXPECTED) {
  return expected.filter((want) => want.beyond !== undefined).map((want) => {
    const row = rows.find((entry) => entry.stage === want.stage && (want.key === undefined || entry.key === want.key) && entry.from === want.from && entry.to === want.to);
    const outside = row ? row.scope.counts.outsideTarget : undefined;
    const beyond = outside === null || outside === undefined ? null : outside > 0;
    return { case: want.case, evaluation: want.beyond, instrument: beyond, target: row?.scope.target.kind ?? null, agrees: beyond === want.beyond, agreed: !!want.agreed };
  });
}

/* ── the table ────────────────────────────────────────────────────────────── */

const HOW_WORDS = { base: "correction", edit: "artist edit", carried: "Update carry-forward", guidance: "new pass (read no version)", story: "story revision" };
/**
 * One row per pair. `index leaves` and `eval fields` are the evaluation's method (`revisionIndexLeaves`,
 * `revisionEvaluationCounts`); `fields`, `sentences`, `parts` and `outside the ask` are the artist's reading.
 */
export function scopeTable(rows, names = {}) {
  const lines = ["| project | stage | key | revised | pass | index leaves | eval fields | fields | sentences | parts | outside the ask | target | lost furniture | set-ups unanchored |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const row of rows) {
    const c = row.scope.counts;
    lines.push(`| ${names[row.projectId] ?? row.projectId.slice(0, 8)} | ${row.stage} | ${row.key ? row.key.slice(0, 24) : "-"} | v${row.from}→v${row.to} | ${HOW_WORDS[row.how] ?? row.how} | ${countText(row.index)} | ${countText(row.evaluation.fields)} | ${countText(c.fields)} | ${countText(c.sentences)} | ${countText(c.units)} | ${c.outsideTarget ?? "-"} | ${row.scope.target.kind} | ${row.scope.lostFurniture.join(", ") || "-"} | ${row.scope.unanchoredSetups.join(", ") || "-"} |`);
  }
  return lines.join("\n");
}

export function parseArgs(argv) {
  const options = { projects: [], takes: false, checkEval: false };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--takes") { options.takes = true; continue; }
    if (key === "--check-eval") { options.checkEval = true; continue; }
    const value = argv[index + 1];
    if (!["--out", "--studio", "--project"].includes(key) || value === undefined || value.startsWith("--")) throw new Error(`Unexpected argument ${key}.\n${USAGE}`);
    if (key === "--project") options.projects.push(value); else options[key.slice(2)] = value;
    index += 1;
  }
  if (!options.out) throw new Error(USAGE);
  return options;
}

export async function main(argv, deps = {}) {
  const options = parseArgs(argv);
  const runtime = { studio: options.studio ?? "http://127.0.0.1:3000", fetch: globalThis.fetch, log: (line) => console.log(line), now: () => new Date(), ...deps };
  const listed = (await getJson(runtime, "/api/projects")).projects ?? [];
  const names = Object.fromEntries(listed.map((row) => [row.id, row.name]));
  const ids = [...new Set([...(options.checkEval ? [EVAL_PROJECT_ID] : []), ...options.projects,
    ...(options.takes ? listed.filter((row) => row.kind === "visual" && /\btake\s*[2-7]\b/i.test(row.name ?? "")).map((row) => row.id) : [])])];
  if (!ids.length) throw new Error(`Name a project, --takes or --check-eval.\n${USAGE}`);
  const rows = [];
  for (const id of ids) rows.push(...projectPairs(id, await getJson(runtime, `/api/projects/${id}/director?mediaEvidence=omit`)));
  mkdirSync(options.out, { recursive: true });
  const failures = options.checkEval ? checkEval(rows.filter((row) => row.projectId === EVAL_PROJECT_ID), deps.expected ?? EVAL_EXPECTED) : [];
  const labels = options.checkEval && !failures.length ? evalLabelAgreement(rows.filter((row) => row.projectId === EVAL_PROJECT_ID), deps.expected ?? EVAL_EXPECTED) : [];
  const agreeing = labels.filter((row) => row.agrees).length;
  /*
   * THE ARTIST'S READING IS HELD TO THE LABELS IT AGREED WITH (fix round 3, part 1 item 5b). PROBE INVALID guards only the
   * frozen counting method; the reading the card shows is checked here: a label it agreed with when the instrument was
   * last measured (`agreed`) that now disagrees fails loudly, as LABEL DRIFT.
   */
  const drifted = labels.filter((row) => row.agreed && !row.agrees);
  const record = { schema: "revision-scope-replay-v1", readAt: runtime.now().toISOString(), studio: runtime.studio, projects: ids.map((id) => ({ id, name: names[id] ?? null })),
    checkEval: options.checkEval ? { reproduced: failures.length === 0, failures, labels, agreeing } : null, rows };
  writeFileSync(path.join(options.out, "scope.json"), `${JSON.stringify(record, null, 2)}\n`);
  if (failures.length) {
    writeFileSync(path.join(options.out, "INDEX.md"), `# Revision scope replay: PROBE INVALID\n\nThe evaluation's counts did not reproduce, so no table is given:\n\n${failures.map((line) => `- ${line}`).join("\n")}\n`);
    runtime.log("PROBE INVALID");
    for (const line of failures) runtime.log(`  ${line}`);
    return { status: "invalid", failures, rows };
  }
  const table = scopeTable(rows, names);
  writeFileSync(path.join(options.out, "INDEX.md"), [`# Revision scope replay, ${record.readAt}`, "",
    `Read by GET from ${runtime.studio}: ${ids.map((id) => `${names[id] ?? id} (${id})`).join(", ")}.`,
    options.checkEval ? "A frozen copy of the evaluation's counting method (`revisionEvaluationCounts`) reproduced its counts on 5cb4c5b2 (P1-P8, C1b, C2, v4); the reading shown to the artist is checked only through the labels below." : "No evaluation check was asked for.", "",
    ...(drifted.length ? [`LABEL DRIFT: ${drifted.map((row) => row.case).join(", ")} agreed with the evaluation's label when the instrument was last measured, and now ${drifted.length === 1 ? "disagrees" : "disagree"}.`, ""] : []),
    ...(labels.length ? [`Its own "went beyond the ask" label agrees with the evaluation's on ${agreeing} of ${labels.length}${labels.length - agreeing > 1 ? " (more than one disagrees: the targets fail corr-2's bar)" : ""}:`, "",
      ...labels.map((row) => `- ${row.case}: evaluation ${row.evaluation ? "beyond" : "within"}, instrument ${row.instrument === null ? "unknown" : row.instrument ? "beyond" : "within"} (target ${row.target})${row.agrees ? "" : " — DISAGREES"}`), ""] : []),
    "Each version against what it revised: the parts the artist knows, aligned by identity, without what code derives. Only a correction (a pass that recorded the version it revised) is read against what was asked: \"outside the ask\" counts its changed parts outside what the note named (a Fix: what its checks found), \"-\" when there is no readable target. An artist edit asked for all of it; a new pass that read no version and Update's carry-forward asked for nothing. \"index leaves\" and \"eval fields\" are the evaluation's own method; the other counts are the artist's reading.", "",
    table, "", "Rows: `scope.json`.", ""].join("\n"));
  runtime.log(table);
  if (labels.length) runtime.log(`Label agreement with the evaluation: ${agreeing} of ${labels.length}.${labels.filter((row) => !row.agrees).map((row) => ` ${row.case} disagrees.`).join("")}`);
  if (drifted.length) {
    runtime.log("LABEL DRIFT");
    for (const row of drifted) runtime.log(`  ${row.case}: the evaluation says ${row.evaluation ? "beyond" : "within"}, the reading now says ${row.instrument === null ? "unknown" : row.instrument ? "beyond" : "within"}`);
    return { status: "drift", failures: drifted.map((row) => `${row.case}: label drifted`), rows, labels };
  }
  return { status: "ok", failures: [], rows, labels };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });
}
