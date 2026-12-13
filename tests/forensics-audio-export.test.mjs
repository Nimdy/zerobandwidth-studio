import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { forensicRoots } from "@/lib/forensics/storage";
import { canonicalForensicJson, forensicByteHash } from "@/lib/forensics/canonical";
import { getForensicReceipt } from "@/lib/forensics/store";
import { adoptedAudioInspection } from "./fixtures/audio-inspection-adopted.mjs";
const verify=(file,expected)=>spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",file,...(expected?["--expected-sha256",expected]:[])],{encoding:"utf8",timeout:30000});
const archive=record=>path.join(forensicRoots().exports,`${record.id}.tar`);
async function changedDerivations(source,mutate){
  const raw=await fs.readFile(source), members=new Map();
  for(let offset=0;offset<raw.length&&raw[offset]!==0;){const header=Buffer.from(raw.subarray(offset,offset+512)),name=header.subarray(0,100).toString().split("\0")[0],length=parseInt(header.subarray(124,136).toString().replace(/\0.*$/,""),8);members.set(name,{header,bytes:Buffer.from(raw.subarray(offset+512,offset+512+length))});offset+=512+Math.ceil(length/512)*512;}
  const ds=JSON.parse(members.get("derivations.json").bytes);mutate(ds);members.get("derivations.json").bytes=Buffer.from(canonicalForensicJson(ds));
  const manifest=JSON.parse(members.get("manifest.json").bytes);manifest.files=manifest.files.map(row=>({...row,sha256:forensicByteHash(members.get(row.path).bytes),byteLength:members.get(row.path).bytes.length}));members.get("manifest.json").bytes=Buffer.from(canonicalForensicJson(manifest));members.get("manifest.sha256").bytes=Buffer.from(`${forensicByteHash(members.get("manifest.json").bytes)}\n`);
  const chunks=[];for(const {header,bytes} of members.values()){header.fill(0,124,136);header.write(`${bytes.length.toString(8).padStart(11,"0")}\0`,124,12);header.fill(32,148,156);header.write(`${[...header].reduce((s,b)=>s+b,0).toString(8).padStart(6,"0")}\0 `,148,8);chunks.push(header,bytes,Buffer.alloc((512-bytes.length%512)%512));}chunks.push(Buffer.alloc(1024));const output=path.join(forensicRoots().scratch,`audio-substitution-${randomUUID()}.tar`);await fs.writeFile(output,Buffer.concat(chunks),{flag:"wx"});return output;
}
test("F10.1 complete sealed exports independently verify retained native arithmetic and exact WAV with or without originals",async()=>{
  const f=await adoptedAudioInspection({options:{start:2,count:4}}),before=canonicalForensicJson(getForensicReceipt(f.receipt.id));
  for(const includeOriginals of [true,false]){const exported=await exportForensicReceipt(f.receipt.id,{includeOriginals}),result=verify(archive(exported),exported.sha256);assert.equal(result.status,0,result.stderr||result.stdout);const record=JSON.parse(result.stdout);assert.equal(record.status,"verified");assert.equal(record.receiptSha256,f.receipt.receiptSha256);assert.deepEqual(record.originalsOmitted,includeOriginals?[]:[f.evidence.original.id]);}
  assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)),before);
});
test("F10.1 offline WAV exception refuses coherently rehashed prefix/source substitutions without changing sealed receipts",async()=>{
  const f=await adoptedAudioInspection(),exported=await exportForensicReceipt(f.receipt.id,{includeOriginals:true});
  for(const parent of [f.evidence.original,f.outputByName["audio-01-prefix.raw"]]){const changed=await changedDerivations(archive(exported),ds=>{ds.find(d=>d.outputName==="audio-03-preview.wav").parents=[parent];}),result=verify(changed);assert.equal(result.status,1,result.stdout);assert.match(result.stderr,/audio|derivation|parent/i);}
});
test("F10.1 export admission refuses plausible rehashed measurements instead of exporting an unverified success",async()=>{
  const f=await adoptedAudioInspection({validate:false,reportChange:r=>{
    const before=structuredClone(r.channels[1]);assert.equal(before.sumQ,"9");
    r.channels[1].sumQ="10";r.channels[1].meanExact={numerator:"5",denominator:"131072"};
    assert.notEqual(r.channels[1].sumQ,before.sumQ);assert.notDeepEqual(r.channels[1].meanExact,before.meanExact);
  }});
  await assert.rejects(exportForensicReceipt(f.receipt.id,{includeOriginals:true}),/do not recompute/);
});
test("F10.1 failed and cancelled sealed exports verify without fabricated applicable reports or playback",async()=>{
  for(const terminalStatus of ["failed","cancelled"]){const f=await adoptedAudioInspection({emptyFailure:true,completion:"failed",terminalStatus}),before=canonicalForensicJson(getForensicReceipt(f.receipt.id));const exported=await exportForensicReceipt(f.receipt.id,{includeOriginals:true}),result=verify(archive(exported),exported.sha256);assert.equal(result.status,0,result.stderr||result.stdout);assert.equal(JSON.parse(result.stdout).status,"verified");assert.equal(f.receipt.outputs.length,0);assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)),before);}
});
