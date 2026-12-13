import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from './component-runtime.mjs';
import { mkProject, mkShot, ref } from './helpers.mjs';
import { changeProjectEditor, currentEditSequence } from '@/lib/projects/edit-sequence-state';
import { applyEditSequenceCommand, planEditSequence } from '@/lib/projects/edit-sequence';

const HASH='a'.repeat(64),ZERO='2026-10-22T22:00:00.000Z';
const source={id:'frozen-import-id',label:'Exact historical take',kind:'video',shotId:'shot-one',hasAudio:true,ref:ref('historical-take.mp4'),clipRunId:'historical-run',sha256:HASH,byteLength:100,frameCount:96,fpsNumerator:24,fpsDenominator:1};
const tracks=[['v1','video','V1 main',0],['v2','video','V2 overlay',1],['a1','audio','A1 ambience',2],['a2','audio','A2 music',3],['a3','audio','A3 narration',4]].map(([id,kind,label,order])=>({id,kind,label,order,muted:false,solo:false,locked:false,gain:1}));
const empty=()=>({version:1,id:'sequence-one',name:'First cut',fps:24,width:1920,height:1080,sources:[],tracks,instances:[]});
const flat=tree=>renderedText(tree).replace(/\s+/g,' ').trim();
async function fixture(context,{initial=false,guided}={}) {
 const project={...mkProject([mkShot({id:'shot-one',clip:ref('current-take.mp4'),clipRunId:'current-run',durationSeconds:5})]),id:'editor-project'};
 const original=structuredClone(project),state={project,editor:undefined,requests:[],sequenceWrites:0,nextId:0,conflict:false,dropAfterCommit:false,replies:new Map()};
 const candidate={key:'origin-digest-not-source-id',label:source.label,kind:'video',shotId:source.shotId,takeRunId:source.clipRunId,ref:source.ref};
 function reading(extra={}) {const sequence=currentEditSequence(state.editor);return {editor:state.editor??null,sequence,plan:sequence?planEditSequence(sequence):null,expected:`revision-${state.editor?.revision??0}`,sources:[candidate],...extra};}
 function change(value,body) {
  state.editor=changeProjectEditor(state.editor,value,{id:`history-${++state.nextId}`,requestId:body.requestId,payloadSha256:HASH,createdAt:ZERO});
  state.project={...state.project,editor:state.editor};state.sequenceWrites++;
 }
 if(initial) {
  change({action:'create',sequence:{...empty(),sources:[source],instances:[{id:'existing',sourceId:source.id,trackId:'v1',startFrame:0,inFrame:0,outFrame:96,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1},...(initial==='two'?[{id:'second',sourceId:source.id,trackId:'v1',startFrame:96,inFrame:0,outFrame:48,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1}]:[])]}},{requestId:'initial'});
  change({action:'commands',commands:[{kind:'rename',name:'Current working cut'}]},{requestId:'initial-edit'});
 }
 state.clientProject=state.project;
 context.mock.method(globalThis,'fetch',async(url,options={})=>{
  const method=options.method??'GET',body=options.body?JSON.parse(options.body):null;
  state.requests.push({url:String(url),method,body});
  if(String(url).startsWith('/api/comfy/view'))return new Response(null,{status:503});
  assert.equal(url,'/api/projects/editor-project/edit-sequence','the editor uses its one canonical sequence route');
  if(method==='GET')return state.holdRead ? new Promise(resolve=>{state.releaseRead=()=>resolve(Response.json(reading()));}) : Response.json(reading());
  if(state.replies.has(body.requestId))return Response.json(state.replies.get(body.requestId));
  if(state.conflict||body.expected!==reading().expected)return Response.json({error:'The sequence changed. Reload its current source.'},{status:409});
  if(body.action==='export')return Response.json({error:'Export is not part of this fixture.'},{status:409});
  if(body.action==='create')change({action:'create',sequence:{...empty(),name:body.name}},body);
  else if(body.action==='import-source') {assert.equal(body.sourceKey,candidate.key);change({action:'import-source',source},body);}
  else change(body,body);
  const result=reading({project:state.project,...(body.action==='import-source'?{importedSourceId:source.id}:{})});
  state.replies.set(body.requestId,result);
  if(state.dropAfterCommit){state.dropAfterCommit=false;throw new TypeError('Connection lost after commit');}
  return Response.json(result);
 });
 const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/editor/edit-sequence-editor','@/components/editor/edit-sequence-inspector','@/components/editor/edit-sequence-timeline']});
 context.after(()=>runtime.dispose());
 const {EditSequenceEditor}=await runtime.load('@/components/editor/edit-sequence-editor');
 const registerContext=reader=>{state.readContext=reader;};
 const registerActions=value=>{state.companionActions=value;};
 const draw=()=>runtime.render(EditSequenceEditor,{project:state.clientProject,onProjectUpdated:value=>{state.clientProject=value;},onContextReader:registerContext,onCompanionActions:registerActions,reviewTarget:state.reviewTarget,...(guided?{guided}:{})});
 async function settle(){let tree;for(let i=0;i<5;i++){tree=draw();await runtime.flushEffects();}return draw();}
 function field(label,value){const node=renderedNodes(draw(),node=>node.props['aria-label']===label)[0];assert.ok(node,label);node.props.onChange({target:{value:String(value),checked:value}});}
 const writes=()=>state.requests.filter(row=>row.method==='POST');
 await settle();return {state,original,runtime,draw,settle,field,writes,reading};
}

