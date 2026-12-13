import {test} from 'node:test';import assert from 'node:assert/strict';
import {readLtxShotWorkflowPackages} from '@/lib/projects/ltx-shot-package-server';
import {componentRuntime,clickRendered,renderedButton,renderedNodes,renderedText} from './component-runtime.mjs';import {mkProject,mkShot,ref} from './helpers.mjs';
const packages=await readLtxShotWorkflowPackages();
async function panel(t,{packageId='ltx25-i2v-two-stage',budget=null,respond,motionCapabilities}={}){
 const shot={...mkShot({keyframe:ref('opening.png'),width:1920,height:1088}),castMemberIds:['second','first'],motionPrompt:'Two ribbons drift.',ltxPackageId:packageId,ltxRenderBudgetId:budget};
 const project=mkProject([shot],{castPolicy:'ensemble',castDescriptors:Object.fromEntries(['first','second'].map((id,i)=>[id,{name:id,image:ref('wrong.png'),sourceArtifact:{ref:ref(id+'.png','cast'),sha256:String(i+1).repeat(64),byteLength:20}}]))});
 const calls=[];t.mock.method(globalThis,'fetch',async(url,init={})=>{calls.push({url,method:init.method,body:init.body?JSON.parse(init.body):null});return respond ? respond(calls.at(-1)) : Response.json({shot:{...shot,...calls.at(-1).body},project});});
 const runtime=await componentRuntime({clientModules:['@/components/ltx-motion-capabilities']});t.after(()=>runtime.dispose());
 const {ShotCard}=await runtime.load('@/components/shot-card');const props={project,shot,artistMotionOnly:true,ltxWorkflowPackages:packages,...(motionCapabilities?{ltxMotionCapabilities:motionCapabilities}:{}),onUpdated(){},onProjectUpdated(){},onDeleted(){}};const draw=()=>runtime.render(ShotCard,props);
 await clickRendered(renderedButton(draw(),'▶ Animate'));return{draw,calls,project,shot};
}
function control(tree,label){const nodes=renderedNodes(tree,n=>n.props['aria-label']===label);assert.equal(nodes.length,1,label);return nodes[0];}
test('artist Motion chooses one capability and independent size while preserving both MSR inputs on Save',async t=>{
 const {draw,calls}=await panel(t);let tree=draw();
 assert.equal(renderedNodes(tree,n=>n.props['aria-label']==='LTX workflow package').length,0);
 const methods=control(tree,'Motion method');assert.deepEqual(renderedNodes(methods,n=>n.type==='option').map(n=>n.props.value),['animate','multi-subject','reference-sheet']);
 methods.props.onChange({target:{value:'multi-subject'}});tree=draw();
 assert.match(renderedText(tree),/output:cast\/second.png/);assert.match(renderedText(tree),/output:cast\/first.png/);
 control(tree,'Motion output size').props.onChange({target:{value:'native'}});tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'multi-subject');assert.equal(control(tree,'Motion output size').props.value,'native');
 assert.equal(control(tree,'Temporal 2×').props.disabled,true);await clickRendered(renderedButton(tree,'Save changes'));
 assert.deepEqual(calls[0].body,{ltxPackageId:'ltx25-msr-i2v',ltxRenderBudgetId:'native'});
 assert.equal(calls.some(c=>c.url.includes('/render')),false);
});

test('temporal smoothing is separate and unsupported MSR combinations cannot silently change methods',async t=>{
 const {draw,calls}=await panel(t);let tree=draw();
 control(tree,'Temporal 2×').props.onChange({target:{checked:true}});tree=draw();
 assert.equal(control(tree,'Temporal 2×').props.checked,true);assert.match(renderedText(tree),/ltx25-i2v-two-stage-temporal/);assert.match(renderedText(tree).replace(/\s+/g,' '),/at 48\s*fps/);
 const msr=renderedNodes(control(tree,'Motion method'),n=>n.type==='option'&&n.props.value==='multi-subject')[0];assert.equal(msr.props.disabled,true);
 control(tree,'Motion method').props.onChange({target:{value:'multi-subject'}});tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'animate');assert.equal(control(tree,'Temporal 2×').props.checked,true);
 assert.match(renderedText(tree),/Current settings are unchanged/);
 await clickRendered(renderedButton(tree,'Save changes'));assert.deepEqual(calls[0].body,{ltxPackageId:'ltx25-i2v-two-stage-temporal',ltxRenderBudgetId:'upscaled-2x'});
});

