import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { planForensicsClosure, stageForensicsClosure, verifyForensicsClosure } from "../scripts/forensics-source-closure.mjs";
import { assertResolvedBuildLog } from "../scripts/check-next-build-log.mjs";

const revision = "7ab4b58e9bc481223e53788714780712d4a4cf6d";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function put(root, relative, text) {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text, { mode:0o644 }); chmodSync(file, 0o644);
}
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "forensics-closure-regression-"));
  const source = path.join(root, "reviewed"), target = path.join(root, "disposable");
  const texts = {
    "components/rnd/forensics/forensics-workspace.tsx": 'import {SpatialWorkbench} from "./spatial-workbench"; import {ResearchSceneWorkbench} from "./research-scene-viewer"; import {KnownLineageWorkbench} from "./known-lineage-workbench"; import {CaseReportWorkbench} from "./case-report-workbench"; export function ForensicsWorkspace(){return [SpatialWorkbench,ResearchSceneWorkbench,KnownLineageWorkbench,CaseReportWorkbench]};',
    "components/rnd/forensics/known-lineage-workbench.tsx": 'export function KnownLineageWorkbench(){return null};',
    "components/rnd/forensics/case-report-workbench.tsx": 'export function CaseReportWorkbench(){return null};',
    "components/rnd/forensics/spatial-workbench.tsx": 'import {SpatialQualificationNotice} from "./spatial-viewer"; export function SpatialWorkbench(){return SpatialQualificationNotice};',
    "components/rnd/forensics/spatial-viewer.tsx": 'export function SpatialQualificationNotice(){}; export function SpatialViewer(){}; export function parseSpatialView(){};',
    "components/rnd/forensics/research-scene-viewer.tsx": 'import {SpatialQualificationNotice} from "./spatial-viewer"; export function ResearchSceneWorkbench(){return SpatialQualificationNotice}; export function ResearchSceneViewer(){};',
    "app/api/forensics/cases/route.ts": 'export {answer} from "@/lib/shared";',
    "lib/shared.ts": 'export const answer=42; export async function later(){return import("./deferred")};',
    "lib/deferred.ts": 'export const deferred=true;',
    "forensics-server/jpeg_structure.py": 'METHOD="jpeg-structure/v1"\n',
    "forensics-server/pixel_domain.py": 'METHOD="pixel-domain/v1"\n',
    "forensics-server/forensics-server.sh": '#!/bin/sh\nexit 0\n',
  };
  for (const [relative, text] of Object.entries(texts)) { put(source, relative, text); put(target, relative, text); }
  put(target, ".forensics-disposable-source.json", JSON.stringify({schema:"forensics-disposable-source/v1",sourceRevision:revision}));
  const manifest = {schema:"forensics-reviewed-source/v1", revision, files:Object.keys(texts).sort().map(relative => {
    const bytes = readFileSync(path.join(source, relative)); return {path:relative,sha256:sha(bytes),byteLength:bytes.length,mode:0o644};
  })};
  return { root, source, target, manifest };
}

test("actual transitive source closure refuses stale viewer and workbench, stages exact reviewed bytes, and preserves executable mode", () => {
  const f = fixture();
  try {
    const closure = planForensicsClosure(f.source, f.manifest, revision);
    for (const owned of ["forensics-server/jpeg_structure.py", "forensics-server/pixel_domain.py"]) assert(closure.nativeOverlay.includes(owned), `owned CPU tool missing from actual deployment closure: ${owned}`);
    assert(closure.files.some(file => file.path === "lib/deferred.ts"), "literal dynamic import must be part of the closure");
    const viewer = "components/rnd/forensics/spatial-viewer.tsx";
    put(f.target, viewer, 'export function SpatialViewer(){}; export function parseSpatialView(){};');
    assert.throws(() => verifyForensicsClosure(f.target, closure, revision), /Source identity mismatch: components\/rnd\/forensics\/spatial-viewer\.tsx/);
    stageForensicsClosure(f.source, f.target, closure, revision);
    const workbench = "components/rnd/forensics/spatial-workbench.tsx";
    put(f.target, workbench, 'export function SpatialWorkbench(){return null}');
    assert.throws(() => verifyForensicsClosure(f.target, closure, revision), /Source identity mismatch: components\/rnd\/forensics\/spatial-workbench\.tsx/);
    chmodSync(path.join(f.target, "forensics-server/forensics-server.sh"), 0o755);
    const result = stageForensicsClosure(f.source, f.target, closure, revision);
    assert.equal(result.verifiedFiles, closure.files.length);
    assert.deepEqual(result.modeExceptions, [{path:"forensics-server/forensics-server.sh",sourceMode:0o644,preservedTargetMode:0o755}]);
    assert.equal(lstatSync(path.join(f.target, "forensics-server/forensics-server.sh")).mode & 0o777, 0o755);
    assert.equal(sha(readFileSync(path.join(f.target, viewer))), closure.files.find(file => file.path === viewer).sha256);
  } finally { rmSync(f.root, { recursive:true, force:true }); }
});

