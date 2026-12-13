import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {compileWorkflowPackage} from "@/lib/comfy/workflow-package-server";
import {getWorkflowCatalog} from "@/lib/comfy/workflow-catalog";
import {LAB_PRISM_GATES} from "@/lib/comfy/ltx25-lab-prism-packages";
import {derivePrismGraph} from "../scripts/derive-lab-prism-templates.mjs";
import {hasLabPrismPreview} from "@/lib/lab/lab-prism-preview";
const catalog=await getWorkflowCatalog();
const sha="7".repeat(64);
const adapterResolver=()=>({sha256:sha,byteLength:1000,state:"available",engineFamily:"ltx25-22b"});
const entry=id=>catalog.artifacts.find(a=>a.id===id);
async function compile(id,values){
 const e=entry(id), source=JSON.parse(fs.readFileSync("templates/"+id+".json","utf8"));
 return compileWorkflowPackage({artifactId:id,expectedRevisionId:id+"@sha256:"+e.rawSha256,
 bindings:e.declaredSlots.map(slot=>{let value=source;for(const p of slot.path)value=value[p];return {slotId:slot.id,value:values[slot.id]??value};})},{adapterResolver});
}
for(const gate of LAB_PRISM_GATES.filter(g=>g.lane.startsWith("t2v"))){
 test(gate.lane+": real compiled graph is precisely its parent's observer surgery, with the same composed weights",async()=>{
  const bound={prompt:"fixture portrait",seed:424242,width:1920,height:1088,durationSeconds:5,fps:24,adapter:"cockpit/"+sha+".safetensors",adapterStrength:0.75,outputPrefix:"video/lab/control"};
  const twin=await compile(gate.twin,bound), observed=await compile(gate.prism,bound), broken=await compile(gate.breakTest,bound);
  assert.deepEqual(observed.workflow,derivePrismGraph(twin.workflow,{breakTest:false}));
  assert.deepEqual(broken.workflow,derivePrismGraph(twin.workflow,{breakTest:true}));
  assert.deepEqual(observed.modelManifest,twin.modelManifest);
  assert.equal(hasLabPrismPreview(gate.prism),true);assert.equal(hasLabPrismPreview(gate.breakTest),false);
  if(gate.lane==="t2v-adapter"){
   assert.deepEqual(observed.workflow["1022"].inputs.model,["2201",0]);
   assert.deepEqual(observed.workflow["1110"].inputs.model,["2201",0]);
   assert.equal(observed.workflow["2201"].inputs.lora_name,bound.adapter);
   assert.deepEqual(entry(gate.prism).adapterSlots,entry(gate.twin).adapterSlots);
  }
 });
}