test('the actual sequence editor creates only on request and inserts independent exact-source picture and linked sound instances',async context=>{
 const f=await fixture(context);assert.equal(f.writes().length,0,'mount only reads the existing edit authority');
 await clickRendered(renderedButton(f.draw(),'Start empty sequence'));await f.settle();
 assert.equal(f.writes()[0].body.from,'empty');assert.equal(typeof f.writes()[0].body.requestId,'string');
 await clickRendered(renderedButton(f.draw(),source.label));await f.settle();
 await clickRendered(renderedButton(f.draw(),'Import exact source'));await f.settle();
 assert.equal(f.writes()[1].body.sourceKey,'origin-digest-not-source-id');
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Include source audio')[0].props.checked,false);
 await clickRendered(renderedButton(f.draw(),'Insert at playhead'));await f.settle();
 assert.equal(f.writes()[2].body.commands.length,1,'source audio requires its own explicit selection');
 assert.equal(f.writes()[2].body.commands[0].instance.sourceId,source.id,'insertion uses the returned immutable source ID');
 f.field('Insert source on track','v2');f.field('Include source audio',true);await f.settle();
 await clickRendered(renderedButton(f.draw(),'Insert at playhead'));await f.settle();
 const paired=f.writes()[3].body.commands.map(row=>row.instance);
 assert.equal(paired.length,2);assert.notEqual(paired[0].id,paired[1].id);assert.equal(paired[0].linkedId,paired[1].linkedId);
 assert.equal(paired[0].trackId,'v2');assert.equal(paired[1].trackId,'a1');
 const selection=renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on V2 overlay`)[0];
 selection.props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Link picture and sound edits')[0].props.checked,true);
 f.field('Source Out frame',48);await f.settle();
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 const last=f.writes().at(-1).body;
 assert.equal(last.commands.length,2);assert.ok(last.commands.every(row=>row.kind==='update'&&row.patch.outFrame===48));
 const sequence=currentEditSequence(f.state.editor);
 assert.equal(sequence.instances.find(row=>row.trackId==='v1').outFrame,96,'editing one placement preserves the other use of the same source');
 assert.equal(sequence.sources[0].frameCount,96);assert.equal(sequence.sources[0].sha256,HASH);
 f.field('Insert source on track','a2');await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Include source audio').length,0,'sound-only insertion does not offer a duplicate linked sound');
 await clickRendered(renderedButton(f.draw(),'Insert at playhead'));await f.settle();
 const soundOnly=f.writes().at(-1).body.commands;
 assert.equal(soundOnly.length,1);assert.equal(soundOnly[0].instance.trackId,'a2');assert.equal(soundOnly[0].instance.sourceId,source.id);
 assert.equal(soundOnly[0].instance.linkedId,undefined,'independent sound insertion creates no picture or implicit link');
 assert.deepEqual(f.state.project.shots,f.original.shots,'sequence editing does not mutate a Shot, take, prompt or generation duration');
 assert.ok(f.writes().every(row=>row.url.endsWith('/edit-sequence')));
});

test('creative trim and duplicate use the existing exact instance commands and preserve the frozen source',async context=>{
 const f=await fixture(context,{initial:true});
 const clip=()=>renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on V1 main`)[0];
 clip().props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-inspector-kind']==='video').length,1);
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Clip volume').length,0,'picture controls do not imply implicit source audio');
 f.field('Trim end',48);await f.settle();await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.deepEqual(f.writes().at(-1).body.commands,[{kind:'update',instanceId:'existing',patch:{outFrame:48}}]);
 await clickRendered(renderedButton(f.draw(),'Duplicate'));await f.settle();
 const duplicated=f.writes().at(-1).body.commands;
 assert.equal(duplicated.length,1);assert.equal(duplicated[0].kind,'insert');assert.notEqual(duplicated[0].instance.id,'existing');
 assert.equal(duplicated[0].instance.sourceId,source.id);assert.equal(duplicated[0].instance.startFrame,48);assert.equal(duplicated[0].instance.outFrame,48);
 assert.deepEqual(currentEditSequence(f.state.editor).sources,[source]);assert.deepEqual(f.state.project.shots,f.original.shots);
});

for(const [typed,frames,blur] of [['.25',6,false],['1.25',30,true]]) test(`Inspector preserves every decimal keystroke in ${typed} seconds and applies exactly ${frames} dissolve frames${blur?' after blur':''}`,async context=>{
 const f=await fixture(context,{initial:true});
 f.state.editor=changeProjectEditor(f.state.editor,{action:'commands',commands:[
  {kind:'split',instanceId:'existing',atFrame:48,newId:'incoming'},
  {kind:'set-overlap',instanceId:'incoming',frames:1},
 ]},{id:'join-fixture',requestId:'join-fixture',payloadSha256:HASH,createdAt:ZERO});
 f.state.project={...f.state.project,editor:f.state.editor};f.state.clientProject=f.state.project;await f.settle();
 await clickRendered(renderedNodes(f.draw(),node=>node.props['data-editor-transition']==='incoming')[0]);await f.settle();
 const field=()=>renderedNodes(f.draw(),node=>node.props['aria-label']==='Dissolve duration')[0];
 f.field('Dissolve duration','');await f.settle();assert.equal(field().props.value,'');
 let expected='';
 for(const character of typed){
  expected+=character;
  f.field('Dissolve duration',String(field().props.value)+character);await f.settle();
  assert.equal(field().props.value,expected,'a controlled input must preserve the decimal point before the next keystroke');
 }
 assert.equal(f.writes().length,0,'typing never saves an edit');
 if(blur){field().props.onBlur();await f.settle();assert.equal(Number(field().props.value),frames/24);}
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.deepEqual(f.writes().at(-1).body.commands,[{kind:'set-overlap',instanceId:'incoming',frames}]);
 assert.equal(currentEditSequence(f.state.editor).instances.find(row=>row.id==='incoming').overlapFrames,frames);
 assert.deepEqual(currentEditSequence(f.state.editor).sources,[source]);assert.deepEqual(f.state.project.shots,f.original.shots);
});