test("planner refuses a missing authoritative export and an unresolved local dependency", () => {
  const f = fixture();
  try {
    const viewer = f.manifest.files.find(file => file.path.endsWith("/spatial-viewer.tsx"));
    const stale = Buffer.from('export function SpatialViewer(){}; export function parseSpatialView(){};');
    put(f.source, viewer.path, stale); viewer.sha256 = sha(stale); viewer.byteLength = stale.length;
    assert.throws(() => planForensicsClosure(f.source, f.manifest, revision), /Required export missing: .*SpatialQualificationNotice/);
    // Restore the authoritative viewer, then omit the reachable deferred module.
    const correct = readFileSync(path.join(f.target, viewer.path));
    put(f.source, viewer.path, correct); viewer.sha256 = sha(correct); viewer.byteLength = correct.length;
    f.manifest.files = f.manifest.files.filter(file => file.path !== "lib/deferred.ts");
    assert.throws(() => planForensicsClosure(f.source, f.manifest, revision), /Unresolved reviewed source import: lib\/shared\.ts -> \.\/deferred/);
  } finally { rmSync(f.root, { recursive:true, force:true }); }
});

test("zero-exit Next build logs with any of the four historical missing-export warnings fail the production gate", () => {
  const warning = "Attempted import error: 'SpatialQualificationNotice' is not exported from './spatial-viewer' (imported as 'SpatialQualificationNotice').";
  const log = `Compiled with warnings\n${Array(4).fill(warning).join("\n")}\nGenerating static pages (100/100)\n`;
  assert.throws(() => assertResolvedBuildLog(log), /Unresolved production module diagnostics \(4\)/);
  assert.throws(() => assertResolvedBuildLog("export 'missing' (imported as 'missing') was not found in './dependency'"), /Unresolved production module diagnostics/);
  assert.deepEqual(assertResolvedBuildLog("Compiled successfully\nRoute (app) /rnd/forensics\n"), {unresolvedModuleDiagnostics:0});
});

test("case-report closure refuses a coherently hashed missing export or omitted module and detects stale promoted bytes", () => {
  const f = fixture();
  try {
    const relative = "components/rnd/forensics/case-report-workbench.tsx";
    const row = f.manifest.files.find(file => file.path === relative);
    const original = readFileSync(path.join(f.source, relative));
    const stale = Buffer.from('export function OldReportWorkbench(){return null};');
    put(f.source, relative, stale); row.sha256 = sha(stale); row.byteLength = stale.length;
    assert.throws(() => planForensicsClosure(f.source, f.manifest, revision), /Required export missing: .*case-report-workbench.*CaseReportWorkbench/);
    put(f.source, relative, original); row.sha256 = sha(original); row.byteLength = original.length;
    const closure = planForensicsClosure(f.source, f.manifest, revision);
    put(f.target, relative, stale);
    assert.throws(() => verifyForensicsClosure(f.target, closure, revision), /Source identity mismatch: .*case-report-workbench/);
    stageForensicsClosure(f.source, f.target, closure, revision);
    assert.equal(sha(readFileSync(path.join(f.target, relative))), row.sha256);
    f.manifest.files = f.manifest.files.filter(file => file.path !== relative);
    assert.throws(() => planForensicsClosure(f.source, f.manifest, revision), /Required Forensics entry missing: .*case-report-workbench/);
  } finally { rmSync(f.root, { recursive:true, force:true }); }
});

test("the trusted investigator verifier companion is required and staged with its Python dispatcher", () => {
  const f = fixture();
  try {
    for (const [relative, text] of [["scripts/verify-forensic-bundle.py", "# trusted dispatcher\n"], ["scripts/verify-investigator-report.py", "# prospective investigator reader\n"]]) {
      put(f.source, relative, text);
      const bytes = readFileSync(path.join(f.source, relative));
      f.manifest.files.push({ path: relative, sha256: sha(bytes), byteLength: bytes.length, mode: 0o644 });
    }
    const closure = planForensicsClosure(f.source, f.manifest, revision);
    const companion = "scripts/verify-investigator-report.py";
    assert.ok(closure.files.some(file => file.path === companion));
    stageForensicsClosure(f.source, f.target, closure, revision);
    assert.equal(sha(readFileSync(path.join(f.target, companion))), sha(readFileSync(path.join(f.source, companion))));
    put(f.target, companion, "# stale reader\n");
    assert.throws(() => verifyForensicsClosure(f.target, closure, revision), /Source identity mismatch: scripts\/verify-investigator-report\.py/);
    f.manifest.files = f.manifest.files.filter(file => file.path !== companion);
    assert.throws(() => planForensicsClosure(f.source, f.manifest, revision), /Required Forensics companion missing/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