test('project motion defaults clear both explicit overrides without adding a package choice',async t=>{
 const {draw,calls}=await panel(t,{packageId:'ltx25-msr-i2v',budget:'native'});
 await clickRendered(renderedButton(draw(),'Use project motion defaults'));
 assert.equal(control(draw(),'Motion method').props.value,'animate');assert.equal(control(draw(),'Motion output size').props.value,'upscaled');
 await clickRendered(renderedButton(draw(),'Save changes'));assert.deepEqual(calls[0].body,{ltxPackageId:null,ltxRenderBudgetId:null});
});

test('an existing reference-sheet pin stays editable and refuses an unsupported upscale without changing its family',async t=>{
 const {draw,calls}=await panel(t,{packageId:'ltx25-ingredients',budget:'native'});let tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'reference-sheet');assert.equal(control(tree,'Motion output size').props.value,'native');
 const upscale=renderedNodes(control(tree,'Motion output size'),n=>n.type==='option'&&n.props.value==='upscaled')[0];assert.equal(upscale.props.disabled,true);
 control(tree,'Motion output size').props.onChange({target:{value:'upscaled'}});tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'reference-sheet');assert.equal(control(tree,'Motion output size').props.value,'native');assert.match(renderedText(tree),/Current settings are unchanged/);
 assert.equal(calls.length,0);assert.match(renderedText(tree),/ltx25-ingredients/);
});

test('an unknown saved pin needs an explicit method choice before size or temporal controls can replace it',async t=>{
 const {draw,calls}=await panel(t,{packageId:'historical-unknown-graph',budget:'native'});let tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'');assert.equal(control(tree,'Motion output size').props.disabled,true);assert.equal(control(tree,'Temporal 2×').props.disabled,true);
 control(tree,'Motion output size').props.onChange({target:{value:'upscaled'}});tree=draw();
 assert.match(renderedText(tree),/historical-unknown-graph/);assert.equal(control(tree,'Motion method').props.value,'');assert.equal(calls.length,0);
 control(tree,'Motion method').props.onChange({target:{value:'animate'}});tree=draw();assert.equal(control(tree,'Motion method').props.value,'animate');
 await clickRendered(renderedButton(tree,'Save changes'));assert.deepEqual(calls[0].body,{ltxPackageId:'ltx25-i2v',ltxRenderBudgetId:'native'});
});

test('an unknown pin at a valid upscale size cannot render until the artist explicitly chooses a method',async t=>{
 const {draw,calls}=await panel(t,{packageId:'historical-unknown-graph',budget:'upscaled-2x'});
 const start=renderedButton(draw(),'▶ Start render');
 assert.equal(start.props.disabled,true,'valid default geometry must not bypass the unrecognized displayed method');
 await start.props.onClick();
 assert.equal(calls.length,0,'the queue fence also protects the actual callback');
 assert.match(renderedText(draw()),/Choose a supported motion method/);
 control(draw(),'Motion method').props.onChange({target:{value:'animate'}});
 assert.equal(renderedButton(draw(),'▶ Start render').props.disabled,false);
 await clickRendered(renderedButton(draw(),'▶ Start render'));
 assert.deepEqual(calls.map(c=>c.method),['PATCH','POST']);
 assert.equal(calls[0].body.ltxPackageId,'ltx25-i2v-two-stage');
 assert.equal(calls[0].body.ltxRenderBudgetId,'upscaled-2x');
});

 test('Start render saves the capability and size before submitting through the existing clip route',async t=>{
  const {draw,calls,shot}=await panel(t);
  control(draw(),'Motion method').props.onChange({target:{value:'multi-subject'}});
  control(draw(),'Motion output size').props.onChange({target:{value:'native'}});
  await clickRendered(renderedButton(draw(),'▶ Start render'));
  assert.deepEqual(calls.map(c=>c.method),['PATCH','POST']);
  assert.equal(calls[0].body.ltxPackageId,'ltx25-msr-i2v');assert.equal(calls[0].body.ltxRenderBudgetId,'native');assert.equal(calls[0].body.motionSeed,shot.seed,'the clip seed (2026-12-01; a Shot recorded before has its seed)');assert.equal(calls[0].body.seed,undefined,'a clip render never writes the still seed');
  assert.ok(calls[1].url.endsWith('/render'));assert.equal(calls[1].body.stage,'clip');
 });
 test('a refused save cannot render a capability the server did not persist',async t=>{
  const {draw,calls}=await panel(t,{respond:()=>Response.json({error:'Shot is owned by another Run.'},{status:409})});
  control(draw(),'Motion method').props.onChange({target:{value:'multi-subject'}});
  await clickRendered(renderedButton(draw(),'▶ Start render'));
  assert.deepEqual(calls.map(c=>c.method),['PATCH']);assert.match(renderedText(draw()),/Shot is owned by another Run/);
 });

