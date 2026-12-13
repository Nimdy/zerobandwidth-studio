import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { readAudioInspection, readGovernedAudioPreview, validateAudioInspectionOutputs, validateAudioWavBytes } from "@/lib/forensics/audio-read-server";
import { GET as artifactGet } from "@/app/api/forensics/artifacts/[id]/route";
import { adoptedAudioInspection, syntheticAudioMaterial } from "./fixtures/audio-inspection-adopted.mjs";

const refuse = error => error?.status === 409 || /Recorded audio inspection:/.test(error?.message ?? "");
test("F10.1 complete sealed readback preserves original, selected sample identities and exact display-only WAV", async () => {
  const f = await adoptedAudioInspection({ options:{ start:2,count:4 }, withoutPos:true });
  const view = await readAudioInspection(f.receipt.id,f.spec.caseId);
  assert.equal(view.receipt.receiptSha256,f.receipt.receiptSha256);
  assert.equal(view.evidence.original.sha256,f.evidence.original.sha256);
  assert.equal(view.receipt.outputs.length,15);
  assert.equal(view.report.coverage.actualStartSample,2);
  assert.deepEqual(view.nativeArtifacts.selected,f.outputByName["audio-02-selected.raw"]);
  assert.equal(view.preview.sourceSelectedSha256,view.nativeArtifacts.selected.sha256);
  const governed = await readGovernedAudioPreview(f.receipt.id,f.spec.caseId,view.preview.artifact.id);
  assert.deepEqual(governed.bytes.subarray(80),f.blobs["audio-02-selected.raw"]);
  await assert.rejects(readAudioInspection(f.receipt.id,randomUUID()),e => e.status === 404);
  for (const id of [f.evidence.original.id,view.nativeArtifacts.prefix.id,view.nativeArtifacts.selected.id,randomUUID()]) await assert.rejects(readGovernedAudioPreview(f.receipt.id,f.spec.caseId,id),e => e.status === 403);
});
test("F10.1 actual readback refuses coherent source/window, method/command, configuration and report-stdout substitutions", async () => {
  for (const change of [
    { reportChange:r => { r.input.sha256="0".repeat(64); } },
    { executionChange:e => { e.commands[3].arguments.push("-ar","44100"); } },
    { executionChange:e => { e.commands[4].scriptSha256="0".repeat(64); } },
    { executionChange:e => { e.commands[4].executableSha256="0".repeat(64); } },
    { executionChange:e => { e.commands[4].returnCode=1; } },
    { configChange:c => { c.policy.startSample++; } },
    { stdoutChange:r => { r.limitations=["substituted stdout"]; } },
  ]) { const f=await adoptedAudioInspection({ ...change,validate:false }); await assert.rejects(readAudioInspection(f.receipt.id,f.spec.caseId),refuse); }
});
test("F10.1 exact measurement recomputation rejects algebraically plausible report/stdout substitutions", async () => {
  const mutate = r => {
    const before=structuredClone(r.channels[1]);
    assert.equal(before.sumQ,"9");
    r.channels[1].sumQ="10";r.channels[1].meanExact={numerator:"5",denominator:"131072"};
    assert.notEqual(r.channels[1].sumQ,before.sumQ);
    assert.notDeepEqual(r.channels[1].meanExact,before.meanExact);
  };
  const f=await adoptedAudioInspection({ reportChange:mutate,validate:false });
  await assert.rejects(readAudioInspection(f.receipt.id,f.spec.caseId),/do not recompute/);
});
test("F10.1 selected PCM and WAV substitutions fail independent native-slice and wrapper guards", async () => {
  const materials=syntheticAudioMaterial(), report=materials.report, selected=materials.blobs["audio-02-selected.raw"], wav=materials.blobs["audio-03-preview.wav"];
  const changed=Buffer.from(wav);changed[80]^=1;
  const rehashed=structuredClone(report);rehashed.preview.sha256=forensicByteHash(changed);
  assert.throws(() => validateAudioWavBytes(changed,selected,rehashed),/exact fixed wrapper/);
  const other=Buffer.from(selected);other[0]^=1;
  assert.throws(() => validateAudioWavBytes(wav,other,report),/exact fixed wrapper/);
  const f=await adoptedAudioInspection({validate:false,blobChange:(blobs,r) => {
    blobs["audio-02-selected.raw"]=Buffer.from(blobs["audio-02-selected.raw"]);blobs["audio-02-selected.raw"][0]^=1;
    const digest=forensicByteHash(blobs["audio-02-selected.raw"]);r.retained.selectedRaw.sha256=digest;r.preview.dataSha256=digest;r.preview.sourceSelectedSha256=digest;
    blobs["report.json"]=Buffer.from(JSON.stringify(r));blobs["command-05.stdout"]=Buffer.from(JSON.stringify(r));
  }});
  await assert.rejects(readAudioInspection(f.receipt.id,f.spec.caseId),/exact retained prefix slice/);
});
test("F10.1 governed HTTP WAV accepts only its exact receipt and one bounded byte range", async () => {
  const f=await adoptedAudioInspection(), wav=f.outputByName["audio-03-preview.wav"], get=(id=wav.id,suffix=`&display=wav&receiptId=${f.receipt.id}`,range) => artifactGet(new Request(`http://isolated/api/forensics/artifacts/${id}?caseId=${f.spec.caseId}${suffix}`,{headers:range?{range}:{}}),{params:Promise.resolve({id})});
  const response=await get();assert.equal(response.status,200);assert.equal(response.headers.get("content-type"),"audio/wav");assert.equal(response.headers.get("cache-control"),"private, no-store");assert.deepEqual(Buffer.from(await response.arrayBuffer()),f.blobs["audio-03-preview.wav"]);
  for (const range of ["bytes=0-79","bytes=80-","bytes=-4"]) { const r=await get(wav.id,undefined,range);assert.equal(r.status,206);assert.ok(r.headers.get("content-range").startsWith("bytes ")); }
  for (const range of ["bytes=0-1,4-5","bytes=-0","bytes=999999-","bytes=4-2","bytes=-"]) assert.equal((await get(wav.id,undefined,range)).status,416);
  assert.equal((await get(wav.id,"&display=wav")).status,400);
  assert.equal((await get(wav.id,`&display=wav&receiptId=${randomUUID()}`)).status,404);
  assert.equal((await get(f.evidence.original.id)).status,403);
  assert.equal((await get(f.outputByName["audio-02-selected.raw"].id)).status,403);
  const generic=await get(wav.id,"");assert.equal(generic.headers.get("content-type"),"application/octet-stream");assert.ok(generic.headers.get("content-disposition").startsWith("attachment;"));
});
test("F10.1 failed and cancelled receipts remain readable without inventing measurements or playback", async () => {
  for (const terminalStatus of ["failed","cancelled"]) { const f=await adoptedAudioInspection({emptyFailure:true,completion:"failed",terminalStatus});const view=await readAudioInspection(f.receipt.id,f.spec.caseId);assert.equal(view.receipt.completion,"failed");assert.equal(view.report,null);assert.equal(view.preview,null);assert.equal(view.nativeArtifacts,null);await assert.rejects(readGovernedAudioPreview(f.receipt.id,f.spec.caseId,randomUUID()),e=>e.status===403); }
});
