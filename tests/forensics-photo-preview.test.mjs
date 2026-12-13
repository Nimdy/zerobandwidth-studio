import test from "node:test";
import assert from "node:assert/strict";
import { readPhotoPreview } from "@/lib/forensics/photo-preview-read-server";
import { GET } from "@/app/api/forensics/photo/[receiptId]/route";
import { GET as artifactGET } from "@/app/api/forensics/artifacts/[id]/route";
import { adoptedPhoto, photoId, photoPng } from "./fixtures/photo-preview-adopted.mjs";

test("governed photo reader joins the exact acquired JPEG, native ordinal and sibling display conversion",async()=>{
 const f=await adoptedPhoto(),view=await readPhotoPreview(f.receipt.id,f.c.id);assert.equal(view.evidence.original.sha256,f.evidence.original.sha256);assert.equal(view.nativeArtifact.sha256,f.report.frames[0].outputSha256);assert.equal(view.preview.artifact.id,f.byName["frame-000.png"].id);assert.equal(view.preview.ancestry,"SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE");assert.equal(view.preview.displayOnly,true);assert.deepEqual(view.preview.conversion,["native decode","FFmpeg conversion to rgb24","PNG encoding"]);assert.equal(view.frame.decodedOrdinal,0);assert.equal(view.frame.orientation.autoRotation,false);
 const response=await GET(new Request(`http://localhost/api/forensics/photo/${f.receipt.id}?caseId=${f.c.id}`),{params:Promise.resolve({receiptId:f.receipt.id})});assert.equal(response.status,200);assert.deepEqual(await response.json(),view);
 const png=await artifactGET(new Request(`http://localhost${view.preview.url}`),{params:Promise.resolve({id:view.preview.artifact.id})});assert.equal(png.status,200);assert.deepEqual(Buffer.from(await png.arrayBuffer()),f.blobs["frame-000.png"]);
 const original=await artifactGET(new Request(`http://localhost/api/forensics/artifacts/${f.evidence.original.id}?caseId=${f.c.id}&display=png`),{params:Promise.resolve({id:f.evidence.original.id})});assert.equal(original.status,403);
});

test("photo preview refuses foreign case, nonzero or broad native selections, failed and partial receipts",async()=>{
 const valid=await adoptedPhoto();await assert.rejects(readPhotoPreview(valid.receipt.id,photoId(999)),e=>e.code==="photo-preview-unavailable");
 for(const options of [{completion:"partial"},{completion:"failed"},{policyChange:p=>{p.frameOrdinals=[1];}},{policyChange:p=>{p.frameOrdinals=[0,1];}},{policyChange:p=>{p.streamIndex=1;}}]){const f=await adoptedPhoto(options);await assert.rejects(readPhotoPreview(f.receipt.id,f.c.id),e=>e.code==="photo-preview-unavailable");}
 const notJPEG=await adoptedPhoto({sourceBytes:Buffer.from("A filename and MIME label do not make this JPEG")});await assert.rejects(readPhotoPreview(notJPEG.receipt.id,notJPEG.c.id),e=>e.code==="photo-preview-unavailable");
});

test("retained source, raw, display, timestamp and conversion substitutions fail before an inline photo URL is returned",async()=>{
 const cases=[{reportChange:r=>{r.frames[0].sourceEvidenceId=photoId(999);}},{reportChange:r=>{r.frames[0].outputSha256="f".repeat(64);}},{reportChange:r=>{r.frames[0].decodedOrdinal=1;}},{reportChange:r=>{r.frames[0].pts="1";r.frames[0].presentationTime.numerator="1";}},{reportChange:r=>{r.frames[0].displayProxy.analysisSource=true;}},{reportChange:r=>{r.frames[0].orientation.autoRotation=true;}},{blobChange:b=>{b["frame-000.png"]=photoPng(32,24);}},{blobChange:b=>{b["frame-000.raw"]=Buffer.alloc(10);}},{blobChange:b=>{delete b["command-03.stderr"];}}];
 for(const [index,options]of cases.entries()){const f=await adoptedPhoto(options);await assert.rejects(readPhotoPreview(f.receipt.id,f.c.id),e=>e.code==="photo-preview-integrity",`mutation${index}`);}
});

test("photo execution is bound to the exact three source-decode recipes and settled decoder pins",async()=>{
 const changes=[e=>{e.commands[2].arguments.push("-ss","1");},e=>{e.commands[1].arguments[e.commands[1].arguments.indexOf("yuvj420p")]="rgb24";},e=>{e.commands[2].executableSha256="f".repeat(64);},e=>{e.commands[0].returnCode=1;},e=>{e.commands.pop();},e=>{e.network="allowed";}];
 for(const [index,executionChange]of changes.entries()){const f=await adoptedPhoto({executionChange});await assert.rejects(readPhotoPreview(f.receipt.id,f.c.id),e=>e.code==="photo-preview-integrity",`command mutation${index}`);}
 const query=await GET(new Request(`http://localhost/api/forensics/photo/${photoId(1)}?caseId=${photoId(2)}&caseId=${photoId(3)}`),{params:Promise.resolve({receiptId:photoId(1)})});assert.equal(query.status,400);
});

test("a full-resolution display PNG above 16 MiB, ordinary for a 12 MP photo, is read and served inline with its exact bytes",async()=>{
 const {crc32}=await import("node:zlib");
 const pad=png=>{const data=Buffer.concat([Buffer.from("Comment\0"),Buffer.alloc(17*1024*1024,65)]),type=Buffer.from("tEXt"),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([png.subarray(0,33),length,type,data,crc,png.subarray(33)]);};
 const f=await adoptedPhoto({blobChange:blobs=>{blobs["frame-000.png"]=pad(blobs["frame-000.png"]);}});
 const view=await readPhotoPreview(f.receipt.id,f.c.id);assert.ok(view.preview.artifact.byteLength>16*1024*1024);
 const png=await artifactGET(new Request(`http://localhost${view.preview.url}`),{params:Promise.resolve({id:view.preview.artifact.id})});
 assert.equal(png.status,200);assert.deepEqual(Buffer.from(await png.arrayBuffer()),f.blobs["frame-000.png"]);
});