test('Inspector seconds keep empty drafts invalid and synchronize exact frames after blur or precise edits',async context=>{
 const f=await fixture(context,{initial:true});
 renderedNodes(f.draw(),node=>node.props['data-editor-instance']==='existing')[0].props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 const field=label=>renderedNodes(f.draw(),node=>node.props['aria-label']===label)[0];
 f.field('Start in movie','');await f.settle();
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.equal(f.writes().length,0);assert.match(flat(f.draw()),/Enter a valid/);assert.equal(field('Start in movie').props.value,'');
 f.field('Start in movie','.26');await f.settle();field('Start in movie').props.onBlur();await f.settle();
 assert.equal(field('Start on sequence frame').props.value,'6');assert.equal(Number(field('Start in movie').props.value),.25,'commit rounds once to the nearest output frame');
 f.field('Start on sequence frame',12);await f.settle();assert.equal(Number(field('Start in movie').props.value),.5,'the precise control replaces an earlier seconds draft');
 f.field('Hold last picture','.25');await f.settle();f.field('Hold output frames',3);await f.settle();
 assert.equal(Number(field('Hold last picture').props.value),.125);
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.deepEqual(f.writes().at(-1).body.commands,[{kind:'update',instanceId:'existing',patch:{holdFrames:3}},{kind:'move',instanceId:'existing',startFrame:12,trackId:'v1'}]);
});

test('selecting sound presents volume and persists its exact mix through the existing command owner',async context=>{
 const f=await fixture(context,{initial:true});
 await clickRendered(renderedButton(f.draw(),`▣ ${source.label}`));await f.settle();
 f.field('Insert source on track','a1');await f.settle();await clickRendered(renderedButton(f.draw(),'Insert at playhead'));await f.settle();
 const sound=renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on A1 ambience`)[0];
 sound.props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-inspector-kind']==='audio').length,1);
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Opacity').length,0);
 f.field('Clip volume',0.35);await f.settle();await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 const patch=f.writes().at(-1).body.commands;assert.equal(patch.length,1);assert.equal(patch[0].kind,'update');assert.deepEqual(patch[0].patch,{gain:0.35});
 assert.equal(currentEditSequence(f.state.editor).instances.find(row=>row.trackId==='a1').gain,0.35);
 assert.deepEqual(f.state.project.shots,f.original.shots);
});

test('an acknowledged Inspector track-gain save preserves unsaved clip and seconds drafts without declaring its own edit stale',async context=>{
 const f=await fixture(context,{initial:true});
 await clickRendered(renderedButton(f.draw(),`▣ ${source.label}`));await f.settle();f.field('Insert source on track','a1');await f.settle();
 await clickRendered(renderedButton(f.draw(),'Insert at playhead'));await f.settle();
 renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on A1 ambience`)[0].props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 const id=currentEditSequence(f.state.editor).instances.find(row=>row.trackId==='a1').id,field=label=>renderedNodes(f.draw(),node=>node.props['aria-label']===label)[0];
 f.field('Clip volume',.35);f.field('Start in movie','.25');f.field('Track volume',.5);await f.settle();
 const writes=f.writes().length;await clickRendered(renderedButton(f.draw(),'Apply track gain'));await f.settle();
 assert.equal(f.writes().length,writes+1);assert.deepEqual(f.writes().at(-1).body.commands,[{kind:'track-settings',trackId:'a1',patch:{gain:.5}}]);
 assert.equal(currentEditSequence(f.state.editor).tracks.find(row=>row.id==='a1').gain,.5);
 assert.equal(renderedNodes(f.draw(),node=>node.type==='button'&&flat(node)==='Reload clip settings').length,0,'a successful own track save must advance only its acknowledged draft baseline');
 assert.equal(field('Clip volume').props.value,'0.35');assert.equal(field('Start in movie').props.value,'.25','retain the raw unsaved seconds draft');
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.deepEqual(f.writes().at(-1).body.commands,[{kind:'update',instanceId:id,patch:{gain:.35}},{kind:'move',instanceId:id,startFrame:6,trackId:'a1'}]);
 assert.deepEqual(f.state.project.shots,f.original.shots);
});

