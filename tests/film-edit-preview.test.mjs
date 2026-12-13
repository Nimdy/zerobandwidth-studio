import test,{after} from 'node:test';import assert from 'node:assert/strict';
import {componentRuntime,renderedText,renderedNodes,renderedButton,clickRendered} from './component-runtime.mjs';
import {fixture,store,artifacts} from './film-projection-writer-fixture.mjs';
const routes=await import('@/lib/projects/planning/planning-route-server'),route=await import('@/app/api/projects/[projectId]/planning/[stage]/route');
const {registerFilmPlanStages}=await import('@/lib/projects/planning/stages/film-plan');const off=registerFilmPlanStages();after(off);
const flat=t=>renderedText(t).replace(/\s+/g,' ').trim();
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));
async function waitFor(fn){for(let n=0;n<150;n++){if(fn())return;await tick();}assert.ok(fn(),'bounded UI update settled');}

test('Film edited instructions cannot be accepted until their exact recomposed preview is supplied; preview writes nothing',async()=>{
 const f=await fixture(),base=f.shots[0],key=base.key,content=structuredClone(base.content);content.plan.shots[0].visual.words='  The man opens the steel door.  ';
 const before=(await store.getProject(f.project.id)).storyboardBoard,count=artifacts.listPlanningArtifactVersions(f.project.id,'film.shots',key).length;
 const malformed=await route.PUT(new Request('http://film.test/api',{method:'PUT',body:JSON.stringify({key,baseArtifactId:base.id,content:base.content,previewOnly:'true'})}),{params:Promise.resolve({projectId:f.project.id,stage:'film-shots'})});assert.equal(malformed.status,400);
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-shots',{key,baseArtifactId:base.id,content}),e=>e.status===422&&/Preview the edit/.test(e.message));
 const response=await route.PUT(new Request('http://film.test/api',{method:'PUT',body:JSON.stringify({key,baseArtifactId:base.id,content,previewOnly:true})}),{params:Promise.resolve({projectId:f.project.id,stage:'film-shots'})});assert.equal(response.status,200);const preview=await response.json();
 assert.equal(preview.baseArtifactId,base.id);assert.notEqual(preview.content.preview.shots[0].stillInstruction,base.content.preview.shots[0].stillInstruction);
 assert.equal(artifacts.listPlanningArtifactVersions(f.project.id,'film.shots',key).length,count);assert.deepEqual((await store.getProject(f.project.id)).storyboardBoard,before);
 const forged=structuredClone(preview.content);forged.preview.shots[0].stillInstruction+=' Hidden addition.';
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-shots',{key,baseArtifactId:base.id,content:forged}),e=>e.status===422);
 const accepted=await routes.savePlanningArtistEdit(f.project.id,'film-shots',{key,baseArtifactId:base.id,content:preview.content});assert.deepEqual(accepted.body.artifact.content,preview.content);
 assert.equal(accepted.body.projection.status,'done',JSON.stringify(accepted));
 await store.updateProject(f.project.id,{brief:'Changed after the preview.'});
 await assert.rejects(routes.savePlanningArtistEdit(f.project.id,'film-shots',{key,baseArtifactId:accepted.body.artifact.id,content:preview.content}),e=>e.status===422);
});

