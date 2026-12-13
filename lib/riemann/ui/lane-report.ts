/**
 * FROZEN-PROTOCOL LANE REPORTS (H-ARITH-1, H-PRIM-1, H-SPEC-1, and the P08 follow-ons H-NQR-1, H-GAP-1, H-APR-1 in
 * riemann-conseq-report/v1) as the page reads them: pure, browser-safe readings of
 * a run's report.json (scripts/riemann/providers/{arith,spectral}-provider.mjs) and of its raw trial records. Nothing
 * here fetches, and nothing here compares: every headline value and table cell is the report's own field, shown as
 * recorded. A field the report does not carry is absent or "not reported" — never a zero, and no table is invented
 * for a lane that did not write one.
 *
 * Three curated readings (the per-checkpoint, per-method and per-family tables P08/P09 report on) and a generic one
 * for any other riemann-*-report schema: its scalar fields and every array of records in its summary.
 */

import { csvCell } from "@/lib/riemann/ui/bench";
import { isSupported, unsupportedSentence } from "@/lib/riemann/compat";

/**
 * The sentence for a report body whose riemann-*-report schema this version does not read (found and supported), or
 * null when the body is a supported report or not a report at all.
 */
export function unsupportedReportSchema(body: unknown): string | null {
  const outer = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const inner = outer?.report && typeof outer.report === "object" ? (outer.report as Record<string, unknown>) : outer;
  const schema = inner?.schema;
  if (typeof schema !== "string" || !/^riemann-[a-z0-9-]+-report\/v\d+$/.test(schema) || isSupported("report", schema)) return null;
  return unsupportedSentence("report", schema);
}

export type FactPair = readonly [label: string, value: string];
export interface LaneTable {
  readonly id: string;
  readonly title: string;
  readonly note: string | null;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * What a lane report concluded, read first: one sentence from the report's own result fields, the few facts that
 * qualify it (the frozen stopping rule among them) and, where the lane has one, a compact summary table. Every detail
 * table, the run record and the raw trials stay reachable below it, behind disclosures.
 */
export interface LaneVerdict {
  readonly headline: string;
  readonly facts: readonly FactPair[];
  readonly summary: LaneTable | null;
}

export interface LaneReportView {
  readonly schema: string;
  readonly hypothesisId: string | null;
  readonly hypothesisStatement: string | null;
  readonly banner: string | null;
  readonly outcome: string | null;
  readonly headline: readonly FactPair[];
  readonly verdict: LaneVerdict | null;
  readonly claims: readonly FactPair[];
  readonly limitations: readonly string[];
  readonly notAClaimOf: readonly string[];
  readonly heldOutAccess: string | null;
  readonly tables: readonly LaneTable[];
  readonly trialCount: number | null;
  readonly trialsSha256: string | null;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null);
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** One recorded value in words: integers grouped, other numbers exactly as recorded, null as "not reported". */
export function cell(value: unknown): string {
  if (value === null || value === undefined) return "not reported";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "not reported";
    return Number.isSafeInteger(value) ? `${value < 0 ? "−" : ""}${group(String(Math.abs(value)))}` : String(value).replace(/^-/, "−");
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return /^-?\d{4,}$/.test(value) ? `${value.startsWith("-") ? "−" : ""}${group(value.replace(/^-/, ""))}` : value;
  return JSON.stringify(value);
}

const words = (id: unknown): string => (typeof id === "string" ? id.replace(/_/g, " ") : cell(id));

function countTable(id: string, title: string, label: string, counts: unknown, note: string | null = null): LaneTable[] {
  const record = obj(counts);
  if (!record || Object.keys(record).length === 0) return [];
  return [{ id, title, note, columns: [label, "Count"], rows: Object.entries(record).map(([key, value]) => [words(key), cell(value)]) }];
}

function recordTable(id: string, title: string, items: unknown, columns: readonly (readonly [string, (row: Json) => unknown])[], note: string | null = null): LaneTable[] {
  const rows = arr(items).map(obj).filter((row): row is Json => row !== null);
  if (rows.length === 0) return [];
  return [{ id, title, note, columns: columns.map(([name]) => name), rows: rows.map((row) => columns.map(([, read]) => cell(read(row)))) }];
}

/** Every key of a record as a dotted path to its scalar leaves (arrays of scalars joined; nested records walked). */
export function flattenRecord(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  const record = obj(value);
  if (!record) { if (prefix) out[prefix] = value; return out; }
  for (const [key, entry] of Object.entries(record)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (obj(entry)) flattenRecord(entry, path, out);
    else if (Array.isArray(entry) && entry.every((item) => item === null || typeof item !== "object")) out[path] = entry.map((item) => cell(item)).join("; ");
    else out[path] = entry;
  }
  return out;
}

/** A generic table of records: the union of their flattened columns, in order of first appearance. */
export function recordsTable(records: readonly unknown[]): { columns: string[]; rows: string[][] } {
  const flat = records.map((record) => flattenRecord(record));
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const row of flat) for (const key of Object.keys(row)) if (!seen.has(key)) { seen.add(key); columns.push(key); }
  return { columns, rows: flat.map((row) => columns.map((column) => (column in row ? cell(row[column]) : ""))) };
}