test('a refused track-gain save keeps its old baseline and a later external gain still makes the retained draft stale',async context=>{
 const f=await fixture(context,{initial:true});
 await clickRendered(renderedButton(f.draw(),`▣ ${source.label}`));await f.settle();f.field('Insert source on track','a1');await f.settle();
 await clickRendered(renderedButton(f.draw(),'Insert at playhead'));await f.settle();
 renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on A1 ambience`)[0].props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 f.field('Clip volume',.35);f.field('Track volume',.5);await f.settle();f.state.conflict=true;
 const writes=f.writes().length;await clickRendered(renderedButton(f.draw(),'Apply track gain'));await f.settle();
 assert.equal(f.writes().length,writes+1);assert.equal(currentEditSequence(f.state.editor).tracks.find(row=>row.id==='a1').gain,1);
 f.state.conflict=false;f.state.editor=changeProjectEditor(f.state.editor,{action:'commands',commands:[{kind:'track-settings',trackId:'a1',patch:{gain:.5}}]},
  {id:'external-track-gain',requestId:'another-mixer',payloadSha256:HASH,createdAt:ZERO});
 f.state.project={...f.state.project,editor:f.state.editor};f.state.clientProject=f.state.project;await f.settle();
 assert.ok(renderedButton(f.draw(),'Reload clip settings'),'an unacknowledged requested value cannot silently become a trusted external baseline');
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Clip volume')[0].props.value,'0.35');
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();assert.equal(f.writes().length,writes+1);
});

test('an old awaited track-gain acknowledgement cannot rebase a newly selected clip draft',async context=>{
 const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/editor/edit-sequence-inspector']});context.after(()=>runtime.dispose());
 const {EditSequenceInspector}=await runtime.load('@/components/editor/edit-sequence-inspector');
 let sequence={...empty(),sources:[source],instances:['v1','a1'].map(trackId=>({id:trackId+'-clip',sourceId:source.id,trackId,startFrame:0,inFrame:0,outFrame:96,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1}))};
 let selectedId='a1-clip',release;const calls=[];
 const draw=()=>runtime.render(EditSequenceInspector,{sequence,selectedId,frame:0,busy:false,linkedEdits:false,onCommands:commands=>{calls.push(commands);return new Promise(resolve=>{release=resolve;});}});
 const settle=async()=>{for(let i=0;i<4;i++){draw();await runtime.flushEffects();}return draw();};
 const field=(label,value)=>renderedNodes(draw(),node=>node.props['aria-label']===label)[0].props.onChange({target:{value:String(value)}});
 await settle();field('Track volume',.5);await settle();await clickRendered(renderedButton(draw(),'Apply track gain'));
 selectedId='v1-clip';await settle();field('Picture opacity',.6);await settle();
 sequence=calls[0].reduce(applyEditSequenceCommand,sequence);release(true);await settle();
 assert.equal(renderedNodes(draw(),node=>node.props['aria-label']==='Picture opacity')[0].props.value,'0.6');
 assert.equal(renderedNodes(draw(),node=>node.type==='button'&&flat(node)==='Reload clip settings').length,0,'acknowledgement belongs only to the captured original draft identity');
 assert.equal(calls.length,1,'an acknowledgement cannot save the newly selected unsent draft');
});

test('the companion undo bridge refuses an old entry and reuses the mounted Editor request owner once',async context=>{
 const f=await fixture(context,{initial:true});const actions=f.state.companionActions;
 assert.equal(actions.canUndo,true);assert.equal(actions.entryId,f.state.editor.cursor);
 await actions.undo('different-current-entry');await f.settle();assert.equal(f.writes().length,0);
 await actions.undo(actions.entryId);await f.settle();assert.equal(f.writes().length,1);assert.equal(f.writes()[0].body.action,'undo');
 await actions.undo(actions.entryId);await f.settle();assert.equal(f.writes().length,1,'a second click on the old applied summary cannot undo another edit');
});

test('the blade uses the clicked output frame through the same closed split owner and preserves source bindings',async context=>{
 const f=await fixture(context,{initial:true});
 const blade=renderedNodes(f.draw(),node=>node.type==='button'&&node.props['aria-label']==='Blade split tool')[0];
 await clickRendered(blade);await f.settle();
 const clip=renderedNodes(f.draw(),node=>node.props['data-editor-instance']==='existing')[0];
 clip.props.onPointerDown({button:0,clientX:170,clientY:100,pointerId:1,stopPropagation(){},currentTarget:{getBoundingClientRect:()=>({left:100})}});
 await f.settle();
 const command=f.writes().at(-1).body.commands[0];assert.equal(command.kind,'split');assert.equal(command.instanceId,'existing');assert.equal(command.atFrame,24);
 const sequence=currentEditSequence(f.state.editor);assert.equal(sequence.instances.length,2);
 assert.deepEqual(sequence.instances.map(row=>[row.sourceId,row.startFrame,row.inFrame,row.outFrame]),[[source.id,0,0,24],[source.id,24,24,96]]);
 assert.deepEqual(sequence.sources,[source]);assert.deepEqual(f.state.project.shots,f.original.shots);
});

test('a dirty Inspector cannot overwrite a newer edit to the same instance after Director or refresh hydration',async context=>{
 const f=await fixture(context,{initial:true});
 renderedNodes(f.draw(),node=>node.props['data-editor-instance']==='existing')[0].props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 f.field('Picture opacity',0.5);await f.settle();
 f.state.editor=changeProjectEditor(f.state.editor,{action:'commands',commands:[{kind:'update',instanceId:'existing',patch:{fadeOutFrames:12}}]},
  {id:'external-current-edit',requestId:'another-editor',payloadSha256:HASH,createdAt:ZERO});
 f.state.project={...f.state.project,editor:f.state.editor};f.state.clientProject=f.state.project;await f.settle();
 assert.equal(currentEditSequence(f.state.editor).instances[0].fadeOutFrames,12);
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.equal(f.writes().length,0,'a fresh CAS must not grant consent to restore unedited stale draft fields');
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Picture opacity')[0].props.value,'0.5','keep the unsaved draft for review');
 await clickRendered(renderedButton(f.draw(),'Reload clip settings'));await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Fade out output frames')[0].props.value,'12');
 f.field('Picture opacity',0.5);await f.settle();await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.deepEqual(f.writes().at(-1).body.commands,[{kind:'update',instanceId:'existing',patch:{opacity:0.5}}]);
 assert.equal(currentEditSequence(f.state.editor).instances[0].fadeOutFrames,12);
});

test('captured ruler movement with native button minus one scrubs continuously without saving an edit',async context=>{
 const f=await fixture(context,{initial:true});
 const target={setPointerCapture(){},hasPointerCapture:()=>true,getBoundingClientRect:()=>({left:100})};
 const ruler=()=>renderedNodes(f.draw(),node=>node.props['aria-label']==='Sequence time ruler')[0];
 ruler().props.onPointerDown({button:0,pointerId:1,clientX:170,currentTarget:target});await f.settle();
 assert.equal(f.state.readContext().frame,24);
 ruler().props.onPointerMove({button:-1,pointerId:1,clientX:240,currentTarget:target});await f.settle();
 assert.equal(f.state.readContext().frame,48,'a held primary pointer reports button=-1 while moving');assert.equal(f.writes().length,0);
});

test('editing through plain Studio HTTP still reaches the canonical writer when randomUUID is unavailable',async context=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
 Object.defineProperty(globalThis,'crypto',{configurable:true,value:{randomUUID:undefined}});
 context.after(()=>{if(descriptor)Object.defineProperty(globalThis,'crypto',descriptor);else delete globalThis.crypto;});
 const f=await fixture(context,{initial:true});
 await clickRendered(renderedButton(f.draw(),'Undo edit'));await f.settle();
 assert.equal(f.writes().length,1);assert.equal(f.writes()[0].body.action,'undo');assert.equal(typeof f.writes()[0].body.requestId,'string');
 assert.ok(f.writes()[0].body.requestId.length>10);
});

test('refresh preserves the explicit linked-edit preference without saving a sequence command',async context=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),storage=new Map();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)}});
 context.after(()=>{if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;});
 const first=await fixture(context,{initial:true});first.field('Link picture and sound edits',false);await first.settle();
 assert.equal(renderedNodes(first.draw(),node=>node.props['aria-label']==='Link picture and sound edits')[0].props.checked,false);
 assert.equal(first.writes().length,0);first.runtime.dispose();
 const refreshed=await fixture(context,{initial:true});
 assert.equal(renderedNodes(refreshed.draw(),node=>node.props['aria-label']==='Link picture and sound edits')[0].props.checked,false);
 assert.equal(refreshed.writes().length,0,'restoring browser preferences cannot apply a saved edit');
 assert.deepEqual(refreshed.state.project.shots,refreshed.original.shots);
});

test('a stale sequence save preserves the inspector draft and reload never silently resubmits it',async context=>{
 const f=await fixture(context,{initial:true});
 const clip=renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on V1 main`)[0];
 clip.props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 f.field('Source Out frame',48);await f.settle();f.state.conflict=true;
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.match(flat(f.draw()),/sequence changed.*Reload/i);
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Source Out frame')[0].props.value,'48');
 assert.equal(currentEditSequence(f.state.editor).instances[0].outFrame,96);
 f.state.conflict=false;await clickRendered(renderedNodes(f.draw(),node=>node.type==='button'&&node.props['aria-label']==='Refresh sequence')[0]);await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Source Out frame')[0].props.value,'48');
 assert.equal(f.writes().length,1,'reload cannot convert a stale draft into an accepted command');
 await clickRendered(renderedButton(f.draw(),'Apply instance edit'));await f.settle();
 assert.equal(currentEditSequence(f.state.editor).instances[0].outFrame,48);
 assert.notEqual(f.writes()[0].body.requestId,f.writes()[1].body.requestId,'explicit reviewed reapply is a new operation');
});

