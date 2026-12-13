import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/forensics/store";
import { adoptedAudioInspection } from "./fixtures/audio-inspection-adopted.mjs";
const input = f => ({caseId:f.spec.caseId,evidenceId:f.evidence.id,experimentId:f.spec.id,attemptId:f.attempt.id,analyzer:f.spec.analyzer,parametersSha256:f.spec.parametersSha256,parents:[f.outputByName["audio-02-selected.raw"]],role:"display-proxy"});
test("F10.1 WAV ancestry exception is closed to exact same-attempt selected PCM, source, analyzer and basename", async () => {
  const f=await adoptedAudioInspection(), original=input(f), ds=store.listCaseDerivations(f.spec.caseId);
  assert.equal(store.isAudioInspectionDisplayParent(original,"audio-03-preview.wav",f.spec,ds),true);
  assert.deepEqual(ds.find(d=>d.outputName==="audio-03-preview.wav").parents,original.parents);
  for (const mutate of [i=>{i.caseId=randomUUID();},i=>{i.evidenceId=randomUUID();},i=>{i.experimentId=randomUUID();},i=>{i.attemptId=randomUUID();},i=>{i.parametersSha256="0".repeat(64);},i=>{i.analyzer.id="pixel-domain";},i=>{i.role="analysis-report";},i=>{i.parents=[f.evidence.original];},i=>{i.parents=[f.outputByName["audio-01-prefix.raw"]];},i=>{i.parents.push(f.evidence.original);},i=>{i.parents[0].sha256="0".repeat(64);}]) {const altered=structuredClone(original);mutate(altered);assert.equal(store.isAudioInspectionDisplayParent(altered,"audio-03-preview.wav",f.spec,ds),false);}
  for(const name of ["preview.wav","audio-03-preview.png","../audio-03-preview.wav","audio-02-selected.raw"])assert.equal(store.isAudioInspectionDisplayParent(original,name,f.spec,ds),false);
  for(const mutate of [s=>{s.analyzer.id="capture-residual";},s=>{s.resources.gpu=true;},s=>{s.parameters.version="audio-inspection/v2";},s=>{s.inputs[0].role="generic-derived";}]){const s=structuredClone(f.spec);mutate(s);assert.equal(store.isAudioInspectionDisplayParent(original,"audio-03-preview.wav",s,ds),false);}
  for(const mutate of [d=>{d.evidenceId=randomUUID();},d=>{d.attemptId=randomUUID();},d=>{d.parents=[f.outputByName["audio-01-prefix.raw"]];},d=>{d.outputName="other.raw";}]){const changed=structuredClone(ds),selected=changed.find(d=>d.outputName==="audio-02-selected.raw");mutate(selected);assert.equal(store.isAudioInspectionDisplayParent(original,"audio-03-preview.wav",f.spec,changed),false);}
});
test("F10.1 actual adoption refuses native prefix, wrong case/source and arbitrary derived display ancestry", async () => {
  const f=await adoptedAudioInspection({seal:false}), before=store.listCaseDerivations(f.spec.caseId);
  for(const mutate of [i=>{i.evidenceId=randomUUID();},i=>{i.parents=[f.outputByName["audio-01-prefix.raw"]];},i=>{i.parents=[f.evidence.original];},i=>{i.parents.push(f.evidence.original);}]){const changed=input(f);mutate(changed);await assert.rejects(store.adoptDerivedArtifact(changed,"audio-03-preview.wav"),/Derived parents/);}
  await assert.rejects(store.adoptDerivedArtifact(input(f),"arbitrary.wav"),/Derived parents/);
  assert.deepEqual(store.listCaseDerivations(f.spec.caseId),before);
});