/** Raw trial records as CSV (RFC 4180, CRLF), flattened to dotted columns; a missing field is an empty cell, never 0. */
export function laneTrialsCsv(records: readonly unknown[]): string {
  const flat = records.map((record) => flattenRecord(record));
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const row of flat) for (const key of Object.keys(row)) if (!seen.has(key)) { seen.add(key); columns.push(key); }
  const rows = flat.map((row) => columns.map((column) => csvCell(row[column] ?? null)).join(","));
  return `${[columns.map((column) => csvCell(column)).join(","), ...rows].join("\r\n")}\r\n`;
}

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** A sum of recorded counts, or null when any of them is not a recorded number (never a partial total). */
function total(values: readonly unknown[]): number | null {
  let sum = 0;
  for (const value of values) { const n = num(value); if (n === null) return null; sum += n; }
  return sum;
}

/** A recorded rational such as "9999907/1" as its integer when the denominator is 1; otherwise as recorded. */
function rational(value: unknown): string {
  return typeof value === "string" && /^-?\d+\/1$/.test(value) ? cell(value.slice(0, -2)) : cell(value);
}

function stoppingRule(hypothesis: Json | null): FactPair[] {
  return hypothesis && str(hypothesis.stoppingRule) ? [["Stopping rule (frozen)", cell(hypothesis.stoppingRule)]] : [];
}

function config(value: unknown): string {
  const c = obj(value);
  if (!c) return cell(value);
  return `${cell(c.basis)} · k ${cell(c.k)} · block ${cell(c.blockSize)}${c.scale === null || c.scale === undefined ? "" : ` · f ${cell(c.scale)}`}`;
}

type Shaped = { headline: FactPair[]; tables: LaneTable[]; verdict: LaneVerdict | null };

function arithVerdict(summary: Json, hypothesis: Json | null): LaneVerdict {
  const coverage = obj(summary.coverage);
  const verdicts = Object.entries(obj(summary.verdicts) ?? {});
  const run = cell(summary.checkpointsRun);
  const failed = summary.firstFailure !== null && summary.firstFailure !== undefined;
  const lower = obj(coverage?.minLowerMarginApprox);
  const upper = obj(coverage?.minUpperMarginApprox);
  const widths = arr(summary.widthsAtDecades).map(obj).filter((row): row is Json => row !== null);
  const top = widths.reduce<Json | null>((best, row) => (best === null || (num(row.x) ?? -Infinity) > (num(best.x) ?? -Infinity) ? row : best), null);
  return {
    headline: failed
      ? `Enclosure failed at x = ${cell(summary.firstFailure)}`
      : `No enclosure failure: ${verdicts.length ? verdicts.map(([key, count]) => `${words(key)} ${cell(count)} of ${run}`).join(", ") : `${run} checkpoints run`}`,
    facts: [
      ["Checkpoints run", `${run} of ${cell(summary.checkpointsPlanned)} planned`],
      ...(coverage ? [["Indeterminate", `${cell(coverage.indeterminate)} of ${cell(coverage.blocks)} blocks over ${cell(coverage.range)}`] as FactPair] : []),
      ...(lower || upper ? [["Smallest margin (approx.)", [
        lower ? `lower ${cell(lower.value)} (block from ${rational(lower.atStart)})` : null,
        upper ? `upper ${cell(upper.value)} (block from ${rational(upper.atStart)})` : null,
      ].filter(Boolean).join("; ")] as FactPair] : []),
      ...(top ? [[`Width at the top x (${cell(top.x)})`, `enclosure ≈ ${cell(top.candidateWidthApprox)}; exact control ≤ ${cell(top.controlWidthUpper)}`] as FactPair] : []),
      ...stoppingRule(hypothesis),
    ],
    summary: null,
  };
}

