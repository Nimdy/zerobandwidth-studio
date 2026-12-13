import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject,mkShot } from "./helpers.mjs";
import { projectStillDirection,previewStillDirection,acceptStillDirection } from "@/lib/projects/artist-still-direction-server";
import * as store from "@/lib/projects/store";
import * as route from "@/app/api/projects/[projectId]/shots/[shotId]/still-direction/route";
import { mkdir, writeFile, symlink, unlink } from "node:fs/promises";
import path from "node:path";
const ref={filename:"plate.png",subfolder:"tests",type:"output"};
function harness(){
 const shot=mkShot({id:"shot",prompt:"Visible words."});shot.castMemberIds=[];shot.keyframe=ref;shot.keyframeRunId="old";
 const project=mkProject([shot]);let sha="a".repeat(64);const commits=[];
 return {
   project, shot, commits, setSha(v) { sha=v; },
   deps: {
    getProject:async()=>structuredClone(project),
    readArtifact:async()=>({sha256:sha,byteLength:123}),
    now:()=>"2026-09-08T12:00:00.000Z",
    commit:async(pid,sid,expected,direction,verify)=>{
     await verify(); commits.push(direction);
     return {outcome:"saved",project:{...project,shots:[{...shot,stillDirection:direction}]}};
    },
   },
  };
}
test("preview is read-only; acceptance requires the exact reviewed text and image bytes",async()=>{
 const h=harness();const first=await projectStillDirection(h.project.id,h.shot.id,h.deps);
 const draft={...first.draft,composition:{source:"plate",text:"Paint this scene in oils."},treatment:{mode:"custom",text:"Oils"},exactInstruction:" \nPaint this scene in oils.  "};
 const {preview}=await previewStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},h.deps);
 assert.equal(preview.direction.exactInstruction,draft.exactInstruction);assert.equal(preview.direction.inputs[0].sha256,"a".repeat(64));assert.equal(preview.engine,"qwen-image-edit");assert.equal(h.commits.length,0);
 await assert.rejects(()=>acceptStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},h.deps),/Preview/);
 await assert.rejects(()=>acceptStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft:{...draft,exactInstruction:"changed"},previewSha256:preview.previewSha256},h.deps),/differ from the preview/);
 h.setSha("b".repeat(64));await assert.rejects(()=>acceptStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft,previewSha256:preview.previewSha256},h.deps),/differ from the preview/);
 assert.equal(h.commits.length,0);h.setSha("a".repeat(64));
 const result=await acceptStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft,previewSha256:preview.previewSha256},h.deps);
 assert.equal(result.accepted.exactInstruction,draft.exactInstruction);assert.equal(h.commits.length,1);assert.deepEqual(result.shot.keyframe,ref);
});
test("preview catches a concurrent source edit after reading image bytes",async()=>{
 const h=harness();const first=await projectStillDirection(h.project.id,h.shot.id,h.deps);
 const draft={...first.draft,composition:{source:"plate",text:"A scene."}};
 await assert.rejects(()=>previewStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},{...h.deps,readArtifact:async()=>{h.shot.seed+=1;return {sha256:"a".repeat(64),byteLength:123};}}),/changed during preview/);
});
test("the acceptance write rechecks image bytes after preview reconstruction",async()=>{
 const h=harness();const first=await projectStillDirection(h.project.id,h.shot.id,h.deps);
 const draft={...first.draft,composition:{source:"plate",text:"A scene."}};
 const {preview}=await previewStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},h.deps);
 await assert.rejects(()=>acceptStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft,previewSha256:preview.previewSha256},{...h.deps,commit:async(...args)=>{h.setSha("b".repeat(64));return h.deps.commit(...args);}}),/changed during acceptance/);
 assert.equal(h.commits.length,0);
});
test("editing wording retains the accepted plate until current still is explicitly chosen",async()=>{
 const h=harness();const first=await projectStillDirection(h.project.id,h.shot.id,h.deps);
 const draft={...first.draft,composition:{source:"plate",text:"A scene."}};
 const {preview}=await previewStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},h.deps);
 h.shot.stillDirection={...preview.direction,acceptedAt:h.deps.now()};
 h.shot.keyframe={...ref,filename:"generated.png"};h.shot.keyframeRunId="new-run";
 const next=await projectStillDirection(h.project.id,h.shot.id,h.deps);
 assert.equal(next.draft.composition.source,"accepted-plate");
 const retained=await previewStillDirection(h.project.id,h.shot.id,{expected:next.expected,draft:{...next.draft,exactInstruction:"New wording."}},h.deps);
 assert.deepEqual(retained.preview.direction.inputs[0].ref,ref);
 const changed=await previewStillDirection(h.project.id,h.shot.id,{expected:next.expected,draft:{...next.draft,composition:{...next.draft.composition,source:"plate"}}},h.deps);
 assert.equal(changed.preview.direction.inputs[0].ref.filename,"generated.png");
});
test("real preview uses the same durable artifact verifier as admission and refuses symlink substitution",async()=>{
 const h=harness();const folder=path.join(process.env.COMFY_OUTPUT_DIR,"tests");await mkdir(folder,{recursive:true});
 const file=path.join(folder,"plate.png");await writeFile(file,Buffer.from([137,80,78,71,13,10,26,10]));
 const deps={getProject:h.deps.getProject,now:h.deps.now};
 const first=await projectStillDirection(h.project.id,h.shot.id,deps);
 const draft={...first.draft,composition:{source:"plate",text:"A scene."}};
 const good=await previewStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},deps);
 assert.equal(good.preview.direction.inputs[0].byteLength,8);
 await writeFile(path.join(folder,"different.png"),"replacement");await unlink(file);await symlink(path.join(folder,"different.png"),file);
 await assert.rejects(()=>previewStillDirection(h.project.id,h.shot.id,{expected:first.expected,draft},deps),/Cannot read the selected image/);
});
test("actual HTTP direction flow previews and accepts without rendering or overwriting media",async()=>{
 const project=await store.createProject({name:"Direction route acceptance"});const shot=await store.addShot(project.id,{label:"Photograph",prompt:"A woman at her kitchen table."});
 const context={params:Promise.resolve({projectId:project.id,shotId:shot.id})};
 const read=await route.GET(new Request("http://test"),context);assert.equal(read.status,200);const data=await read.json();
 const draft={...data.draft,treatment:{mode:"custom",text:"Available light, documentary photograph."},exactInstruction:"  A woman at her kitchen table. Available light.\n"};
 const request=body=>new Request("http://test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 const previewResponse=await route.POST(request({expected:data.expected,draft}),context);assert.equal(previewResponse.status,200);const {preview}=await previewResponse.json();
 assert.equal((await store.getProject(project.id)).shots[0].stillDirection,undefined);
 const accepted=await route.PUT(request({expected:data.expected,draft,previewSha256:preview.previewSha256}),context);assert.equal(accepted.status,200);
 const after=await store.getProject(project.id);assert.equal(after.shots[0].stillDirection.exactInstruction,draft.exactInstruction);assert.equal(after.shots[0].status,"draft");assert.equal(after.shots[0].keyframe,null);
 const stale=await route.PUT(request({expected:data.expected,draft,previewSha256:preview.previewSha256}),context);assert.equal(stale.status,409);
});
