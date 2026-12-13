import test from "node:test";
import assert from "node:assert/strict";
import { parseVideoInspectionParameters, parseVideoInspectionReport, compareVideoInspectionReports } from "@/lib/forensics/video-inspection-types";
import { parseVideoTimingParameters } from "@/lib/forensics/video-timing-types";
import { inspectionReport } from "./fixtures/video-inspection-contract.mjs";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerResources, forensicAnalyzerCapabilities, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";

function q(n, d = 25n) { n = BigInt(n); let a = n < 0n ? -n : n, b = d; while (b) [a,b] = [b,a%b]; return { numerator: String(n/a), denominator: String(d/a) }; }
function later(start = 300) {
  const r = inspectionReport(); r.policy.startOrdinal = start;
  Object.assign(r.selection, { requestedStartOrdinal: start, actualFirstOrdinal: start, actualLastOrdinal: start + 1 });
  Object.assign(r.coverage, { requestedStartOrdinal: start, firstOrdinal: start, lastOrdinal: start + 1, probeFrameRecords: start + 2, decodedPrefixLastOrdinal: start + 1 });
  r.frames.forEach((f,i) => Object.assign(f, { outputOrdinal: start+i, rawPts: String(start+i), bestEffortTimestamp: String(start+i), filterPts: String(start+i), pktDts: String(start+i), presentationTime: q(start+i), sourceRelativeTime: q(start+i) }));
  r.previews.forEach((p,i) => p.outputOrdinal = start+i);
  Object.assign(r.adjacentIntervals[0], {fromOrdinal:start,toOrdinal:start+1}); return r;
}

test("later exact ordinal windows are separately admitted; accepted F7.1 bounds remain intact", () => {
  assert.deepEqual(parseVideoInspectionParameters({ version:"video-inspection/v1", streamIndex:0,startOrdinal:8190,frameCount:2 }), { version:"video-inspection/v1",streamIndex:0,startOrdinal:8190,frameCount:2 });
  assert.throws(() => parseVideoTimingParameters({version:"video-timing/v1",streamIndex:0,startOrdinal:300,frameCount:2}));
  for (const p of [{startOrdinal:8191},{startOrdinal:8180,frameCount:16},{frameCount:17},{startOrdinal:-1},{startOrdinal:300.1},{seekSeconds:12},{version:"video-timing/v1"}]) assert.throws(() => parseVideoInspectionParameters({version:"video-inspection/v1",streamIndex:0,startOrdinal:300,frameCount:8,...p}));
  const r = parseVideoInspectionReport(later()); assert.equal(r.frames[0].outputOrdinal,300); assert.deepEqual(r.frames[0].sourceRelativeTime,q(300));
});

test("requested position, actual prefix, raw source origin and display identities cannot silently shift", () => {
  for (const mutate of [r=>r.selection.actualFirstOrdinal++,r=>r.selection.strategy="keyframe-seek",r=>r.selection.sourceFirstRawPts="1",r=>r.frames[0].sourceRelativeTime=q(0),r=>r.previews[0].outputOrdinal++,r=>r.previews[0].nativeSha256="f".repeat(64),r=>r.previews[0].ffmpegSha256="f".repeat(64),r=>r.previews[0].width++,r=>r.previews[0].displayOnly=false,r=>r.previews.pop(),r=>r.coverage.firstOrdinal--,r=>r.coverage.decodedPrefixLastOrdinal++,r=>r.coverage.sourceEndOfStream="verified"]) {
    const r=later(); mutate(r); assert.throws(()=>parseVideoInspectionReport(r));
  }
});

test("missing source clock leaves available absolute PTS intact without manufacturing relative time", () => {
  const r=later();r.selection.sourceFirstRawPts=null;r.frames.forEach(f=>f.sourceRelativeTime=null);
  assert.equal(parseVideoInspectionReport(r).frames[0].timestampStatus,"AVAILABLE");
  r.frames[0].sourceRelativeTime=q(300);assert.throws(()=>parseVideoInspectionReport(r));
});

test("large ticks preserve exact source-relative differences and independent comparison domains", () => {
  const r=later(), origin=9007199254740992n;r.selection.sourceFirstRawPts=String(origin);
  r.frames.forEach((f,i)=>Object.assign(f,{rawPts:String(origin+300n+BigInt(i)),bestEffortTimestamp:String(origin+300n+BigInt(i)),pktDts:String(origin+300n+BigInt(i)),filterPts:String(origin+300n+BigInt(i)),presentationTime:q(origin+300n+BigInt(i))}));
  assert.deepEqual(parseVideoInspectionReport(r).frames[0].sourceRelativeTime,q(300));
  const b=later(302);assert.equal(compareVideoInspectionReports(later(),b).comparable,true);
  b.decoder.ffmpegSha256="e".repeat(64);assert.equal(compareVideoInspectionReports(later(),b).comparable,false);
});

test("accepted native F7.1 remains available while a new source-only F7.2 waits for its native declaration", async () => {
  const registry = { protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers: FORENSIC_ANALYZER_IDS.filter(id => id !== "video-inspection").map(id => ({ id, version:"1", implementationSha256:"a".repeat(64), environmentSha256:"b".repeat(64), available:true, reason:null, resources:forensicAnalyzerResources(id), capabilities:forensicAnalyzerCapabilities(id) })) };
  const result = await listForensicAnalyzers({profileId:()=>"dgx-spark",service:async()=>registry});
  assert.equal(result.service.available,true);
  assert.equal(result.analyzers.find(a=>a.id==="video-timing").available,true);
  const pending=result.analyzers.find(a=>a.id==="video-inspection");assert.equal(pending.available,false);assert.equal(pending.revision,null);
});