function arithTables(summary: Json, hypothesis: Json | null): Shaped {
  const coverage = obj(summary.coverage);
  const maxError = obj(summary.maxAbsNormalizedErrorApprox);
  const headline: FactPair[] = [
    ["Protocol", cell(summary.protocolId)],
    ["Split", cell(summary.split)],
    ["Checkpoints run", `${cell(summary.checkpointsRun)} of ${cell(summary.checkpointsPlanned)} planned`],
    ["Stopped by", words(summary.stoppedBy)],
    ["First enclosure failure", summary.firstFailure === null || summary.firstFailure === undefined ? "None" : `x = ${cell(summary.firstFailure)}`],
    ...(maxError ? [["Largest |ψ(x) − x| / B(x) (display only)", `${cell(maxError.value)} at x = ${cell(maxError.x)}`] as FactPair] : []),
    ...(coverage ? [["Block coverage", `${cell(coverage.range)}: ${cell(coverage.blocks)} blocks, ${cell(coverage.certified)} certified, ${cell(coverage.indeterminate)} indeterminate, ${cell(coverage.outOfScope)} out of scope`] as FactPair] : []),
    ["Peak memory (bytes)", cell(summary.peakRssBytes)],
  ];
  const tables = [
    ...countTable("arith-verdicts", "Verdicts at the checkpoints", "Verdict", summary.verdicts),
    ...countTable("arith-theorem", "The theorem's condition at each checkpoint", "Condition", summary.theoremAtX),
    ...recordTable("arith-widths", "Enclosure widths at decades", summary.widthsAtDecades, [
      ["x", (row) => row.x], ["Candidate width (approx.)", (row) => row.candidateWidthApprox], ["Exact-control width (upper)", (row) => row.controlWidthUpper],
    ]),
    ...recordTable("arith-control", "Exact control, timed in isolation", obj(summary.timing)?.isolatedControl, [
      ["x", (row) => row.x], ["Time (ns)", (row) => row.ns], ["Log evaluations", (row) => row.logEvaluations],
    ]),
  ];
  return { headline, tables, verdict: arithVerdict(summary, hypothesis) };
}

/** Per band and method, summed over the report's classes; the median time is the range of the per-class medians. */
function primSummary(cells: readonly Json[]): LaneTable | null {
  const groups = new Map<string, { band: unknown; method: string; trials: unknown[]; stats: Json[] }>();
  for (const c of cells) {
    for (const [method, stats] of Object.entries(obj(c.byMethod) ?? {})) {
      const key = `${cell(c.band)}\u0000${method}`;
      const group = groups.get(key) ?? { band: c.band, method, trials: [], stats: [] };
      group.trials.push(c.trials);
      group.stats.push(obj(stats) ?? {});
      groups.set(key, group);
    }
  }
  if (groups.size === 0) return null;
  const sumOf = (stats: readonly Json[], field: string) => cell(total(stats.map((s) => s[field])));
  const rows = [...groups.values()].map((group) => {
    const medians = group.stats.map((s) => num(s.medianTimeNs));
    const known = medians.filter((value): value is number => value !== null);
    const range = known.length !== medians.length || known.length === 0 ? "not reported"
      : Math.min(...known) === Math.max(...known) ? cell(known[0]) : `${cell(Math.min(...known))} – ${cell(Math.max(...known))}`;
    return [cell(group.band), group.method, cell(total(group.trials)), sumOf(group.stats, "answered"), sumOf(group.stats, "correct"), sumOf(group.stats, "incorrect"), sumOf(group.stats, "refused"), range];
  });
  return {
    id: "prim-summary", title: "Per band and method", note: `Counts summed over the report's ${new Set(cells.map((c) => cell(c.class))).size} input classes; median time is the range of the per-class medians. Each method at its own assurance level, not a ranking.`,
    columns: ["Band (bits)", "Method", "Trials", "Answered", "Correct", "Incorrect", "Refused", "Median time (ns), per-class range"], rows,
  };
}

