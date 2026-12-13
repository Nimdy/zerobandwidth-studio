import {test} from "node:test";
import assert from "node:assert/strict";
import {getWorkflowCatalog} from "@/lib/comfy/workflow-catalog";
import {workflowPackageRunsOn} from "@/lib/system/hardware/workflow-hosts";
import {componentRuntime,renderedNodes,renderedText} from "./component-runtime.mjs";

const SPARK={profile:"dgx-spark",label:"DGX Spark"};
const RTX5090={profile:"rtx5090",label:"RTX 5090"};

async function catalog(t, effects = false) {
  const snapshot=await getWorkflowCatalog();
  const publications={items:[],byState:Object.fromEntries(["exact","missing","drifted","unsafe-target","source-invalid","library-unavailable"].map(key=>[key,0]))};
  const requests=[];
  if(effects){
    const previous=globalThis.window;globalThis.window={matchMedia:()=>({matches:false})};t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;});
    t.mock.method(globalThis,"fetch",async(url,init={})=>{requests.push({url,method:init.method??"GET"});const id=decodeURIComponent(url.split("/").at(-1));const artifact=snapshot.artifacts.find(a=>a.id===id);assert.ok(artifact,id);return Response.json({artifact,issues:[],sourceAvailable:false,graph:null,models:[],publication:null});});
  }
  const runtime=await componentRuntime({mountEffects:effects,clientModules:["@/components/workflow-catalog-browser"]});t.after(()=>runtime.dispose());
  const {WorkflowCatalogBrowser}=await runtime.load("@/components/workflow-catalog-browser");
  return {snapshot,runtime,requests,draw:(machine=SPARK)=>runtime.render(WorkflowCatalogBrowser,{initialCatalog:{...snapshot,publications},machine})};
}

const cardsIn=(node)=>renderedNodes(node,n=>n.type==="button"&&typeof n.props["data-template"]==="string");
const section=(tree,label)=>renderedNodes(tree,n=>n.type==="section"&&n.props["aria-label"]===label)[0];

/*
 * THE TEMPLATES PAGE BY WHAT EACH WORKFLOW MAKES (2026-11-17). The catalog used to present one Qwen engine whose exact
 * graphs sat in a closed "Technical graph variants" disclosure. Each graph is now a card in its step of the film, and a
 * graph this machine cannot run folds under a closed disclosure in that step. The property this test held is unchanged:
 * every exact graph keeps a card that opens it, nothing is silently dropped, and the consumer lines and plain status
 * words are the ones the page shows.
 */
test("every exact graph keeps one card, and on the DGX Spark the RTX 5090's Qwen graphs fold in Stills as not on this machine",async t=>{
  const {draw,snapshot}=await catalog(t);const tree=draw(SPARK);
  const cards=cardsIn(tree);
  assert.deepEqual(cards.map(card=>card.props["data-template"]).sort(),snapshot.artifacts.map(a=>a.id).sort(),"one card per catalog artifact, none dropped");
  for(const artifact of snapshot.artifacts)assert.ok(renderedText(cards.find(card=>card.props["data-template"]===artifact.id)).includes(artifact.displayName),artifact.id);
  const stills=section(tree,"Stills");assert.ok(stills);
  const folds=renderedNodes(stills,n=>n.type==="details"&&n.props["data-fold"]==="elsewhere");
  assert.equal(folds.length,1);assert.notEqual(folds[0].props.open,true);
  const folded=cardsIn(folds[0]).map(card=>card.props["data-template"]);
  const qwen=snapshot.artifacts.filter(a=>a.id.startsWith("qwen-image-edit"));
  for(const artifact of qwen)assert.ok(folded.includes(artifact.id),`${artifact.id} folds as not on this machine`);
  for(const id of folded)assert.equal(workflowPackageRunsOn(id,"dgx-spark"),false,`${id} is folded only because workflow-hosts.json keeps it off the Spark`);
  const text=renderedText(folds[0]);
  assert.match(text,/Current: character look changes/);
  assert.match(text,/Historical managed views/);
  assert.match(text,/Verified package/);
  assert.match(text,/Not on this machine/);
  assert.doesNotMatch(renderedText(tree),/Sovereign baseline|Workflow sovereignty is active/);
});

test("the host scope is read, not assumed: on the RTX 5090 the Qwen graphs are ready in Stills and the klein graphs fold",async t=>{
  const {draw,snapshot}=await catalog(t);const tree=draw(RTX5090);
  const stills=section(tree,"Stills");
  const open=cardsIn(stills).filter(card=>!renderedNodes(stills,n=>n.type==="details").some(fold=>cardsIn(fold).includes(card)));
  const [fold]=renderedNodes(stills,n=>n.type==="details"&&n.props["data-fold"]==="elsewhere");
  const ready=snapshot.artifacts.filter(a=>a.id.startsWith("qwen-image-edit-2511")&&a.operationalStatus==="sovereign");
  assert.ok(ready.length>0);
  for(const artifact of ready){
    const card=open.find(candidate=>candidate.props["data-template"]===artifact.id);
    assert.ok(card,`${artifact.id} is an open card on the RTX 5090`);
    assert.match(renderedText(card),/Ready/);
  }
  const klein=snapshot.artifacts.filter(a=>a.id.startsWith("flux2-klein"));
  assert.ok(klein.length>0);
  for(const artifact of klein)assert.ok(cardsIn(fold).some(card=>card.props["data-template"]===artifact.id),`${artifact.id} folds on the RTX 5090`);
});