test('an uncertain committed edit retries its exact request and history versions use the server cursor',async context=>{
 const f=await fixture(context,{initial:true});
 const before=f.state.sequenceWrites;
 f.state.dropAfterCommit=true;await clickRendered(renderedButton(f.draw(),'Undo edit'));await f.settle();
 assert.match(flat(f.draw()),/Connection lost after commit/);const attempted=f.writes()[0].body;
 await clickRendered(renderedButton(f.draw(),'Retry exact sequence request'));await f.settle();
 assert.deepEqual(f.writes()[1].body,attempted);assert.equal(f.state.sequenceWrites,before+1,'the server replay cannot execute undo twice');
 await clickRendered(renderedButton(f.draw(),'Redo edit'));await f.settle();
 f.field('Save sequence version name','Reviewed first cut');await f.settle();
 await clickRendered(renderedButton(f.draw(),'Save named version'));await f.settle();
 const saved=f.state.editor.versions[0];assert.equal(saved.name,'Reviewed first cut');
 await clickRendered(renderedButton(f.draw(),'Restore Reviewed first cut'));await f.settle();
 assert.deepEqual(f.writes().at(-1).body.versionId,saved.id);assert.ok(f.state.editor.history.length>=2);
 assert.deepEqual(f.state.project.shots,f.original.shots);
});