function primTables(summary: Json, hypothesis: Json | null): Shaped {
  const first = obj(summary.firstFailure);
  const headline: FactPair[] = [
    ["Protocol", cell(summary.protocolId)],
    ["Split", cell(summary.split)],
    ["Trials run", cell(summary.trialsRun)],
    ["Correctness failures", cell(summary.failures)],
    ["Stopped by", words(summary.stoppedBy)],
    ["First disagreement", first ? `band ${cell(first.band)}, ${cell(first.class)}, n = ${cell(first.n)}: ${arr(first.failures).map(cell).join("; ")}` : "None"],
    ["Peak memory (bytes)", cell(summary.peakRssBytes)],
  ];
  const cells = arr(summary.cells).map(obj).filter((row): row is Json => row !== null);
  const methodRows: string[][] = [];
  const basisRows: string[][] = [];
  for (const c of cells) {
    for (const [method, stats] of Object.entries(obj(c.byMethod) ?? {})) {
      const s = obj(stats) ?? {};
      methodRows.push([cell(c.band), words(c.class), method, cell(c.trials), cell(s.answered), cell(s.correct), cell(s.incorrect), cell(s.refused), cell(s.agreementOnly), cell(s.medianTimeNs), cell(s.maxTimeNs), cell(s.medianModmul), cell(s.meanBases)]);
    }
    for (const [basis, count] of Object.entries(obj(c.truthBasis) ?? {})) basisRows.push([cell(c.band), words(c.class), words(basis), cell(count)]);
  }
  const tables: LaneTable[] = [];
  if (methodRows.length) tables.push({
    id: "prim-methods", title: "Per band, class and method", note: "Each method at its own assurance level; the columns are the report's counts and its recorded timings, not a ranking.",
    columns: ["Band (bits)", "Class", "Method", "Trials", "Answered", "Correct", "Incorrect", "Refused", "Agreement only", "Median time (ns)", "Max time (ns)", "Median modmul", "Mean bases"], rows: methodRows,
  });
  if (basisRows.length) tables.push({ id: "prim-truth", title: "How the truth was established", note: null, columns: ["Band (bits)", "Class", "Basis", "Trials"], rows: basisRows });
  const failures = num(summary.failures);
  const verdict: LaneVerdict = {
    headline: failures === null ? `Correctness failures not reported (${cell(summary.trialsRun)} trials run)`
      : failures === 0 ? `No correctness failure in ${cell(summary.trialsRun)} trials` : `${cell(failures)} correctness ${failures === 1 ? "failure" : "failures"} in ${cell(summary.trialsRun)} trials`,
    facts: [
      ...(first ? [["First disagreement", `band ${cell(first.band)}, ${cell(first.class)}, n = ${cell(first.n)}: ${arr(first.failures).map(cell).join("; ")}`] as FactPair] : []),
      ["Stopped by", words(summary.stoppedBy)],
      ...stoppingRule(hypothesis),
    ],
    summary: primSummary(cells),
  };
  return { headline, tables, verdict };
}

const ratio4 = (value: unknown): string => { const n = num(value); return n === null ? "not reported" : n.toFixed(4); };