test('project size refuses an unsupported reference-sheet combination before persisting either field',async t=>{
 const project={...mkProject([]),ltxPackageId:'ltx25-ingredients',ltxRenderBudgetId:'native'};const calls=[];
 t.mock.method(globalThis,'fetch',async(...args)=>{calls.push(args);assert.fail('unsupported defaults must not be written');});
 const runtime=await componentRuntime();t.after(()=>runtime.dispose());const {ProjectWorkspace}=await runtime.load('@/components/project-workspace');const draw=()=>runtime.render(ProjectWorkspace,{initialProject:project,ltxWorkflowPackages:packages});
 await clickRendered(renderedButton(draw(),'Project settings'));const select=renderedNodes(draw(),n=>n.type==='select'&&n.props.id==='project-render-budget')[0];
 select.props.onChange({target:{value:'upscaled-2x'}});
 assert.equal(renderedNodes(draw(),n=>n.type==='select'&&n.props.id==='project-render-budget')[0].props.value,'native');assert.match(renderedText(draw()),/Reference sheet supports Native/);assert.equal(calls.length,0);
});

test('project size does not replace an unknown saved motion package with the default family',async t=>{
 const project={...mkProject([]),ltxPackageId:'historical-unknown-graph',ltxRenderBudgetId:'upscaled-2x'};const calls=[];
 t.mock.method(globalThis,'fetch',async(url,init={})=>{calls.push({url,body:JSON.parse(init.body)});return Response.json({...project,...calls.at(-1).body});});
 const runtime=await componentRuntime();t.after(()=>runtime.dispose());const {ProjectWorkspace}=await runtime.load('@/components/project-workspace');const draw=()=>runtime.render(ProjectWorkspace,{initialProject:project,ltxWorkflowPackages:packages});
 await clickRendered(renderedButton(draw(),'Project settings'));
 const select=renderedNodes(draw(),n=>n.type==='select'&&n.props.id==='project-render-budget')[0];
 await select.props.onChange({target:{value:'native'}});
 assert.equal(calls.length,0,'changing size cannot choose an unseen substitute for an unknown project method');
 assert.equal(renderedNodes(draw(),n=>n.type==='select'&&n.props.id==='project-render-budget')[0].props.value,'upscaled-2x');
 assert.match(renderedText(draw()),/project motion package is not recognized/);
 assert.match(renderedText(draw()),/for the shot in Motion/);
});

