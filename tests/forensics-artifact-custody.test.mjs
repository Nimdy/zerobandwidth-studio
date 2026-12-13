/** Custody of a just-created artifact (F15 dry-run correction). The investigator is shown the exact archive that
 * was just created, from that creation's own sealed server record: never an earlier archive's hash, never a
 * receipt, report or print digest, and nothing at all after a failed creation. The dashboard runs against the
 * real route handlers and store, so each displayed SHA-256 is checked against the archive bytes on disk. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { forensicRoots } from "@/lib/forensics/storage";
import { listCaseAudit } from "@/lib/forensics/store";
import { createInvestigatorReportExport } from "@/lib/forensics/investigator-report-export";
import { createdArtifactIdentity } from "@/lib/forensics/artifact-identity";
import * as casesRoute from "@/app/api/forensics/cases/route";
import * as caseRoute from "@/app/api/forensics/cases/[id]/route";
import * as investigationRoute from "@/app/api/forensics/cases/[id]/investigation/route";
import * as reportsRoute from "@/app/api/forensics/cases/[id]/reports/route";
import * as investigatorRoute from "@/app/api/forensics/cases/[id]/investigator-reports/route";
import * as exportsRoute from "@/app/api/forensics/exports/route";
import { investigatorReportFixture } from "./fixtures/investigator-report.mjs";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

const workspaceModule = "@/components/rnd/forensics/forensics-workspace";
const clientModules = [workspaceModule, "@/components/rnd/forensics/case-report-workbench", "@/components/rnd/forensics/investigator-report-workbench", "@/components/rnd/forensics/artifact-created-notice", "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"];
const archiveSha = async id => createHash("sha256").update(await fs.readFile(path.join(forensicRoots().exports, `${id}.tar`))).digest("hex");
const text = node => renderedText(node).replace(/\s+/g, " ").trim();
const one = (tree, predicate, what) => { const found = renderedNodes(tree, predicate); assert.equal(found.length, 1, what); return found[0]; };
const control = (tree, label) => one(tree, n => n.props["aria-label"] === label, label);
const notices = tree => renderedNodes(tree, n => typeof n.props["data-artifact-kind"] === "string");
const alerts = tree => renderedNodes(tree, n => n.props.role === "alert").map(text);
const notice = tree => { const found = notices(tree); assert.equal(found.length, 1, `exactly one created-artifact notice; alerts: ${JSON.stringify(alerts(tree))}`); return found[0]; };
const auditExports = (caseId, schema) => listCaseAudit(caseId).filter(e => e.kind === "export-created" && e.details.schema === schema);

/** The dashboard over the real routes. `faults` replaces one route call, keyed "METHOD /sub-route". */
async function dashboard(f, faults = {}) {
  const before = { fetch: globalThis.fetch, document: globalThis.document }, calls = [], pending = new Set(), downloads = [];
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.href); } }), querySelector: () => null };
  const serve = async (url, init = {}) => {
    const u = new URL(String(url), "http://localhost"), method = init.method ?? "GET";
    calls.push({ method, path: u.pathname });
    const request = new Request(u, { method, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }) });
    if (u.pathname === "/api/forensics/analyzers") return Response.json({ service: { available: false, reason: "No native backend is needed to package retained records." }, analyzers: [] });
    if (u.pathname === "/api/forensics/cases") { const all = await (await casesRoute.GET()).json(); return Response.json({ cases: all.cases.filter(c => c.id === f.c.id) }); }
    if (u.pathname === "/api/forensics/exports" && method === "POST") return faults["POST /exports"] ? faults["POST /exports"](request) : exportsRoute.POST(request);
    const m = /^\/api\/forensics\/cases\/([^/]+)(\/[a-z-]+)?$/.exec(u.pathname), route = m && { "": caseRoute, "/investigation": investigationRoute, "/reports": reportsRoute, "/investigator-reports": investigatorRoute }[m[2] ?? ""];
    if (!route) throw Error(`Unexpected request ${method} ${u.pathname}`);
    const context = { params: Promise.resolve({ id: m[1] }) }, fault = faults[`${method} ${m[2] ?? ""}`];
    return fault ? fault(request, context, route) : route[method](request, context);
  };
  // A request is in flight until its handler settles, so a fire-and-forget click is awaited by `flush`.
  globalThis.fetch = (url, init) => { const p = serve(url, init); pending.add(p); p.finally(() => pending.delete(p)).catch(() => undefined); return p; };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules }), { ForensicsWorkspace } = await runtime.load(workspaceModule);
  const draw = () => runtime.render(ForensicsWorkspace, {});
  const flush = async () => { for (let i = 0; i < 40; i++) { draw(); await runtime.flushEffects(); if (pending.size) await Promise.allSettled([...pending]); else if (i >= 10) break; } return draw(); };
  const tab = label => renderedButton(control(draw(), "Investigation workspace"), label);
  return {
    calls, downloads, draw, flush,
    async reports() { await flush(); await clickRendered(tab("Reports")); return flush(); },
    async caseReport({ originals = false } = {}) {
      const r = f.receipt; control(draw(), `Include report receipt ${r.id}`).props.onChange({ target: { checked: true } });
      if (r.findings.length) control(draw(), `Include finding ${r.id} ${r.findings[0].id}`).props.onChange({ target: { checked: true } });
      const include = control(draw(), "Include case report original bytes"); if (include.props.checked !== originals) include.props.onChange({ target: { checked: originals } });
      await clickRendered(renderedButton(draw(), "Seal report and evidence package")); return flush();
    },
    async openReceipt() {
      control(draw(), `Include report receipt ${f.receipt.id}`).props.onChange({ target: { checked: true } });
      await clickRendered(renderedButton(draw(), `Open supporting receipt ${f.receipt.id.slice(0, 8)}`)); return flush();
    },
    async investigatorReport(title) {
      if (title) control(draw(), "Investigator report title").props.onChange({ target: { value: title } });
      for (const label of [`Report question ${f.question.event.id}`, `Report finding ${f.finding.event.id}`]) { const box = control(draw(), label); if (!box.props.checked) box.props.onChange({ target: { checked: true } }); }
      control(draw(), `Supporting package ${f.receipt.id}`).props.onChange({ target: { value: f.selection.supportingExports[0].exportId } });
      await clickRendered(renderedButton(draw(), "Create investigator report")); return flush();
    },
    dispose() { runtime.dispose(); globalThis.fetch = before.fetch; if (before.document === undefined) delete globalThis.document; else globalThis.document = before.document; },
  };
}