/** Per family: zeta against its best (fewest-bytes) matched control and against raw-zstd, held-out totals as recorded. */
function spectralSummary(verdicts: readonly Json[]): LaneTable | null {
  if (verdicts.length === 0) return null;
  const ordered = [...verdicts.filter((v) => v.designedControl !== true), ...verdicts.filter((v) => v.designedControl === true)];
  const rows = ordered.map((v) => {
    const matched = arr(v.matched).map(obj).filter((row): row is Json => row !== null);
    const best = matched.reduce<Json | null>((low, m) => (num(m.bytes) !== null && (low === null || (num(m.bytes) as number) < (num(low.bytes) as number)) ? m : low), null);
    const zstd = matched.find((m) => m.basis === "raw-zstd") ?? null;
    const losses = matched.filter((m) => m.outcome === "zeta_loses").length;
    const designed = v.designedControl === true;
    return [
      designed ? `${cell(v.family)} (designed control: harness check)` : cell(v.family),
      cell(v.zetaBytes),
      best ? `${cell(best.basis)}: ${cell(best.bytes)}` : "none recorded",
      best ? ratio4(best.ratio) : "",
      zstd ? cell(zstd.bytes) : "not run",
      zstd ? ratio4(zstd.ratio) : "",
      matched.length ? `${losses} of ${matched.length}` : "none recorded",
      designed ? `${cell(v.supported)} (harness check, not evidence)` : cell(v.supported),
    ];
  });
  return {
    id: "spectral-summary", title: "Held-out total bytes per family",
    note: "Ratio is zeta ÷ control as the report records it (shown to 4 places; below 1 means zeta used fewer bytes). The designed-control family is built for the zeta basis: it checks the harness, not the hypothesis.",
    columns: ["Family", "Zeta bytes", "Best matched control", "Ratio", "raw-zstd bytes", "Ratio vs raw-zstd", "Zeta losses", "Supported"], rows,
  };
}

function spectralTables(summary: Json, hypothesis: Json | null): Shaped {
  const development = obj(summary.development);
  const heldOut = obj(summary.heldOut);
  const timing = obj(summary.timing);
  const headline: FactPair[] = [
    ["Hypothesis result", words(summary.hypothesisResult)],
    ["Held-out losses", cell(summary.heldOutLosses)],
    ["Development trials", development ? `${cell(development.trials)} (${cell(development.failed)} failed)` : "not reported"],
    ["Held-out trials", heldOut ? `${cell(heldOut.trials)} (${cell(heldOut.failed)} failed)` : "not reported"],
    ["Stopped by", summary.stoppedBy === null ? "Completed" : words(summary.stoppedBy)],
    ...(timing ? [["Time (ms)", `development ${cell(timing.developmentMs)}, held-out ${cell(timing.heldOutMs)}, total ${cell(timing.totalMs)}`] as FactPair] : []),
  ];
  const verdictRows: string[][] = [];
  for (const v of arr(summary.verdicts).map(obj).filter((row): row is Json => row !== null)) {
    const matched = arr(v.matched).map(obj).filter((row): row is Json => row !== null);
    if (matched.length === 0) verdictRows.push([cell(v.family), cell(v.designedControl), config(v.zetaConfig), cell(v.zetaBytes), "none recorded", "", "", "", "", "", cell(v.supported)]);
    for (const m of matched) verdictRows.push([cell(v.family), cell(v.designedControl), config(v.zetaConfig), cell(v.zetaBytes), cell(m.basis), config(m.config), cell(m.bytes), cell(m.zetaMinusControl), cell(m.ratio), words(m.outcome), cell(v.supported)]);
  }
  const tables: LaneTable[] = [];
  if (verdictRows.length) tables.push({
    id: "spectral-verdicts", title: "Held-out result per family, against each matched control", note: "Total held-out bytes, exact restoration checked before sizes were recorded. Zeta − control below zero means the zeta basis used fewer bytes.",
    columns: ["Family", "Designed control", "Zeta configuration", "Zeta bytes", "Control basis", "Control configuration", "Control bytes", "Zeta − control", "Ratio", "Outcome", "Supported"], rows: verdictRows,
  });
  tables.push(...recordTable("spectral-selections", "Selected on development only", summary.selections, [
    ["Family", (row) => row.family], ["Basis", (row) => row.basis], ["Configuration", (row) => config(row.config)], ["Development bytes", (row) => row.developmentBytes], ["Development input bytes", (row) => row.developmentInputBytes],
  ]));
  const heldRows = [
    ...arr(heldOut?.selected).map((row) => ({ kind: "selected", ...(obj(row) ?? {}) })),
    ...arr(heldOut?.matched).map((row) => ({ kind: "matched", ...(obj(row) ?? {}) })),
  ];
  tables.push(...recordTable("spectral-heldout", "The single held-out pass", heldRows, [
    ["Row", (row) => row.kind], ["Family", (row) => row.family], ["Basis", (row) => row.basis], ["Configuration", (row) => config(row.config)], ["Held-out bytes", (row) => row.heldOutBytes], ["Held-out input bytes", (row) => row.heldOutInputBytes], ["Files", (row) => row.files],
  ]));
  tables.push(...recordTable("spectral-families", "Families and their files", summary.families, [
    ["Family", (row) => row.family], ["Origin", (row) => row.origin], ["Development files", (row) => arr(row.development).length], ["Held-out files", (row) => arr(row.heldOut).length], ["Provenance", (row) => arr(row.provenance).map(cell).join("; ")],
  ]));
  const protocol = obj(summary.protocol);
  const verdict: LaneVerdict = {
    headline: summary.hypothesisResult === null || summary.hypothesisResult === undefined ? "Hypothesis result not reported" : `Hypothesis ${words(summary.hypothesisResult)}`,
    facts: [
      ["Held-out losses", `${cell(summary.heldOutLosses)} (a held-out loss to any matched control is a loss for the hypothesis)`],
      ...(heldOut ? [["Held-out pass", `${cell(heldOut.trials)} trials, ${cell(heldOut.failed)} failed`] as FactPair] : []),
      ...stoppingRule(hypothesis),
      ...(protocol && str(protocol.verdictRule) ? [["Verdict rule (frozen)", cell(protocol.verdictRule)] as FactPair] : []),
    ],
    summary: spectralSummary(arr(summary.verdicts).map(obj).filter((row): row is Json => row !== null)),
  };
  return { headline, tables, verdict };
}