test('a saved retired method is explicit, immutable through size controls, and replaceable only by a deliberate choice',async t=>{
 const changes=[];const runtime=await componentRuntime({clientModules:['@/components/ltx-motion-capabilities']});t.after(()=>runtime.dispose());
 const {LtxMotionCapabilities}=await runtime.load('@/components/ltx-motion-capabilities');
 const props={packageId:'ltx25-ingredients-reference-only',budgetId:'native',disabled:false,onChange(change){changes.push(change);props.packageId=change.ltxPackageId;props.budgetId=change.ltxRenderBudgetId;}};
 const draw=()=>runtime.render(LtxMotionCapabilities,props);let tree=draw();
 const method=control(tree,'Motion method');assert.equal(method.props.value,'');
 const saved=renderedNodes(method,n=>n.type==='option'&&n.props.value==='')[0];assert.equal(saved.props.disabled,true);assert.match(renderedText(saved),/retired experiment/i);
 assert.equal(renderedNodes(method,n=>n.type==='option'&&n.props.value==='reference-only').length,0);
 assert.equal(control(tree,'Motion output size').props.disabled,true);assert.equal(control(tree,'Temporal 2×').props.disabled,true);
 control(tree,'Motion output size').props.onChange({target:{value:'upscaled'}});
 control(draw(),'Temporal 2×').props.onChange({target:{checked:true}});
 assert.equal(changes.length,0);assert.match(renderedText(draw()),/ltx25-ingredients-reference-only/);
 control(draw(),'Motion method').props.onChange({target:{value:'animate'}});
 assert.deepEqual(changes,[{ltxPackageId:'ltx25-i2v',ltxRenderBudgetId:'native'}]);assert.equal(control(draw(),'Motion method').props.value,'animate');
});

test('a retired inherited project method cannot be silently replaced by a size change',async t=>{
 const project={...mkProject([]),ltxPackageId:'ltx25-ingredients-reference-only',ltxRenderBudgetId:'native'};const calls=[];
 t.mock.method(globalThis,'fetch',async(...args)=>{calls.push(args);assert.fail('retired defaults must not be replaced by output size');});
 const runtime=await componentRuntime();t.after(()=>runtime.dispose());const {ProjectWorkspace}=await runtime.load('@/components/project-workspace');const draw=()=>runtime.render(ProjectWorkspace,{initialProject:project,ltxWorkflowPackages:packages});
 await clickRendered(renderedButton(draw(),'Project settings'));const select=renderedNodes(draw(),n=>n.type==='select'&&n.props.id==='project-render-budget')[0];
 await select.props.onChange({target:{value:'upscaled-2x'}});
 assert.equal(calls.length,0);assert.equal(renderedNodes(draw(),n=>n.type==='select'&&n.props.id==='project-render-budget')[0].props.value,'native');assert.match(renderedText(draw()),/retired experiment/);
});

test('Cinemagraph is offered only when the page says this machine renders it, needs Native size, and saves its own package',async t=>{
 const {draw,calls}=await panel(t,{motionCapabilities:['animate','multi-subject','reference-sheet','cinemagraph']});let tree=draw();
 assert.deepEqual(renderedNodes(control(tree,'Motion method'),n=>n.type==='option').map(n=>n.props.value),['animate','multi-subject','reference-sheet','cinemagraph']);
 control(tree,'Motion method').props.onChange({target:{value:'cinemagraph'}});tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'animate','an upscaled shot cannot silently become a Cinemagraph');
 assert.match(renderedText(tree),/Cinemagraph renders at Native size without temporal 2x/);
 control(tree,'Motion output size').props.onChange({target:{value:'native'}});tree=draw();
 control(tree,'Motion method').props.onChange({target:{value:'cinemagraph'}});tree=draw();
 assert.equal(control(tree,'Motion method').props.value,'cinemagraph');
 assert.match(renderedText(tree),/CINEMAGRAPH_MOTION/,'the trigger requirement is written out');
 await clickRendered(renderedButton(tree,'Save changes'));
 assert.deepEqual(calls[0].body,{ltxPackageId:'ltx25-i2v-cinemagraph',ltxRenderBudgetId:'native'});
 const {draw:saved}=await panel(t,{packageId:'ltx25-i2v-cinemagraph',budget:'native'});
 assert.deepEqual(renderedNodes(control(saved(),'Motion method'),n=>n.type==='option').map(n=>n.props.value),['animate','multi-subject','reference-sheet','cinemagraph'],'a saved Cinemagraph pin stays visible where it is not offered');
});