test("custody 1–3: a case report shows its own archive hash, a later investigator report shows only its own, and the two are never interchanged", async () => {
  const f = await investigatorReportFixture(), w = await dashboard(f);
  try {
    let tree = await w.reports(); assert.equal(notices(tree).length, 0, "opening Reports announces nothing");
    tree = await w.caseReport();
    let n = notice(tree); const caseExport = n.props["data-artifact-id"], sha = await archiveSha(caseExport);
    assert.match(listCaseAudit(f.c.id).find(e => e.kind === "export-created" && e.subjectId === caseExport).details.schema, /^forensic-case-export\//, "the named artifact is a case report package");
    assert.notEqual(caseExport, f.legacy.record.id);
    assert.equal(n.props["data-artifact-kind"], "case-report"); assert.equal(n.props["data-artifact-id"], caseExport); assert.equal(n.props["data-artifact-sha256"], sha, "the displayed SHA-256 is the case report archive's own bytes");
    assert.notEqual(sha, f.legacy.record.sha256, "never an older case report's hash");
    assert.match(text(n), /Case report evidence package created/); assert.match(text(n), /Retain this SHA-256 independently now/); assert.ok(text(n).includes(sha));
    assert.equal(text(n).includes("included verifier"), false); assert.match(text(n), /trusted copy of the verifier, obtained separately/);
    assert.equal(one(n, x => x.type === "a", "one download link").props.href, `/api/forensics/exports/${caseExport}`);

    tree = await w.investigatorReport("Custody test investigator report");
    n = notice(tree); const investigatorExport = n.props["data-artifact-id"], investigatorSha = await archiveSha(investigatorExport);
    assert.equal(auditExports(f.c.id, "forensic-investigator-export/v1").at(-1).subjectId, investigatorExport, "the newest investigator archive, not an earlier one");
    assert.equal(n.props["data-artifact-kind"], "investigator-report"); assert.equal(n.props["data-artifact-id"], investigatorExport); assert.equal(n.props["data-artifact-sha256"], investigatorSha);
    assert.match(text(n), /Investigator report archive created/);
    assert.equal(text(n).includes(sha), false, "the earlier case report hash is no longer offered for retention");
    const created = (await (await investigatorRoute.GET(new Request(`http://localhost/x?exportId=${investigatorExport}&format=json`), { params: Promise.resolve({ id: f.c.id }) })).json());
    for (const other of [created.reportSha256, created.htmlSha256, f.selection.supportingExports[0].sha256, sha]) assert.equal(text(n).includes(other), false, "no report, print, package or other archive digest stands in for the archive digest");
    const panel = control(tree, "Investigator report archive identity"); assert.ok(text(panel).includes(investigatorSha)); assert.ok(text(panel).includes(investigatorExport));
    assert.ok(text(control(tree, "Sealed case report")).includes(sha), "the case report keeps its own identity beside the new one");
  } finally { w.dispose(); }
});

test("custody 4: switching between retained investigator reports shows each one's own identity", async () => {
  const f = await investigatorReportFixture(), earlier = await createInvestigatorReportExport(f.c.id, f.selection), w = await dashboard(f);
  try {
    await w.reports(); let tree = await w.investigatorReport("A later investigator report");
    const later = auditExports(f.c.id, "forensic-investigator-export/v1").map(e => e.subjectId).find(id => id !== earlier.record.id), laterSha = await archiveSha(later), earlierSha = await archiveSha(earlier.record.id);
    assert.notEqual(laterSha, earlierSha);
    for (const [id, expected] of [[earlier.record.id, earlierSha], [later, laterSha], [earlier.record.id, earlierSha]]) {
      await clickRendered(renderedButton(w.draw(), `Open investigator report ${id}`)); tree = await w.flush();
      const panel = text(control(tree, "Investigator report archive identity"));
      assert.ok(panel.includes(id) && panel.includes(expected), `report ${id} shows its own archive identity`);
      assert.equal(panel.includes(id === later ? earlierSha : laterSha), false);
      assert.equal(notice(tree).props["data-artifact-id"], later, "the created notice still names the archive that was created, by id");
      assert.equal(notice(tree).props["data-artifact-sha256"], laterSha);
    }
  } finally { w.dispose(); }
});

test("custody 5: a failed creation leaves no stale success and no hash to copy", async () => {
  const f = await investigatorReportFixture(), before = auditExports(f.c.id, "forensic-investigator-export/v1").length;
  const w = await dashboard(f, { "POST /investigator-reports": () => Response.json({ error: "Simulated refusal before any archive was written." }, { status: 503 }) });
  try {
    await w.reports(); let tree = await w.caseReport(); assert.equal(notice(tree).props["data-artifact-kind"], "case-report");
    tree = await w.investigatorReport();
    assert.equal(notices(tree).length, 0, "the previous success is cleared when the next creation starts and is not restored by its failure");
    assert.equal(renderedNodes(tree, n => typeof n.props["data-artifact-sha256"] === "string").length, 0);
    assert.match(text(tree), /Simulated refusal before any archive was written/);
    assert.equal(auditExports(f.c.id, "forensic-investigator-export/v1").length, before);
  } finally { w.dispose(); }
});

test("custody 6: an idempotent retry after a lost response shows the one retained archive", async () => {
  const f = await investigatorReportFixture(), before = auditExports(f.c.id, "forensic-investigator-export/v1").length; let lost = true;
  const w = await dashboard(f, { "POST /investigator-reports": async (request, context, route) => { const response = await route.POST(request, context); if (!lost) return response; lost = false; if (response.status !== 201) return response; return Response.json({ error: "Response lost after the archive was sealed." }, { status: 502 }); } });
  try {
    await w.reports(); let tree = await w.investigatorReport("Retried investigator report");
    assert.equal(notices(tree).length, 0, "nothing is announced for a response that never arrived");
    assert.equal(auditExports(f.c.id, "forensic-investigator-export/v1").length, before + 1, "the server did seal one archive");
    await clickRendered(renderedButton(w.draw(), "Retry identical report request")); tree = await w.flush();
    const all = auditExports(f.c.id, "forensic-investigator-export/v1"); assert.equal(all.length, before + 1, "the retry creates nothing new");
    const retained = all.at(-1).subjectId, n = notice(tree);
    assert.equal(n.props["data-artifact-id"], retained); assert.equal(n.props["data-artifact-sha256"], await archiveSha(retained));
  } finally { w.dispose(); }
});

test("custody 7–8: receipt bundles and case packages with and without originals each show their own bytes and originals setting", async () => {
  const f = await investigatorReportFixture(), w = await dashboard(f);
  try {
    await w.reports(); let tree = await w.caseReport({ originals: true });
    const first = notice(tree), firstId = first.props["data-artifact-id"];
    assert.equal(first.props["data-artifact-sha256"], await archiveSha(firstId)); assert.match(text(first), /Original media Included/);
    tree = await w.caseReport({ originals: false });
    const second = notice(tree), secondId = second.props["data-artifact-id"];
    assert.notEqual(secondId, firstId); assert.equal(second.props["data-artifact-sha256"], await archiveSha(secondId)); assert.match(text(second), /Original media Omitted/);
    assert.equal(text(second).includes(first.props["data-artifact-sha256"]), false);

    tree = await w.openReceipt(); assert.equal(control(tree, "Sealed receipt").props.value, f.receipt.id);
    const include = one(one(tree, n => n.type === "label" && text(n).includes("Include original source media in export"), "originals toggle"), n => n.type === "input", "checkbox");
    for (const originals of [false, true]) {
      include.props.onChange({ target: { checked: originals } }); await w.flush();
      await clickRendered(renderedButton(w.draw(), "Export evidence bundle")); tree = await w.flush();
      const n = notice(tree), id = n.props["data-artifact-id"];
      assert.equal(n.props["data-artifact-kind"], "receipt-export"); assert.equal(n.props["data-artifact-sha256"], await archiveSha(id));
      assert.match(text(n), originals ? /Original media Included/ : /Original media Omitted/); assert.ok(text(n).includes(f.receipt.id));
      assert.equal(w.downloads.at(-1), `/api/forensics/exports/${id}`, "the consistent bundle is downloaded");
      assert.equal(text(n).includes("Run the included verifier"), false);
    }
  } finally { w.dispose(); }
});

test("custody: an identity is unavailable, never guessed, when the response does not name the exact archive", () => {
  const id = "00000000-0000-4000-8000-000000000001", sha = "a".repeat(64), good = { exportId: id, record: { id, sha256: sha, byteLength: 10, includeOriginals: false, receiptId: id } };
  assert.equal(createdArtifactIdentity("receipt-export", good, { receiptId: id }).status, "available");
  for (const bad of [null, {}, { ...good, exportId: "00000000-0000-4000-8000-000000000002" }, { ...good, record: { ...good.record, sha256: "A".repeat(64) } }, { ...good, record: { ...good.record, sha256: undefined } },
    { ...good, record: { ...good.record, byteLength: 0 } }, { ...good, record: { ...good.record, includeOriginals: "yes" } }, { exportId: id, reportSha256: sha, htmlSha256: sha, record: { id, byteLength: 10, includeOriginals: true } }]) {
    const v = createdArtifactIdentity("investigator-report", bad); assert.equal(v.status, "unavailable"); assert.equal(Object.hasOwn(v, "sha256"), false);
  }
  // A receipt bundle's packaged receipt must come from the sealed record and equal the one requested.
  const ok = createdArtifactIdentity("receipt-export", good, { receiptId: id }); assert.equal(ok.receiptId, good.record.receiptId);
  const other = "00000000-0000-4000-8000-000000000003";
  for (const [why, response, requested] of [["different", good, other], ["missing", { ...good, record: { ...good.record, receiptId: undefined } }, id],
    ["malformed", { ...good, record: { ...good.record, receiptId: "receipt-1" } }, "receipt-1"], ["not a string", { ...good, record: { ...good.record, receiptId: 1 } }, id],
    ["not lower-case canonical", { ...good, record: { ...good.record, receiptId: "ABCDEF01-2345-4678-9ABC-DEF012345678" } }, "ABCDEF01-2345-4678-9ABC-DEF012345678"], ["none requested", good, undefined]]) {
    const v = createdArtifactIdentity("receipt-export", response, { receiptId: requested });
    assert.equal(v.status, "unavailable", why); for (const k of ["sha256", "downloadUrl", "receiptId"]) assert.equal(Object.hasOwn(v, k), false, `${why}: no ${k}`);
  }
  assert.equal(Object.hasOwn(createdArtifactIdentity("case-report", good, { receiptId: id }), "receiptId"), false, "only a receipt bundle carries a packaged receipt");
});

test("custody: a receipt bundle whose sealed record omits, misnames or malforms its receipt is shown as identity unavailable, with nothing to copy or download", async () => {
  const f = await investigatorReportFixture(), other = "00000000-0000-4000-8000-0000000000aa";
  for (const [why, alter] of [["missing", r => { delete r.record.receiptId; }], ["mismatched", r => { r.record.receiptId = other; }], ["malformed", r => { r.record.receiptId = 42; }]]) {
    let sealed;
    const w = await dashboard(f, { "POST /exports": async request => { const real = await (await exportsRoute.POST(request)).json(); sealed = structuredClone(real); alter(real); return Response.json(real, { status: 201 }); } });
    try {
      await w.reports(); await w.openReceipt();
      await clickRendered(renderedButton(w.draw(), "Export evidence bundle")); const tree = await w.flush(), n = notice(tree);
      assert.equal(n.props["data-artifact-identity"], "unavailable", why); assert.equal(n.props.role, "alert", why);
      assert.equal(renderedNodes(tree, x => typeof x.props["data-artifact-sha256"] === "string").length, 0, `${why}: no SHA-256 is offered`);
      assert.equal(renderedNodes(n, x => x.type === "a").length, 0, `${why}: no download link`);
      assert.deepEqual(w.downloads, [], `${why}: nothing is downloaded`);
      for (const value of [sealed.record.sha256, sealed.exportId, f.receipt.id, other]) assert.equal(text(n).includes(value), false, `${why}: the notice names no identity`);
      assert.match(text(n), /Receipt evidence bundle created · identity unavailable/); assert.match(text(n), /Do not record a SHA-256 from this screen/);
    } finally { w.dispose(); }
  }
});