const ratio3 = (value: unknown): string => { const n = num(value); return n === null ? "not reported" : n < 0.001 && n > 0 ? n.toExponential(2) : n.toFixed(3); };

/**
 * The P08 follow-on lanes (riemann-conseq-report/v1: H-NQR-1, H-GAP-1, H-APR-1): where the search stopped against the
 * certified bound, per group. Ratios are the report's display values (observed ÷ bound; below 1 is inside the bound).
 */
function conseqTables(summary: Json, hypothesis: Json | null): Shaped {
  const verdicts = obj(summary.verdicts) ?? {};
  const first = obj(summary.firstFailure);
  const cost = obj(summary.cost);
  const failures = (num(verdicts.bound_violated) ?? 0) + (num(verdicts.method_disagreement) ?? 0);
  const groups = arr(summary.groups).map(obj).filter((row): row is Json => row !== null);
  const headline: FactPair[] = [
    ["Protocol", cell(summary.protocolId)],
    ["Split", cell(summary.split)],
    ["Instances checked", `${cell(summary.instances)} in ${cell(summary.trialsRun)} trial records`],
    ["Stopped by", words(summary.stoppedBy)],
    ["Observed", cell(summary.observedLabel)],
    ["Certified bound", cell(summary.boundLabel)],
    ["Secondary bound (display only)", cell(summary.controlBoundLabel)],
    ["Peak memory (bytes)", cell(summary.peakRssBytes)],
  ];
  const summaryTable: LaneTable | null = groups.length ? {
    id: "conseq-groups", title: "Where the search stopped, against the certified bound",
    note: "Ratio = observed ÷ bound (display values from the report; below 1 is inside the bound). Search and bound times are the report's own totals per group; the bound never shortens the search.",
    columns: ["Group", "Instances", "Within bound", "Failures", "Undecided", "Largest observed", "at", "Largest ratio", "Mean ratio", "Secondary ratio (max)", "Search (ms)", "Bound (ms)"],
    rows: groups.map((g) => {
      const v = obj(g.verdicts) ?? {};
      return [cell(g.group), cell(g.instances), cell(v.within_bound), cell((num(v.bound_violated) ?? 0) + (num(v.method_disagreement) ?? 0)), cell(v.undecided),
        cell(g.maxObserved), cell(g.maxObservedAt), ratio3(g.maxRatioApprox), ratio3(g.meanRatioApprox), ratio3(g.maxControlRatioApprox),
        num(g.searchNs) === null ? "not reported" : ((g.searchNs as number) / 1e6).toFixed(1), num(g.boundNs) === null ? "not reported" : ((g.boundNs as number) / 1e6).toFixed(1)];
    }),
  } : null;
  const ratios = groups.map((g) => num(g.maxRatioApprox)).filter((v): v is number => v !== null);
  const verdict: LaneVerdict = {
    headline: first
      ? `Stopped at the first failure: ${words(first.verdict)} in ${cell(first.group)} (${cell(first.at)})`
      : failures === 0
        ? `Every one of ${cell(summary.instances)} instances inside the certified bound${ratios.length ? `; the search stopped at most ${ratio3(Math.max(...ratios))} of the way to it` : ""}`
        : `${cell(failures)} failures in ${cell(summary.instances)} instances`,
    facts: [
      ["Hypothesis result", `${words(summary.hypothesisResult)}${summary.split === "development" ? " (a development run decides nothing)" : ""}`],
      ...(num(verdicts.undecided) ? [["Undecided comparisons", cell(verdicts.undecided)] as FactPair] : []),
      ...(cost && str(cost.note) ? [["What the bound buys", cell(cost.note)] as FactPair] : []),
      ...stoppingRule(hypothesis),
    ],
    summary: summaryTable,
  };
  return { headline, tables: [...countTable("conseq-verdicts", "Verdicts per instance", "Verdict", summary.verdicts)], verdict };
}