test('Director edit cards preserve exact changes and send only their displayed closed confirmation',async context=>{
 const sequence={...empty(),sources:[source]},project={...mkProject([]),id:'editor-project',editor:{cursor:'base',history:[{id:'base',sequence}]}};
 const review={version:1,projectId:project.id,messageId:'exact-review',sourceSha256:HASH,proposedSequenceSha256:'b'.repeat(64),
  sequence,commands:[{kind:'rename',name:'Reviewed edit'}],before:{frames:96,instances:2},after:{frames:72,instances:2},changes:['Trim the selected ending by 24 output frames.']};
 const original=structuredClone(review),calls=[];
 const runtime=await componentRuntime({mountEffects:true});context.after(()=>runtime.dispose());
 const {DirectorEditSequenceReviewCard}=await runtime.load('@/components/director-chat');
 const draw=extra=>runtime.render(DirectorEditSequenceReviewCard,{review,project,historical:false,disabled:false,onCommand:async(...args)=>calls.push(args),...extra});
 assert.match(flat(draw()),/4\.000\s*s.*3\.000\s*s/);assert.ok(flat(draw()).includes(review.changes[0]));
 assert.equal(calls.length,0,'display and inspection cannot apply a model proposal');
 await clickRendered(renderedButton(draw(),'Apply proposed edit'));
 assert.deepEqual(calls,[['Yes',{kind:'apply-edit-sequence-review',reviewMessageId:review.messageId,sourceSha256:HASH}]]);
 assert.deepEqual(review,original,'review bytes and commands remain immutable');
 assert.equal(renderedNodes(draw({historical:true}),node=>node.type==='button').length,0);
 assert.equal(renderedNodes(draw({applied:true}),node=>node.type==='button').length,0);
 const changed={...project,editor:{...project.editor,history:[{id:'base',sequence:{...sequence,name:'A later edit'}}]}};
 assert.equal(renderedButton(draw({project:changed}),'Apply proposed edit').props.disabled,true,'a visibly changed sequence cannot confirm old commands');
});

test('the mounted Editor samples its actual moving playhead and exact selection at Send without a project write',async context=>{
 const f=await fixture(context,{initial:true});
 const clip=renderedNodes(f.draw(),node=>node.props['aria-label']===`${source.label} instance on V1 main`)[0];
 clip.props.onKeyDown({key:'Enter',preventDefault(){}});
 await clickRendered(renderedButton(f.draw(),`▣ ${source.label}`));await f.settle();
 const monitor=()=>renderedNodes(f.draw(),node=>node.props.component==='@/components/editor/edit-sequence-preview:EditSequencePreview')[0];
 monitor().props.onPlaying(true);monitor().props.onFrame(47);await f.settle();
 assert.equal(monitor().props.playing,true);
 const bound=f.state.readContext();
 assert.deepEqual(bound,{version:1,sequenceId:'sequence-one',revision:f.state.editor.revision,entryId:f.state.editor.cursor,expected:f.reading().expected,
  frame:47,selectedInstanceId:'existing',sourceSelection:`source:${source.id}`});
 assert.equal(monitor().props.playing,false,'sampling pauses Program at its displayed frame rather than using the last paused frame');
 f.state.reviewTarget={id:1,context:{...bound,frame:12}};await f.settle();
 assert.equal(monitor().props.frame,12,'Review in Editor restores the source-bound Program position');
 assert.equal(f.state.readContext().selectedInstanceId,'existing');
 f.state.holdRead=true;await clickRendered(renderedNodes(f.draw(),node=>node.type==='button'&&node.props['aria-label']==='Refresh sequence')[0]);await f.settle();
 assert.equal(f.state.readContext(),null,'a pending refresh cannot bind the earlier reading as current editing context');
 f.state.holdRead=false;f.state.releaseRead();await f.settle();
 assert.equal(f.state.readContext().frame,12,'the context reader resumes only after the canonical refresh finishes');
 assert.equal(f.writes().length,0,'reading or focusing a cut cannot save an edit');
 assert.deepEqual(f.state.project.shots,f.original.shots);
});

test('a read-only current-cut card plays only its exact current export and returns to the existing Editor selection',async context=>{
 const f=await fixture(context,{initial:true}),sequence=currentEditSequence(f.state.editor),selected={version:1,sequenceId:sequence.id,revision:f.state.editor.revision,entryId:f.state.editor.cursor,
  expected:f.reading().expected,frame:31,selectedInstanceId:'existing',sourceSelection:`source:${source.id}`};
 const review={version:1,projectId:f.state.project.id,expected:selected.expected,revision:selected.revision,entryId:selected.entryId,sequence,sequenceSha256:HASH,context:selected,exportCount:2,releaseApproval:'not-recorded',
  currentExport:{id:'exact-export',entryId:selected.entryId,sequenceSha256:HASH,ref:ref('current-sequence.mp4'),sha256:'b'.repeat(64),byteLength:99,createdAt:ZERO}};
 const original=structuredClone(review),calls=[];
 const {DirectorCurrentEditReviewCard}=await f.runtime.load('@/components/director-chat');
 const draw=extra=>f.runtime.render(DirectorCurrentEditReviewCard,{review,project:f.state.project,onReviewInEditor:value=>calls.push(value),...extra});
 assert.match(flat(draw()),/Current cut.*4\.000 seconds.*96 frames at 24 fps/);
 assert.match(flat(draw()),/Artist review and release approval remain pending/);assert.match(flat(draw()),/Program frame 31/);
 const exportLink=tree=>renderedNodes(tree,node=>node.type==='a'&&flat(node)==='Open current provisional export')[0];
 assert.equal(new URL(exportLink(draw()).props.href,'http://sandbox').searchParams.get('filename'),'current-sequence.mp4');
 assert.equal(renderedNodes(draw(),node=>node.type==='video').length,0,'Program remains the single in-workspace sequence preview');
 assert.ok(renderedNodes(draw(),node=>node.type==='summary'&&flat(node)==='Exact cut, track and source records')[0]);
 assert.match(flat(draw()),/V1 main.*native source 0\s*–\s*96/);
 await clickRendered(renderedButton(draw(),'Review in Editor'));assert.deepEqual(calls,[selected]);
 const later={...f.state.project,editor:{...f.state.editor,revision:f.state.editor.revision+1}};
 assert.equal(exportLink(draw({project:later})),undefined,'an earlier record cannot present its movie as the current cut');
 assert.equal(renderedButton(draw({project:later}),'Review in Editor').props.disabled,true);
 assert.equal(exportLink(draw({review:{...review,currentExport:{...review.currentExport,sequenceSha256:'c'.repeat(64)}}})),undefined,'another sequence hash cannot borrow this entry playback');
 assert.deepEqual(review,original);assert.equal(f.writes().length,0);
});

