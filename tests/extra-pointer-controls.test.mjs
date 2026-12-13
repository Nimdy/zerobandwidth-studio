import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedNodes, renderedText, clickRendered } from './component-runtime.mjs';
import { mkProject, mkShot } from './helpers.mjs';

test('graph pointer pan stops on release or leave and keyboard selection remains independent',async t=>{
 const h=await componentRuntime({clientModules:['@/components/flow-view']});t.after(()=>h.dispose());
 const {FlowView}=await h.load('@/components/flow-view');
 const graph={layerCount:1,edges:[],nodes:[{id:'1',title:'Input',classType:'Loader',category:'load',layer:0,row:0,literals:[]}]};
 const render=()=>h.render(FlowView,{graph});
 const scroller=()=>renderedNodes(render(),n=>n.props.onPointerLeave)[0];
 const el={scrollLeft:100,scrollTop:50,style:{}};scroller().props.ref.current=el;
 for(const ending of ['onPointerUp','onPointerLeave']){
  const s=scroller();s.props.onPointerDown({button:0,clientX:20,clientY:10});s.props.onPointerMove({clientX:30,clientY:30});
  assert.equal(el.scrollLeft,90);assert.equal(el.scrollTop,30);assert.equal(el.style.cursor,'grabbing');
  s.props[ending]();s.props.onPointerMove({clientX:70,clientY:90});assert.equal(el.scrollLeft,90);assert.equal(el.style.cursor,'');
  el.scrollLeft=100;el.scrollTop=50;
 }
 let node=renderedNodes(render(),n=>n.props.role==='button')[0];
 node.props.onClick({stopPropagation(){}});assert.equal(renderedNodes(render(),n=>n.props.role==='button')[0].props.style.zIndex,1,'a pan is not selection');
 node.props.onKeyDown({key:'Enter',preventDefault(){}});node=renderedNodes(render(),n=>n.props.role==='button')[0];assert.equal(node.props.style.zIndex,2);
 node.props.onKeyDown({key:' ',preventDefault(){}});assert.equal(renderedNodes(render(),n=>n.props.role==='button')[0].props.style.zIndex,1);
});

test('timeline drag drop proposes the intended shot order, writes nothing, and only Accept applies it',async t=>{
 const h=await componentRuntime();t.after(()=>h.dispose());const {TimelineView}=await h.load('@/components/timeline-view');
 const {createShotOrderProposal}=await import('@/lib/director/reorder-proposal');
 const p=mkProject([mkShot({id:'one',index:1,durationSeconds:2}),mkShot({id:'two',index:2,durationSeconds:2})]);p.updatedAt='2026-11-18T10:00:00.000Z';
 const proposal=createShotOrderProposal(p,[{op:'move',shot:'one',index:1}],'artist','proposal-1','2026-11-18T10:01:00.000Z');
 const applied={...p,shots:[{...p.shots[1],index:0},{...p.shots[0],index:1}]};
 const requests=[];const updated=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{requests.push({url,...options});
  if(url==='/api/director/execute')return Response.json({proposal:{...proposal,decision:{kind:'accepted',actor:'producer',at:'2026-11-18T10:02:00.000Z'}},historySyncPending:false,project:applied});
  return Response.json({proposal,historySyncPending:false},{status:201});});
 const render=()=>h.render(TimelineView,{project:p,selectedShotId:null,onSelectShot(){},onProjectUpdated:x=>updated.push(x)});
 const shot=()=>renderedNodes(render(),n=>typeof n.props.onDragStart==='function')[0];
 const drop=()=>renderedNodes(render(),n=>typeof n.props.onDrop==='function')[0];
 const dataTransfer={setData(type,id){assert.equal(type,'text/plain');assert.equal(id,'one');}};
 shot().props.onDragStart({dataTransfer});shot().props.onDragEnd();assert.equal(requests.length,0);
 shot().props.onDragStart({dataTransfer});drop().props.onDragOver({preventDefault(){},dataTransfer,clientX:1000,currentTarget:{getBoundingClientRect:()=>({left:0})}});
 drop().props.onDrop({preventDefault(){}});await h.flushEffects();
 assert.equal(requests.length,1);assert.equal(requests[0].url,`/api/projects/${p.id}/director/proposals`);assert.equal(requests[0].method,'POST');
 assert.deepEqual(JSON.parse(requests[0].body),{ops:[{op:'move',shot:'one',index:1}],origin:'artist'});
 assert.deepEqual(updated,[],'a drag writes nothing: it makes a proposal');
 const accept=()=>renderedNodes(render(),n=>n.type==='button'&&renderedText(n)==='Accept this change')[0];
 assert.ok(accept(),'the proposal waits in its card');assert.match(renderedText(render()),/Review the Shot order change/);
 await clickRendered(accept());
 assert.equal(requests.length,2);assert.equal(requests[1].url,'/api/director/execute');assert.deepEqual(JSON.parse(requests[1].body),{proposalId:'proposal-1',decision:'accept'});
 assert.equal(updated.length,1);assert.equal(updated[0].shots[0].id,'two');
});