function genericTables(summary: Json | null): Shaped {
  if (!summary) return { headline: [], tables: [], verdict: null };
  const headline: FactPair[] = [];
  const tables: LaneTable[] = [];
  for (const [key, value] of Object.entries(summary)) {
    if (value === null || typeof value !== "object") headline.push([key, cell(value)]);
    else if (Array.isArray(value) && value.length && value.every((item) => obj(item))) {
      const table = recordsTable(value);
      tables.push({ id: `generic-${key}`, title: key, note: null, columns: table.columns, rows: table.rows });
    }
  }
  return { headline, tables, verdict: null };
}

const REPORT_SCHEMA = /^riemann-[a-z0-9-]+-report\/v\d+$/;

/** Reads a lane report (bare or under `report`); null for a benchmark report or anything that is not a lane report. */
export function parseLaneReport(body: unknown): LaneReportView | null {
  const outer = obj(body);
  const report = obj(outer?.report) ?? outer;
  const schema = str(report?.schema);
  // Only a schema this version reads is drawn; another version of a known report (a newer installation's) is named by
  // unsupportedReportSchema below, never drawn by the generic reading as if it were current (P15-T04).
  if (!report || !schema || !REPORT_SCHEMA.test(schema) || schema === "riemann-bench-report/v1" || !isSupported("report", schema)) return null;
  const summary = obj(report.summary);
  const hypothesis = obj(report.hypothesis);
  const shaped = schema === "riemann-arith-report/v1" && summary
    ? (hypothesis?.id === "H-PRIM-1" || Array.isArray(summary.cells) ? primTables(summary, hypothesis) : arithTables(summary, hypothesis))
    : schema === "riemann-spectral-report/v1" && summary ? spectralTables(summary, hypothesis)
      : schema === "riemann-conseq-report/v1" && summary ? conseqTables(summary, hypothesis) : genericTables(summary);
  const trials = obj(report.trials);
  const host = obj(report.host);
  const provider = obj(report.provider);
  const card = obj(report.card);
  const descriptor = obj(report.descriptor);
  const governed = obj(descriptor?.governed) ?? obj(report.governed);
  const headline: FactPair[] = [
    ...(governed && str(governed.purpose) ? [["Purpose", cell(governed.purpose)] as FactPair] : []),
    ...(governed && str(governed.experimentRevisionId) ? [["Experiment revision", cell(governed.experimentRevisionId)] as FactPair] : []),
    ...(typeof report.heldOutPass === "boolean" ? [["Held-out pass", report.heldOutPass ? "Ran (once, after selection on development)" : "Not run (development only)"] as FactPair] : []),
    ...(str(report.runLabel) ? [["Run label", cell(report.runLabel)] as FactPair] : []),
    ...(descriptor && str(descriptor.split) ? [["Split read", cell(descriptor.split)] as FactPair] : []),
    ...(descriptor && str(descriptor.seed) ? [["Seed", cell(descriptor.seed)] as FactPair] : []),
    ...shaped.headline,
    ...(report.truncatedBy ? [["Truncated by", words(report.truncatedBy)] as FactPair] : []),
    ...(card ? [["Algorithm card", `${cell(card.cardId)}: ${words(card.decision)} (${words(card.decisionStatus)})`] as FactPair] : []),
    ...(str(report.startedAt) ? [["Ran", `${cell(report.startedAt)} → ${cell(report.finishedAt)}`] as FactPair] : []),
    ...(host && str(host.cpuModel) ? [["Host", `${cell(host.cpuModel)} · ${cell(host.logicalCores)} logical cores · ${cell(host.platform)}/${cell(host.arch)}`] as FactPair] : []),
    ...(provider && str(provider.provider) ? [["Provider", `${cell(provider.provider)}${str(provider.sourcesSha256) ? ` · sources SHA-256 ${provider.sourcesSha256}` : ""}`] as FactPair] : []),
  ];
  const claims = Object.entries(obj(report.claims) ?? {}).map(([key, value]) => [key, words(value)] as FactPair);
  const heldOut = obj(report.heldOutAccess);
  const ledger = obj(report.heldOut);
  const ledgerWords = ledger && typeof ledger.grantedHeldOutAccesses === "number"
    ? `${cell(ledger.grantedHeldOutAccesses)} held-out ${ledger.grantedHeldOutAccesses === 1 ? "access" : "accesses"} granted for this protocol${ledger.heldOutAccessedMoreThanOnce === true ? " — the held-out data has been read more than once and is no longer untouched" : ""}.`
    : null;
  return {
    schema,
    hypothesisId: str(hypothesis?.id),
    hypothesisStatement: str(hypothesis?.statement),
    banner: str(report.banner),
    outcome: str(report.outcome),
    headline,
    verdict: shaped.verdict,
    claims,
    limitations: arr(report.limitations).filter((item): item is string => typeof item === "string"),
    notAClaimOf: arr(hypothesis?.notAClaimOf).filter((item): item is string => typeof item === "string"),
    heldOutAccess: [heldOut && str(heldOut.accessedAt) ? `Read at ${heldOut.accessedAt}.` : null, heldOut ? str(heldOut.note) : null, ledgerWords].filter(Boolean).join(" ") || null,
    tables: shaped.tables,
    trialCount: typeof trials?.count === "number" ? trials.count : null,
    trialsSha256: str(trials?.ndjsonSha256),
  };
}

/** A report's outcome as a status: a correctness failure and a truncation are results, worded as such. */
export function laneOutcome(outcome: string | null): { label: string; tone: "good" | "bad" | "waiting" | "neutral" } {
  switch (outcome) {
    case "completed": return { label: "Every planned trial ran", tone: "neutral" };
    case "stopped_on_failure": return { label: "Stopped at the first correctness failure", tone: "bad" };
    case "truncated": return { label: "Truncated by its budget", tone: "waiting" };
    case "completed_with_mismatch": return { label: "Completed with a count mismatch", tone: "bad" };
    default: return { label: outcome ? words(outcome) : "Outcome not reported", tone: "neutral" };
  }
}