/* THE PROGRAM PICTURE OPENS LARGE ENOUGH TO JUDGE (editor acceptance U5, 2026-11-27): on take 7's cut at 1314×969,
   1440×900 and 1920×1080 the monitor and timeline rows both sat at their floors (250px + 272px against about 500px left
   at the workspace's 610px minimum), so the separator's 62/38 share never applied and the picture opened 264×149. Held
   here from the stylesheet's own values and the mounted editor's: at that minimum height the floors leave the split
   room, the default share is what the rows get, and its picture is at least 40% of the workspace once the monitor's own
   header and transport (101px, measured in Firefox on that cut) are taken off. A share the artist chose persists; the
   old default 0.62, which was saved with every view preference, reads as unset. */
test('the Program picture opens at its share of the workspace, above floors that leave the split room at the minimum height',async context=>{
 const css=(await import('node:fs')).readFileSync('app/globals.css','utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const rule=selector=>{const found=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([,s])=>s.trim().split('\n').at(-1).trim()===selector);assert.ok(found,selector);return found[2];}; // the first, top-level rule (a narrow-screen @media one follows)
 const px=(body,pattern,label)=>{const m=body.match(pattern);assert.ok(m,label);return Number(m[1]);};
 const ws=rule('.sequence-workspace');
 const rows=ws.match(/grid-template-rows:\s*auto\s+minmax\((?:var\(--[\w-]+,\s*)?(\d+)px\)?,[^)]*\)\)\s+(\d+)px\s+minmax\((?:var\(--[\w-]+,\s*)?(\d+)px\)?,[^)]*\)\)\s+auto\s*;/);
 assert.ok(rows,`the five rows, each floor in px: ${ws}`);
 const [monitorFloor,separator,timelineFloor]=rows.slice(1).map(Number);
 const height=px(ws,/height:\s*max\((\d+)px/,'the workspace minimum height'),padding=px(ws,/padding:\s*(\d+)px/,'padding'),gap=px(ws,/gap:\s*(\d+)px/,'gap');
 const toolbar=px(rule('.sequence-toolbar'),/min-height:\s*(\d+)px/,'toolbar'),footer=px(rule('.sequence-footer'),/min-height:\s*(\d+)px/,'footer');
 const free=height-2*padding-4*gap-toolbar-separator-footer;
 assert.ok(monitorFloor+timelineFloor<=free,`floors ${monitorFloor}+${timelineFloor}px fit the ${free}px the ${height}px workspace leaves`);
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),storage=new Map();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)}});
 context.after(()=>{if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;});
 const share=tree=>{const section=renderedNodes(tree,node=>node.props['aria-label']==='Sequence editor')[0];
  const monitor=parseFloat(section.props.style['--monitor-share']),timeline=parseFloat(section.props.style['--timeline-share']);
  assert.ok(Math.abs(monitor+timeline-100)<1e-9,'the two shares are one split');return monitor/100;};
 const separatorNode=tree=>renderedNodes(tree,node=>node.props.role==='separator'&&node.props['aria-label']==='Resize monitor and timeline')[0];
 const first=await fixture(context,{initial:true});
 const initial=share(first.draw());
 assert.ok(initial*free>=monitorFloor&&(1-initial)*free>=timelineFloor,`the default share ${initial} applies at the minimum height, neither floor binds`);
 assert.ok(initial*free-101>=0.4*height,`the picture opens at ≥40% of the workspace: ${(initial*free-101).toFixed(0)}px of ${height}px`);
 const handle=separatorNode(first.draw());
 assert.equal(handle.props['aria-valuenow'],Math.round(initial*100));
 handle.props.onKeyDown({key:'ArrowDown',preventDefault(){}});await first.settle();
 assert.ok(Math.abs(share(first.draw())-(initial+0.05))<1e-9,'the separator still gives the picture more');
 separatorNode(first.draw()).props.onKeyDown({key:'ArrowUp',preventDefault(){}});separatorNode(first.draw()).props.onKeyDown({key:'ArrowUp',preventDefault(){}});await first.settle();
 assert.ok(Math.abs(share(first.draw())-(initial-0.05))<1e-9,'and the timeline more');
 const chosen=share(first.draw());
 assert.equal(first.writes().length,0,'resizing saves no edit');first.runtime.dispose();
 const refreshed=await fixture(context,{initial:true});
 assert.ok(Math.abs(share(refreshed.draw())-chosen)<1e-9,'a share the artist chose persists');
 separatorNode(refreshed.draw()).props.onDoubleClick();await refreshed.settle();
 assert.ok(Math.abs(share(refreshed.draw())-initial)<1e-9,'double-click returns to the default');refreshed.runtime.dispose();
 const key=[...storage.keys()].find(name=>name.startsWith('zb-sequence-view:'));
 storage.set(key,JSON.stringify({...JSON.parse(storage.get(key)),monitorShare:0.62}));
 const legacy=await fixture(context,{initial:true});
 assert.ok(Math.abs(share(legacy.draw())-initial)<1e-9,'the old default 0.62, saved whether or not it was chosen, opens at the new default');
 assert.equal(legacy.writes().length,0);
});