test('Film editor requires a read-only preview, shows its exact instructions, then saves the same bytes through the actual PUT owner',async t=>{
 const f=await fixture(),base=f.shots[0],stage='film-shots',table=await routes.readPlanningStageTable(f.project.id),row=table.body.stages.find(row=>row.stage===stage);
 const r=await componentRuntime({mountEffects:true,clientModules:['@/components/director/planning-card','@/components/director/film-planning-views']});t.after(()=>r.dispose());
 const {PlanningStage}=await r.load('@/components/director/planning-card');const props={project:f.project,row:{...row,keys:row.keys.filter(row=>row.key===base.key)},characters:[f.character],onChanged:async()=>{},onProjectChanged:async()=>{}};
 let readsCompleted=0;
 const seen=[],prior=globalThis.fetch;globalThis.fetch=async(url,init={})=>{const u=new URL(String(url),'http://film.test');assert.equal(u.pathname,`/api/projects/${f.project.id}/planning/${stage}`);
  const context={params:Promise.resolve({projectId:f.project.id,stage})};if(init.method==='PUT'){seen.push(JSON.parse(init.body));return route.PUT(new Request(u,{method:'PUT',body:init.body}),context);}
  const response=await route.GET(new Request(u),context);readsCompleted++;return response;};t.after(()=>{globalThis.fetch=prior;});
 const draw=()=>r.render(PlanningStage,props);draw();await r.flushEffects();await waitFor(()=>flat(draw()).includes('Edit'));
 await clickRendered(renderedButton(draw(),'Edit'));assert.equal(renderedButton(draw(),'Save my version').props.disabled,true);
 const content=structuredClone(base.content);content.plan.shots[0].visual.words='  The man watches the steel door.  ';
 renderedNodes(draw(),row=>row.type==='textarea')[0].props.onChange({target:{value:JSON.stringify(content)}});
 await clickRendered(renderedButton(draw(),'Preview my edit'));await waitFor(()=>!renderedButton(draw(),'Save my version').props.disabled);await waitFor(()=>readsCompleted===2);
 const previewTree=renderedNodes(draw(),row=>row.props['aria-label']==='Edited Film instruction preview')[0];assert.ok(previewTree);assert.match(flat(previewTree),/man watches the steel door/);
 const edited=JSON.parse(renderedNodes(draw(),row=>row.type==='textarea')[0].props.value);
 assert.ok(renderedNodes(previewTree,row=>row.type==='dd').some(row=>row.props.children===edited.preview.shots[0].stillInstruction));
 assert.equal(artifacts.listPlanningArtifactVersions(f.project.id,'film.shots',base.key).length,1);
 await clickRendered(renderedButton(draw(),'Save my version'));await waitFor(()=>artifacts.listPlanningArtifactVersions(f.project.id,'film.shots',base.key).length===2);
 assert.equal(seen[0].previewOnly,true);assert.equal(seen[0].baseArtifactId,base.id);assert.equal(seen[1].baseArtifactId,base.id);assert.deepEqual(seen[1].content,edited);
 const saved=artifacts.currentAcceptedPlanningArtifact(f.project.id,'film.shots',base.key);assert.deepEqual(saved.content,edited);
 // The artifact is inserted before projection completes; the action then performs a final GET.
 // Await the actual store-backed read before fixture teardown, not just its earlier UI milestone.
 await waitFor(()=>readsCompleted===3);
});
test('a late Film edit preview cannot overwrite newer typed words or enable Save for the older text',async t=>{
 const f=await fixture(),base=f.shots[0],stage='film-shots',table=await routes.readPlanningStageTable(f.project.id),row=table.body.stages.find(row=>row.stage===stage);
 const r=await componentRuntime({mountEffects:true,clientModules:['@/components/director/planning-card','@/components/director/film-planning-views']});t.after(()=>r.dispose());
 const {PlanningStage}=await r.load('@/components/director/planning-card');const props={project:f.project,row:{...row,keys:row.keys.filter(row=>row.key===base.key)},characters:[f.character],onChanged:async()=>{},onProjectChanged:async()=>{}};
 let readsCompleted=0;
 let release,requested=false;const deferred=new Promise(resolve=>{release=resolve;}),prior=globalThis.fetch;
 globalThis.fetch=async(url,init={})=>{const u=new URL(String(url),'http://film.test'),context={params:Promise.resolve({projectId:f.project.id,stage})};
  if(init.method==='PUT'){const body=JSON.parse(init.body);assert.equal(body.previewOnly,true);const response=await route.PUT(new Request(u,{method:'PUT',body:init.body}),context);requested=true;await deferred;return response;}
  const response=await route.GET(new Request(u),context);readsCompleted++;return response;};t.after(()=>{release();globalThis.fetch=prior;});
 const draw=()=>r.render(PlanningStage,props),textarea=()=>renderedNodes(draw(),row=>row.type==='textarea')[0];draw();await r.flushEffects();await waitFor(()=>flat(draw()).includes('Edit'));
 await clickRendered(renderedButton(draw(),'Edit'));
 const a=structuredClone(base.content);a.plan.shots[0].visual.words=' The man opens the steel door. ';
 textarea().props.onChange({target:{value:JSON.stringify(a)}});
 await clickRendered(renderedButton(draw(),'Preview my edit'));await waitFor(()=>requested);
 const b=structuredClone(a);b.plan.shots[0].visual.words='  The man closes the steel door.  ';const rawB=JSON.stringify(b,null,3)+'\n';
 textarea().props.onChange({target:{value:rawB}});assert.equal(textarea().props.value,rawB);
 release();await waitFor(()=>!renderedButton(draw(),'Preview my edit').props.disabled);
 assert.equal(textarea().props.value,rawB,'the late A response must not replace the artist\'s newer B bytes');
 assert.equal(renderedButton(draw(),'Save my version').props.disabled,true);
 assert.equal(renderedNodes(draw(),row=>row.props['aria-label']==='Edited Film instruction preview').length,0);
 assert.equal(artifacts.listPlanningArtifactVersions(f.project.id,'film.shots',base.key).length,1);
 // busy clears before act() starts its final read. Own that request through completion.
 await waitFor(()=>readsCompleted===2);
});