test('command palette hover and arrow keys choose the same routed command',async t=>{
 const h=await componentRuntime({clientModules:['@/components/command-palette']});t.after(()=>h.dispose());
 const {CommandPalette}=await h.load('@/components/command-palette');const render=()=>h.render(CommandPalette);
 const input=()=>renderedNodes(render(),n=>n.type==='input')[0];
 input().props.onChange({target:{value:'Canvas'}});
 let rows=renderedNodes(render(),n=>n.type==='button');assert.equal(rows.length,3);
 rows[2].props.onMouseMove();input().props.onKeyDown({key:'ArrowUp',preventDefault(){}});input().props.onKeyDown({key:'Enter',preventDefault(){}});
 assert.deepEqual(h.navigation,[{method:'push',args:['/canvas?tab=characters']}]);
 assert.match(renderedText(render()),/Canvas/);
});

test('timeline reorder and original-order restore proposals show refusal without replacing the cut',async t=>{
 const h=await componentRuntime();t.after(()=>h.dispose());const {TimelineView}=await h.load('@/components/timeline-view');
 const p=mkProject([mkShot({id:'one',index:1,durationSeconds:2}),mkShot({id:'two',index:2,durationSeconds:2})],{originalShotOrder:['two','one']});
 const updates=[];const bodies=[];let calls=0;t.mock.method(globalThis,'fetch',async(url,options)=>{calls++;bodies.push(JSON.parse(options.body));return Response.json({error:`The cut is busy: ${calls}`},{status:409});});
 const render=()=>h.render(TimelineView,{project:p,selectedShotId:null,onSelectShot(){},onProjectUpdated:x=>updates.push(x)});
 const restore=()=>renderedNodes(render(),n=>n.type==='button'&&n.props.title==='Propose the shots back in their pre-drag order')[0];
 await clickRendered(restore());assert.match(renderedText(render()),/The cut is busy: 1/);assert.deepEqual(updates,[]);
 assert.deepEqual(bodies[0],{ops:[{op:'order',order:['two','one']}],origin:'artist'},'restore proposes the saved order');
 await clickRendered(restore());assert.equal(calls,2,'a refused proposal allows deliberate retry');
 const transfer={setData(){}};
 renderedNodes(render(),n=>n.props.onDragStart)[0].props.onDragStart({dataTransfer:transfer});
 renderedNodes(render(),n=>n.props.onDragOver)[0].props.onDragOver({preventDefault(){},dataTransfer:transfer,clientX:1000,currentTarget:{getBoundingClientRect:()=>({left:0})}});
 renderedNodes(render(),n=>n.props.onDrop)[0].props.onDrop({preventDefault(){}});await h.flushEffects();
 assert.equal(calls,3);assert.match(renderedText(render()),/The cut is busy: 3/);assert.deepEqual(updates,[]);
});