test("technical variant selection reads the exact graph and engine search preserves the artifact inspection route",async t=>{
  const {draw,runtime,requests,snapshot}=await catalog(t,true);draw();await runtime.flushEffects();
  const [search]=renderedNodes(draw(),n=>n.props["aria-label"]==="Search workflows");search.props.onChange({target:{value:"qwen"}});
  draw();await runtime.flushEffects();
  assert.equal(section(draw(),"Motion"),undefined,"a Qwen search leaves no motion step");
  const stills=section(draw(),"Stills");
  const target=snapshot.artifacts.find(a=>a.id==="qwen-image-edit-2511-official-full-two-reference");
  const button=cardsIn(stills).find(n=>renderedText(n).includes(target.displayName));assert.ok(button);button.props.onClick();
  draw();await runtime.flushEffects();
  assert.equal(requests.at(-1).url,`/api/workflows/${target.id}`);
  assert.ok(renderedNodes(draw(),n=>n.type==="h1"||n.type==="h2").some(n=>renderedText(n).includes(target.displayName)));
  assert.ok(requests.every(r=>r.method==="GET"),"catalog browsing must not publish or submit work");
});

test("the step, engine and ready-here filters narrow the cards and the open template follows them",async t=>{
  const {draw,runtime,requests,snapshot}=await catalog(t,true);draw();await runtime.flushEffects();
  /* Two commits: the filter moves the selection, and the moved selection reads its graph. */
  const press=async(predicate)=>{const [button]=renderedNodes(draw(),n=>n.type==="button"&&predicate(n));assert.ok(button);button.props.onClick();for(let pass=0;pass<2;pass+=1){draw();await runtime.flushEffects();}};
  await press(n=>n.props["data-step-filter"]==="motion");
  const tree=draw();
  assert.deepEqual(renderedNodes(tree,n=>n.type==="section"&&n.props["data-step"]).map(n=>n.props["aria-label"]),["Motion"]);
  const motion=cardsIn(tree).map(card=>card.props["data-template"]);
  assert.ok(motion.length>0);
  for(const id of motion){const artifact=snapshot.artifacts.find(a=>a.id===id);assert.ok(artifact.declaredArtifacts.some(d=>d.direction==="output"&&d.mediaKind==="video")&&!id.startsWith("ltx25-lab-"),id);}
  assert.ok(motion.includes(decodeURIComponent(requests.at(-1).url.split("/").at(-1))),"the open template moved to a visible motion card");
  await press(n=>n.props["data-engine-filter"]==="Qwen Image Edit");
  assert.equal(cardsIn(draw()).length,0);
  assert.match(renderedText(draw()),/No workflow matches this filter/);
  await press(n=>renderedText(n).trim()==="Show every template");
  assert.equal(cardsIn(draw()).length,snapshot.artifacts.length,"clearing brings every card back");
  await press(n=>n.props["data-ready-filter"]===true);
  const ready=cardsIn(draw()).map(card=>card.props["data-template"]);
  assert.ok(ready.length>0);
  for(const id of ready){const artifact=snapshot.artifacts.find(a=>a.id===id);assert.equal(artifact.operationalStatus,"sovereign",id);assert.ok(workflowPackageRunsOn(id,"dgx-spark"),id);}
  assert.ok(!ready.some(id=>id.startsWith("qwen-image-edit")),"nothing the Spark cannot run stays under ready here");
  assert.ok(requests.every(r=>r.method==="GET"),"filtering must not publish or submit work");
});

/*
 * "PINNED" ONLY WHEN A REVISION WAS RECORDED (2026-11-23). The provenance panel offered every upstream link as "Inspect
 * pinned upstream source", including a model card or an upstream file named on its default branch. z-image-turbo and
 * ltx25-i2v now name the upstream workflows they were taken from, whose revisions were never recorded, so the link
 * must not claim a pin; z-image-base's recorded revision keeps it.
 */
test("the provenance panel calls an upstream source pinned only when its revision was recorded",async t=>{
  const {draw,runtime,requests,snapshot}=await catalog(t,true);draw();await runtime.flushEffects();
  for(const id of ["z-image-turbo","ltx25-i2v","z-image-base"]){
    const artifact=snapshot.artifacts.find(a=>a.id===id);assert.ok(artifact?.sourceProvenance.upstreamUrl,id);
    const card=cardsIn(draw()).find(n=>n.props["data-template"]===id);assert.ok(card,id);card.props.onClick();
    for(let pass=0;pass<2;pass+=1){draw();await runtime.flushEffects();}
    assert.equal(requests.at(-1).url,`/api/workflows/${id}`);
    const links=renderedNodes(draw(),n=>n.type==="a"&&n.props.href===artifact.sourceProvenance.upstreamUrl);
    assert.ok(links.length>0,`${id} links its upstream`);
    for(const link of links){
      if(artifact.sourceProvenance.upstreamRevision)assert.match(renderedText(link),/^Inspect pinned upstream source/,id);
      else assert.match(renderedText(link),/^Inspect upstream source/,`${id} has no recorded revision, so its link claims no pin`);
    }
  }
  assert.ok(requests.every(r=>r.method==="GET"));
});