/* THE DIRECTOR'S EDIT STEP (owner, 2026-12-07: "the UX is bad for new users... director and advanced tab are the same
   render", then, paraphrased, pressing Program does nothing, what do Proxy and Full even mean, and it still looks bad): one
   press makes the cut from the plan; the cut then plays in a plain player over its shots in order, with the presses that
   finish it. None of the editor's monitors, tracks or tools are drawn. */
test('the guided Edit step makes the cut with one press and then opens the player',async context=>{
 const f=await fixture(context,{guided:{keep:'KEEP-LINE'}});
 let page=flat(f.draw());
 assert.ok(page.includes('Make your cut'));assert.ok(page.includes('KEEP-LINE'),'the workspace\'s keep line sits under the press');
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='New sequence name').length,0,'no sequence name to type');
 assert.throws(()=>renderedButton(f.draw(),'Start empty sequence'),'no empty sequence on the guided step');
 assert.equal(f.writes().length,0);
 await clickRendered(renderedButton(f.draw(),'Make my cut'));await f.settle();
 assert.deepEqual([f.writes()[0].body.action,f.writes()[0].body.from,f.writes()[0].body.name],['create','current-cut','First cut']);
 assert.ok(renderedNodes(f.draw(),node=>node.props['data-edit-player']==='').length,'the made cut opens in the player');
});

test('the guided cut plays plainly, its shots in order, ready to change a shot or export',async context=>{
 const opened=[];let editor=0;
 const f=await fixture(context,{initial:'two',guided:{onOpenMotion:id=>{opened.push(id);},onOpenEditor:()=>{editor++;}}});
 const player=renderedNodes(f.draw(),node=>node.props['data-edit-player']==='')[0];
 assert.ok(player,'the cut opens in the plain player');
 assert.equal(renderedNodes(player,node=>node.props.plain===true&&node.props.source===null).length,1,'the player is the plain one');
 const page=flat(f.draw());
 for(const words of['Your film','Export my film','Open in Editor mode'])assert.ok(page.includes(words),words);
 for(const words of['Program','Proxy','Inspector','Sources','Undo edit','Render at quality','Revision','Frame','Preview details','Trim loop'])assert.ok(!page.includes(words),`no ${words}`);
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Multitrack sequence timeline'||node.props['role']==='separator').length,0,'no tracks and no resize bar');
 const cells=renderedNodes(player,node=>typeof node.props['data-player-shot']==='string');
 assert.ok(cells.length>=2,'one strip cell per clip on the picture spine');
 assert.equal(cells[0].props['aria-current'],'true','the playhead starts on the first shot');
 const writes=f.writes().length;
 await clickRendered(renderedNodes(f.draw(),node=>node.props['data-player-shot']===cells[1].props['data-player-shot'])[0]);await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-player-shot']===cells[1].props['data-player-shot'])[0].props['aria-current'],'true','a pressed shot is where the film plays from');
 assert.equal(f.writes().length,writes,'picking a shot writes nothing');
 /* REVIEW AND FIX (owner, 2026-12-08): beside the player, the shot under the playhead and the ways to mend it. */
 const fix=renderedNodes(f.draw(),node=>node.props.component==='@/components/editor/edit-review-fix:EditReviewFix');
 assert.equal(fix.length,1,'one fix panel, for the shot that is playing');assert.equal(fix[0].props.shot.id,'shot-one');
 fix[0].props.onOpenMotion(fix[0].props.shot.id);assert.deepEqual(opened,['shot-one'],'Motion opens on the shot that is playing');
 await clickRendered(renderedButton(f.draw(),'Open in Editor mode'));assert.equal(editor,1);
 await clickRendered(renderedButton(f.draw(),'Export my film'));await f.settle();
 assert.equal(f.writes().at(-1).body.action,'export','Export my film sends the cut\'s own master export');
});

test('without the Director the start card keeps its name, both ways to begin, and the cut opens in the full editor',async context=>{
 const f=await fixture(context);
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='New sequence name').length,1);
 assert.ok(renderedButton(f.draw(),'Start the cut from the plan'));assert.ok(renderedButton(f.draw(),'Start empty sequence'));
 assert.ok(!flat(f.draw()).includes('Make your cut'));
 await clickRendered(renderedButton(f.draw(),'Start the cut from the plan'));await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-edit-player']==='').length,0);
 assert.ok(renderedButton(f.draw(),'Inspector'),'the editor\'s own tools');
});

test('a shot whose take changes (a retake used, a take chosen) makes the editor read the cut again, so Newer take offers it at once; nothing is written',async context=>{
 const f=await fixture(context,{initial:true});
 const reads=()=>f.state.requests.filter(row=>row.method==='GET'&&row.url==='/api/projects/editor-project/edit-sequence').length;
 const before=reads();
 await f.settle();assert.equal(reads(),before,'a redraw with the same takes reads nothing');
 f.state.clientProject={...f.state.clientProject,shots:f.state.clientProject.shots.map(shot=>({...shot,clip:ref('retake-used.mp4'),clipRunId:'retake-run'}))};
 await f.settle();
 assert.equal(reads(),before+1,'the new take is read once');
 await f.settle();assert.equal(reads(),before+1);
 assert.equal(f.writes().length,0,'the cut changes only through Newer take');
});
