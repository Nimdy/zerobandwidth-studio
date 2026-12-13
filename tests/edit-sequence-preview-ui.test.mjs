import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from './component-runtime.mjs';
import { applyEditSequenceCommand, planEditSequence, sampleEditSequence } from '@/lib/projects/edit-sequence';

const ref=name=>({filename:name,subfolder:'synthetic-tests',type:'output'});
const source=(id,audio=true)=>({id,label:id,kind:'video',shotId:null,hasAudio:audio,ref:ref(`${id}.mp4`),clipRunId:`${id}-run`,sha256:id==='one'?'a'.repeat(64):'b'.repeat(64),byteLength:100,frameCount:120,fpsNumerator:24,fpsDenominator:1});
const track=(id,kind,order,gain=1)=>({id,kind,label:id,order,gain,muted:false,solo:false,locked:false});
const instance=(id,sourceId,trackId,startFrame,extra={})=>({id,sourceId,trackId,startFrame,inFrame:24,outFrame:72,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1,...extra});
function context2d() {return {globalCompositeOperation:'source-over',globalAlpha:1,fillStyle:'black',draws:[],fills:[],fillRect(...args){this.fills.push(args);},drawImage(media,...args){this.draws.push({media,args,operation:this.globalCompositeOperation,alpha:this.globalAlpha});}};}
function media(id) {let seconds=0;return {id,readyState:2,seeking:false,paused:true,videoWidth:1920,videoHeight:1080,duration:5,volume:1,playbackRate:1,seeks:[],plays:0,loads:0,load(){this.loads++;},
 get currentTime(){return seconds;},set currentTime(value){seconds=value;this.seeks.push(value);if(this.slowSeeks)this.seeking=true;},finishSeek(){this.seeking=false;},advance(value){seconds+=value;},pause(){this.paused=true;},play(){this.paused=false;this.plays++;return Promise.resolve();}};}
async function fixture(context,sequence,initialFrame=0,options={}) {
 const rafs=new Map(),surfaces=[],nodes=[],mediaById=new Map();let serial=0,frame=initialFrame,playing=false;
 let now=0;if(options.clock)context.mock.method(performance,'now',()=>now);
 const old=Object.fromEntries(['requestAnimationFrame','cancelAnimationFrame','document','AudioContext'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 const canvasContext=context2d(),canvas={dataset:{},getContext:()=>canvasContext,focus(){this.focused=true;}};
 class Mixer {constructor(){this.currentTime=0;this.destination={};}resume(){return Promise.resolve();}close(){return Promise.resolve();}
  createMediaElementSource(element){return {connect(node){node.element=element;}};}
  createGain(){const node={gain:{value:0,setValueAtTime(value){this.value=value;}},connect(){},disconnect(){}};nodes.push(node);return node;}}
 Object.defineProperty(globalThis,'requestAnimationFrame',{configurable:true,value:callback=>{const id=++serial;rafs.set(id,callback);return id;}});
 Object.defineProperty(globalThis,'cancelAnimationFrame',{configurable:true,value:id=>rafs.delete(id)});
 Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:Mixer});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement(tag){assert.equal(tag,'canvas');const drawing=context2d(),surface={width:0,height:0,getContext:()=>drawing,drawing};surfaces.push(surface);return surface;}}});
 const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/editor/edit-sequence-preview']});
 context.after(()=>{runtime.dispose();for(const [key,descriptor]of Object.entries(old)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 const {EditSequencePreview}=await runtime.load('@/components/editor/edit-sequence-preview');
 const plan=planEditSequence(sequence),onFrame=value=>{frame=value;},onPlaying=value=>{playing=value;};
 function draw(){const tree=runtime.render(EditSequencePreview,{sequence,plan,frame,playing,source:options.source===undefined?sequence.sources[0]:options.source,onFrame,onPlaying,onMarkIn(){},onMarkOut(){},onPreviewReady:options.onPreviewReady});
  renderedNodes(tree,node=>node.type==='canvas')[0].props.ref.current=canvas;
  for(const node of renderedNodes(tree,node=>node.props['data-editor-video']||node.props['data-editor-audio'])){
   const id=node.props['data-editor-video']??node.props['data-editor-audio'];if(!mediaById.has(id))mediaById.set(id,media(id));node.props.ref(mediaById.get(id));
  }return tree;}
 async function settle(){draw();await runtime.flushEffects();const pending=[...rafs.entries()];for(const [id,callback]of pending){rafs.delete(id);callback(0);}return draw();}
 await settle();return {runtime,draw,settle,canvas,canvasContext,surfaces,nodes,mediaById,plan,frame:()=>frame,setFrame:value=>{frame=value;},playing:()=>playing,
  advanceTime(milliseconds){now+=milliseconds;for(const item of mediaById.values())if(!item.paused&&!item.seeking&&item.readyState>=2)item.advance(milliseconds/1000);}};
}

test('an upcoming overlay seeks its fixed first source picture before activation and does not chase a future target',async context=>{
 const sequence={version:1,id:'overlay-buffer',name:'Overlay startup',fps:24,width:1920,height:1080,sources:[source('one'),source('two')],
  tracks:[track('v1','video',0),track('v2','video',1)],instances:[instance('picture','one','v1',0),instance('overlay','two','v2',24,{inFrame:72,outFrame:120})]};
 const f=await fixture(context,sequence,0,{clock:true}),overlay=f.mediaById.get('overlay');
 assert.equal(overlay.currentTime,72.5/24,'inactive look-ahead prepares exactly the first incoming native frame');
 const seeks=overlay.seeks.length;overlay.slowSeeks=true;
 await clickRendered(renderedButton(f.draw(),'Play sequence'));await f.settle();
 f.setFrame(24);f.mediaById.get('picture').advance(1);await f.settle();
 assert.equal(overlay.seeks.length,seeks,'prepared activation must play without another seek');
 assert.equal(overlay.paused,false);
});

test('a saved picture gap is explicit and its next-picture action seeks without editing the sequence',async context=>{
 const sequence={version:1,id:'gap-feedback',name:'Saved gap',fps:24,width:1920,height:1080,sources:[source('one')],tracks:[track('v1','video',0)],
  instances:[instance('before','one','v1',0),instance('after','one','v1',72)]};
 const f=await fixture(context,sequence,60,{source:null});
 assert.equal(f.canvas.dataset.presentedFrame,'60');
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-preview-state']==='gap').length,1);
 assert.equal(renderedNodes(f.draw(),node=>node.type==='video'&&node.props.controls).length,0,'no blank Source monitor when no source is selected');
 await clickRendered(renderedButton(f.draw(),'Next picture'));await f.settle();
 assert.equal(f.frame(),72);assert.equal(f.canvas.dataset.presentedFrame,'72');
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-preview-state']==='gap').length,0);
 assert.equal(sequence.instances[1].startFrame,72,'navigation never fills or changes a saved gap');
});

test('pending decoding labels the retained picture and clears only after the exact source frame is ready',async context=>{
 const sequence={version:1,id:'loading-feedback',name:'Decoder feedback',fps:24,width:1920,height:1080,sources:[source('one')],tracks:[track('v1','video',0)],instances:[instance('picture','one','v1',0)]};
 const f=await fixture(context,sequence,5),picture=f.mediaById.get('picture');picture.slowSeeks=true;
 const fills=f.canvasContext.fills.length;f.setFrame(12);await f.settle();
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-preview-state']==='decoding').length,1);
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Sequence preview readiness')[0].props['data-preview-readiness'],'loading');
 const details=renderedNodes(f.draw(),node=>node.type==='details'&&node.props['aria-label']==='Preview details')[0];
 assert.ok(details);assert.equal(details.props.open,undefined,'technical decoder statistics start in a closed native disclosure');
 assert.equal(renderedNodes(details,node=>node.props['aria-label']==='Sequence preview diagnostics').length,1);
 assert.equal(f.canvas.dataset.presentedFrame,undefined);assert.equal(f.canvasContext.fills.length,fills,'retain the last painted picture while the new frame decodes');
 picture.finishSeek();renderedNodes(f.draw(),node=>node.props['data-editor-video']==='picture')[0].props.onSeeked();await f.settle();
 assert.equal(f.canvas.dataset.presentedFrame,'12');
 assert.equal(renderedNodes(f.draw(),node=>node.props['data-preview-state']==='decoding').length,0);
});

test('a ready media element without picture dimensions cannot silently omit an overlay and can reload the same frozen source',async context=>{
 const sequence={version:1,id:'zero-picture',name:'Unavailable overlay',fps:24,width:1920,height:1080,sources:[source('one'),source('two')],
  tracks:[track('v1','video',0),track('v2','video',1)],instances:[instance('picture','one','v1',0),instance('overlay','two','v2',0)]};
 const f=await fixture(context,sequence,5),overlay=f.mediaById.get('overlay'),picture=f.mediaById.get('picture');
 const element=()=>renderedNodes(f.draw(),node=>node.props['data-editor-video']==='overlay')[0],url=element().props.src;
 overlay.readyState=4;overlay.videoWidth=0;overlay.videoHeight=0;
 const fills=f.canvasContext.fills.length;f.setFrame(12);await f.settle();
 assert.equal(f.canvas.dataset.presentedFrame,undefined,'readyState and exact currentTime do not prove that an overlay has a drawable picture');
 assert.equal(f.canvasContext.fills.length,fills,'retain the complete previous composition instead of showing a partial current frame');
 assert.equal(renderedNodes(f.draw(),node=>node.props['aria-label']==='Sequence preview readiness')[0].props['data-preview-readiness'],'loading');
 await clickRendered(renderedButton(f.draw(),'Reload preview'));await f.settle();
 assert.equal(overlay.loads,1);assert.equal(picture.loads,0,'healthy decoders are not reloaded');
 assert.equal(element().props.src,url);assert.equal(f.frame(),12);assert.equal(f.playing(),false);
 overlay.videoWidth=1920;overlay.videoHeight=1080;element().props.onLoadedData();await f.settle();
 assert.equal(f.canvas.dataset.presentedFrame,'12');
 assert.deepEqual(f.surfaces.slice(-2).map(surface=>surface.drawing.draws.length),[1,1],'the recovered frame contains both video tracks');
});

test('zero picture dimensions buffer the common transport even when readyState and native time are current',async context=>{
 const sequence={version:1,id:'zero-picture-clock',name:'Picture dimension buffer',fps:24,width:1920,height:1080,sources:[source('one'),source('two')],
  tracks:[track('v1','video',0),track('v2','video',1),track('a1','audio',2)],instances:[instance('picture','one','v1',0),instance('overlay','two','v2',0),instance('sound','one','a1',0)]};
 const f=await fixture(context,sequence,5,{clock:true});await clickRendered(renderedButton(f.draw(),'Play sequence'));await f.settle();
 const overlay=f.mediaById.get('overlay');overlay.readyState=4;overlay.videoWidth=0;
 renderedNodes(f.draw(),node=>node.props['data-editor-video']==='overlay')[0].props.onCanPlay();await f.settle();
 assert.ok([...f.mediaById.values()].every(media=>media.paused),'sound and every required video pause for the unavailable picture');
 const frozen=f.frame();f.advanceTime(2000);await f.settle();assert.equal(f.frame(),frozen);
 assert.equal(f.canvas.dataset.presentedFrame,undefined);
 overlay.videoWidth=1920;renderedNodes(f.draw(),node=>node.props['data-editor-video']==='overlay')[0].props.onLoadedData();await f.settle();
 assert.ok([...f.mediaById.values()].every(media=>!media.paused));
 f.advanceTime(1000/24);await f.settle();assert.ok(f.frame()<=frozen+1,'recovery rebases the existing clock instead of catching up');
});

test('the companion preview action focuses Program and starts the existing shared transport',async context=>{
 const sequence={version:1,id:'companion-preview',name:'Companion preview',fps:24,width:1920,height:1080,sources:[source('one')],tracks:[track('v1','video',0)],instances:[instance('picture','one','v1',0)]};
 let preview=null;const f=await fixture(context,sequence,5,{onPreviewReady:value=>{preview=value;}});
 await clickRendered(renderedButton(f.draw(),'Source'));await f.settle();
 assert.equal(typeof preview,'function');await preview();await f.settle();
 assert.equal(f.playing(),true);assert.equal(f.canvas.focused,true);assert.equal(f.mediaById.get('picture').paused,false);
 assert.equal(renderedButton(f.draw(),'Program').props['aria-selected'],true);
});

test('a Source decoding error can retry the same native media and recover without touching the edit',async context=>{
 const sequence={version:1,id:'source-retry',name:'Source recovery',fps:24,width:1920,height:1080,sources:[source('one')],tracks:[track('v1','video',0)],instances:[instance('picture','one','v1',0)]};
 const f=await fixture(context,sequence,5);await clickRendered(renderedButton(f.draw(),'Source'));
 assert.ok(renderedButton(f.draw(),'Retry source'),'an initially unready source offers recovery before a decoder error');
 const element=()=>renderedNodes(f.draw(),node=>node.type==='video'&&node.props.controls)[0];
 const sourceMedia={...media('source'),error:{code:4,message:'decode unavailable'},readyState:0,loads:0,load(){this.loads++;}};
 element().props.ref(sourceMedia);const originalURL=element().props.src;
 element().props.onError({currentTarget:sourceMedia});await clickRendered(renderedButton(f.draw(),'Retry source'));
 assert.equal(sourceMedia.loads,1);assert.equal(element().props.src,originalURL,'retry reloads the same source identity');
 sourceMedia.error=null;sourceMedia.readyState=2;element().props.onLoadedData({currentTarget:sourceMedia});
 assert.equal(renderedNodes(f.draw(),node=>node.props.role==='alert').length,0);
 assert.equal(f.frame(),5);assert.equal(sequence.instances[0].inFrame,24);
});

test('Source labels a native seek as seeking even when readiness drops to metadata and distinguishes initial loading',async context=>{
 const sequence={version:1,id:'source-seek-feedback',name:'Native Source seek',fps:24,width:1920,height:1080,sources:[source('one')],tracks:[track('v1','video',0)],instances:[instance('picture','one','v1',0)]};
 const before=JSON.stringify(sequence),f=await fixture(context,sequence,5);
 await clickRendered(renderedButton(f.draw(),'Source'));
 const element=()=>renderedNodes(f.draw(),node=>node.type==='video'&&node.props.controls)[0];
 const status=()=>renderedNodes(renderedNodes(f.draw(),node=>node.props['aria-label']==='Sequence source monitor')[0],node=>node.props.role==='status');
 const native=media('native-source');native.readyState=0;
 element().props.ref(native);const originalURL=element().props.src;
 element().props.onLoadedMetadata({type:'loadedmetadata',currentTarget:native});
 assert.match(renderedText(status()),/^Loading source/,'a first load has not requested a seek');
 native.readyState=2;element().props.onLoadedData({type:'loadeddata',currentTarget:native});
 assert.equal(status().length,0,'a drawable first Source picture clears loading');
 native.seeking=true;native.readyState=1;native.currentTime=2.75;
 element().props.onSeeking({type:'seeking',currentTarget:native});
 assert.match(renderedText(status()),/^Seeking source picture/,'the actual seeking flag has priority over HAVE_METADATA, as in the native666ms observation');
 assert.doesNotMatch(renderedText(status()),/Loading source/);
 assert.ok(renderedButton(f.draw(),'Retry source'),'existing recovery remains available during the native seek');
 native.finishSeek();native.readyState=2;element().props.onSeeked({type:'seeked',currentTarget:native});
 assert.equal(status().length,0,'seek completion clears its feedback without a retry');
 assert.equal(element().props.src,originalURL);assert.equal(native.currentTime,2.75);assert.equal(native.loads,0);
 assert.equal(f.frame(),5);assert.equal(f.playing(),false);assert.equal(JSON.stringify(sequence),before,'Source feedback never changes the sequence or its transport');
});

test('one pending picture seek buffers the shared clock and all audio instead of advancing targets',async context=>{
 const sequence={version:1,id:'shared-buffer',name:'Picture sound buffer',fps:24,width:1920,height:1080,sources:[source('one')],
  tracks:[track('v1','video',0),track('a1','audio',1)],instances:[instance('picture','one','v1',0),instance('sound','one','a1',0)]};
 const f=await fixture(context,sequence,5,{clock:true});await clickRendered(renderedButton(f.draw(),'Play sequence'));await f.settle();
 const picture=f.mediaById.get('picture'),sound=f.mediaById.get('sound');picture.slowSeeks=true;picture.currentTime=30.5/24;
 f.setFrame(6);await f.settle();
 assert.equal(sound.paused,true,'a required picture decoder stalls sound and picture together');
 const frozen=f.frame(),soundTime=sound.currentTime,seeks=picture.seeks.length;
 f.advanceTime(1000);await f.settle();
 assert.equal(f.frame(),frozen,'buffering elapsed wall time cannot advance the sequence playhead');
 assert.equal(sound.currentTime,soundTime);assert.equal(picture.seeks.length,seeks,'an unfinished seek keeps its target');
 picture.finishSeek();await f.settle();
 assert.equal(picture.paused,false);assert.equal(sound.paused,false);
 f.advanceTime(1000/24);await f.settle();assert.ok(f.frame()<=frozen+1,'resume rebases the wall clock instead of catching up');
});

test('an unavailable audio decoder also buffers picture and clock, then resumes the same frame',async context=>{
 const sequence={version:1,id:'audio-buffer',name:'Audio readiness',fps:24,width:1920,height:1080,sources:[source('one')],
  tracks:[track('v1','video',0),track('a1','audio',1)],instances:[instance('picture','one','v1',0),instance('sound','one','a1',0)]};
 const f=await fixture(context,sequence,5,{clock:true});await clickRendered(renderedButton(f.draw(),'Play sequence'));await f.settle();
 const picture=f.mediaById.get('picture'),sound=f.mediaById.get('sound');sound.readyState=1;
 const soundElement=renderedNodes(f.draw(),node=>node.props['data-editor-audio']==='sound')[0];
 soundElement.props.onWaiting();await f.settle();
 assert.equal(picture.paused,true);assert.equal(sound.paused,true);
 const frozen=f.frame();f.advanceTime(2000);await f.settle();assert.equal(f.frame(),frozen);
 sound.readyState=2;soundElement.props.onLoadedData();await f.settle();
 assert.equal(picture.paused,false);assert.equal(sound.paused,false);
 f.advanceTime(1000/24);await f.settle();assert.ok(f.frame()<=frozen+1);
});

test('an asynchronous paused seek retains its exact shared source frame until decoded',async context=>{
 const sequence={version:1,id:'paused-buffer',name:'Exact paused seek',fps:24,width:1920,height:1080,sources:[source('one')],
  tracks:[track('v1','video',0)],instances:[instance('picture','one','v1',0,{holdFrames:12})]};
 const f=await fixture(context,sequence,5,{clock:true}),picture=f.mediaById.get('picture');picture.slowSeeks=true;
 f.setFrame(50);await f.settle();assert.equal(f.canvas.dataset.presentedFrame,undefined);assert.equal(picture.paused,true);
 const target=picture.currentTime,seeks=picture.seeks.length;f.advanceTime(1000);await f.settle();
 assert.equal(f.frame(),50);assert.equal(picture.currentTime,target);assert.equal(picture.seeks.length,seeks);
 picture.finishSeek();renderedNodes(f.draw(),node=>node.props['data-editor-video']==='picture')[0].props.onSeeked();await f.settle();
 assert.equal(picture.currentTime,71.5/24);assert.equal(f.canvas.dataset.presentedFrame,'50');
});

test('the actual Program monitor adds weighted layers within each track before overlaying tracks at the exact paused source frames',async context=>{
 const one=source('one'),two=source('two');
 const sequence={version:1,id:'mix-sequence',name:'Synthetic mix',fps:24,width:1920,height:1080,sources:[one,two],tracks:[track('v1','video',0),track('v2','video',1)],
  instances:[instance('outgoing','one','v1',0),instance('incoming','two','v1',48,{overlapFrames:12}),instance('overlay','two','v2',0,{inFrame:0,outFrame:96,opacity:0.25,transform:{x:100,y:120,width:960,height:540}})]};
 const f=await fixture(context,sequence,42),sample=sampleEditSequence(f.plan,42);
 assert.equal(f.canvas.dataset.presentedFrame,'42');
 const painted=f.surfaces.slice(-2);
 assert.equal(painted[0].drawing.draws.length,2);
 for(const [index,layer]of sample.video[0].layers.entries()){
  assert.equal(painted[0].drawing.draws[index].operation,'lighter');
  assert.equal(painted[0].drawing.draws[index].alpha,layer.weight*layer.opacity);
  assert.equal(f.mediaById.get(layer.instanceId).currentTime,(layer.sourceFrame+0.5)/24);
 }
 assert.equal(painted[1].drawing.draws[0].alpha,0.25);
 // The whole 1920x1080 picture into its 960x540 box: the same shape, so the shared fit shows all of it there (2026-11-23).
 assert.deepEqual(painted[1].drawing.draws[0].args,[0,0,1920,1080,100,120,960,540]);
 assert.ok(f.canvasContext.draws.every(row=>row.operation==='source-over'&&row.alpha===1));
 assert.deepEqual(JSON.parse(f.canvas.dataset.decodedSources).map(row=>row.decodedSourceFrame),sample.video.flatMap(row=>row.layers.map(layer=>layer.sourceFrame)));
 const playhead=()=>renderedNodes(f.draw(),node=>node.props['aria-label']==='Sequence playhead frame')[0];
 playhead().props.onChange({target:{value:'41'}});playhead().props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 assert.equal(f.frame(),41);assert.equal(f.canvas.dataset.presentedFrame,'41');
 playhead().props.onChange({target:{value:'41.5'}});playhead().props.onKeyDown({key:'Enter',preventDefault(){}});await f.settle();
 assert.equal(f.frame(),41,'fractional output frames cannot silently seek or round');
});

async function visualTimeline(context,sequence,thumbnails={}) {
 const runtime=await componentRuntime({clientModules:['@/components/editor/edit-sequence-timeline','@/components/editor/use-source-thumbnails']});
 context.after(()=>runtime.dispose());
 const {EditSequenceTimeline}=await runtime.load('@/components/editor/edit-sequence-timeline');
 const tree=runtime.render(EditSequenceTimeline,{sequence,plan:planEditSequence(sequence),frame:0,selectedId:null,busy:false,linkedEdits:false,thumbnails,
  onLinkedEdits(){},onFrame(){},onSelect(){},onPreview(){},async onCommands(){return true;}});
 return {tree,runtime,clip:id=>renderedNodes(tree,node=>node.props['data-editor-instance']===id)[0]};
}

test('timeline filmstrips show only cached native source frames inside each retained range',async context=>{
 const frozen={...source('one',false),frameCount:217},sequence={version:1,id:'range-pictures',name:'Retained pictures',fps:24,width:1920,height:1080,sources:[frozen],tracks:[track('v1','video',0)],instances:[
  instance('late','one','v1',0,{inFrame:120,outFrame:192}),instance('early','one','v1',72,{inFrame:0,outFrame:72}),
  instance('uncached','one','v1',144,{inFrame:120,outFrame:180}),instance('held','one','v1',204,{inFrame:190,outFrame:191,holdFrames:48}),
 ]};
 const f=await visualTimeline(context,sequence,{[frozen.sha256]:['source-26.jpg','source-108.jpg','source-190.jpg']});
 assert.deepEqual(renderedNodes(f.clip('late'),node=>node.type==='img').map(node=>node.props.src),['source-190.jpg'],'a trimmed placement cannot imply earlier source footage is retained');
 assert.deepEqual(renderedNodes(f.clip('early'),node=>node.type==='img').map(node=>node.props.src),['source-26.jpg']);
 assert.equal(renderedNodes(f.clip('uncached'),node=>node.type==='img').length,0,'keep the clip color and caption when no cached picture belongs to the range');
 assert.deepEqual(renderedNodes(f.clip('held'),node=>node.type==='img').map(node=>node.props.src),['source-190.jpg']);
 const {sourceThumbnailFrames}=await f.runtime.load('@/components/editor/use-source-thumbnails');
 assert.deepEqual(sourceThumbnailFrames(217),[26,108,190]);
 for(const row of sequence.instances)for(const image of renderedNodes(f.clip(row.id),node=>node.type==='img')){
  assert.ok(image.props['data-source-frame']>=row.inFrame&&image.props['data-source-frame']<row.outFrame);
 }
});

test('timeline fade drawings omit split curves that have already elapsed',async context=>{
 const initial={version:1,id:'split-fade-picture',name:'Split curves',fps:24,width:1920,height:1080,sources:[source('one',false)],tracks:[track('v1','video',0)],
  instances:[instance('whole','one','v1',0,{inFrame:0,outFrame:96,fadeInFrames:6,fadeOutFrames:12})]};
 const sequence=applyEditSequenceCommand(initial,{kind:'split',instanceId:'whole',atFrame:36,newId:'right'});
 const f=await visualTimeline(context,sequence),fade=(id,side)=>renderedNodes(f.clip(id),node=>node.type==='svg'&&node.props['aria-label']?.startsWith('Fade '+side));
 assert.equal(fade('right','in').length,0,'the right half must not promise a fresh fade after its inherited six-frame curve is elapsed');
 assert.equal(fade('whole','out').length,0,'the left half must not invent a fade that belongs at the original ending');
 assert.equal(fade('whole','in').length,1);assert.equal(fade('right','out').length,1);
});

test('clipped and partial timeline fade lines agree with the exact shared ordinary fade weights',async context=>{
 const sequence={version:1,id:'clipped-fade-pictures',name:'Clipped curves',fps:24,width:1920,height:1080,sources:[source('one',false)],tracks:[track('v1','video',0)],instances:[
  instance('long','one','v1',0,{inFrame:0,outFrame:24,fadeInFrames:48,fadeInOffsetFrames:12,fadeOutFrames:60,fadeOutOffsetFrames:6}),
  instance('remaining','one','v1',24,{inFrame:0,outFrame:24,fadeInFrames:24,fadeInOffsetFrames:18,fadeOutFrames:24,fadeOutOffsetFrames:18}),
 ]};
 const f=await visualTimeline(context,sequence),plan=planEditSequence(sequence);
 function visualWeight(id,side,local){
  const svg=renderedNodes(f.clip(id),node=>node.type==='svg'&&node.props['aria-label']?.startsWith('Fade '+side))[0];
  if(!svg)return 1;
  const line=renderedNodes(svg,node=>node.type==='path'&&node.props.stroke)[0];
  const match=/^M0,([\d.e-]+) L100,([\d.e-]+)$/.exec(line.props.d);assert.ok(match,line.props.d);
  const duration=24,span=svg.props.style.width/70*24,start=side==='in'?0:duration-span;
  if(side==='in'&&local>=span||side==='out'&&local<start)return 1;
  const progress=(local-start)/span,y=Number(match[1])+(Number(match[2])-Number(match[1]))*progress;
  return 1-y/100;
 }
 for(const row of sequence.instances)for(const local of [0,3,5,6,12,21,23]){
  const actual=sampleEditSequence(plan,row.startFrame+local).video.flatMap(track=>track.layers).find(layer=>layer.instanceId===row.id).opacity/row.opacity;
  const depicted=Math.min(visualWeight(row.id,'in',local),visualWeight(row.id,'out',local));
  assert.ok(Math.abs(depicted-actual)<1e-12,`${row.id} local ${local}: drawn ${depicted}, shared sample ${actual}`);
 }
 const remaining=renderedNodes(f.clip('remaining'),node=>node.type==='svg'&&node.props['aria-label']?.startsWith('Fade '));
 assert.ok(remaining.every(svg=>svg.props.style.width===6/24*70),'only the six output frames remaining in each curve occupy fade geometry');
});

test('moving Program video plays continuously without a seek per tick, then holds exact picture and consumes final audio gain once',async context=>{
 const sequence={version:1,id:'play-sequence',name:'Synthetic playback',fps:24,width:1920,height:1080,sources:[source('one')],
  tracks:[track('v1','video',0),track('a1','audio',1,0.5)],instances:[instance('picture','one','v1',0,{holdFrames:12}),instance('sound','one','a1',0,{gain:0.6,fadeInFrames:12})]};
 const f=await fixture(context,sequence,5);
 await clickRendered(renderedButton(f.draw(),'Play sequence'));await f.settle();
 const picture=f.mediaById.get('picture');assert.equal(picture.paused,false);assert.equal(picture.playbackRate,1);
 const seeks=picture.seeks.length;
 picture.advance(1/24);f.mediaById.get('sound').advance(1/24);f.setFrame(6);await f.settle();
 assert.equal(picture.seeks.length,seeks,'a normal native playback tick must not re-seek and starve decoding');
 const soundNode=f.nodes.find(node=>node.element?.id==='sound');assert.ok(soundNode);
 assert.equal(soundNode.gain.value,sampleEditSequence(f.plan,6).audio[0].gain,'the pure sample already includes track, clip, fade and join gain');
 f.setFrame(50);await f.settle();
 assert.equal(picture.paused,true);assert.equal(picture.currentTime,71.5/24,'a terminal hold parks the exact final retained native frame');
 assert.equal(f.mediaById.get('sound').paused,true,'sound cannot continue past Out into the picture hold');
 assert.equal(f.canvas.dataset.presentedFrame,'50');
});

test('actual timeline gestures batch linked picture and sound from their original positions, with independent edits and locked-track refusal',async context=>{
 const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/editor/edit-sequence-timeline']});
 const oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'document',{configurable:true,value:{elementFromPoint:()=>({closest:()=>({dataset:{editorTrack:'v1'}})})}});
 context.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
 context.after(()=>{runtime.dispose();if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else delete globalThis.document;});
 const {EditSequenceTimeline}=await runtime.load('@/components/editor/edit-sequence-timeline');
 let sequence={version:1,id:'gesture-sequence',name:'Gesture cut',fps:24,width:1920,height:1080,sources:[source('one')],tracks:[track('v1','video',0),track('a1','audio',1)],
  instances:[instance('picture','one','v1',0,{linkedId:'same-take'}),instance('sound','one','a1',0,{linkedId:'same-take'})]},preview=null,linkedEdits=true;
 const commits=[];
 const draw=()=>{const visible=(preview??[]).reduce(applyEditSequenceCommand,sequence);return runtime.render(EditSequenceTimeline,{sequence:visible,plan:planEditSequence(visible),frame:0,selectedId:'picture',busy:false,linkedEdits,onLinkedEdits:value=>{linkedEdits=value;},onFrame(){},onSelect(){},onPreview:value=>{preview=value;},onCommands:async commands=>{commits.push(commands);sequence=commands.reduce(applyEditSequenceCommand,sequence);return true;}});};
 const clip=()=>renderedNodes(draw(),node=>node.props['data-editor-instance']==='picture')[0];
 const capture={setPointerCapture(){},hasPointerCapture:()=>true,releasePointerCapture(){}};
 const event=x=>({button:0,pointerId:1,clientX:x,clientY:0,currentTarget:capture,stopPropagation(){}});
 renderedNodes(draw(),node=>node.props['aria-label']==='Snap to cuts playhead and beats')[0].props.onChange({target:{checked:false}});
 /* Free placement and plain trims are the Position tool's (P5: on the picture track Select is magnetic: ripple, roll, rearrange). */
 renderedNodes(draw(),node=>node.type==='button'&&node.props['aria-label']==='Position tool')[0].props.onClick();
 clip().props.onPointerDown(event(0));clip().props.onPointerMove(event(35));clip().props.onPointerMove(event(70));clip().props.onPointerUp(event(70));
 assert.deepEqual(commits[0].map(row=>[row.instanceId,row.startFrame]),[['picture',24],['sound',24]],'repeated preview renders must not compound the linked partner delta');
 const edge=()=>renderedNodes(draw(),node=>node.props['aria-label']==='Trim Out one'&&node.type==='span')[0];
 edge().props.onPointerDown(event(0));edge().props.onPointerMove(event(-35));edge().props.onPointerUp(event(-35));
 assert.deepEqual(commits[1].map(row=>[row.instanceId,row.patch.outFrame]),[['picture',60],['sound',60]]);
 renderedNodes(draw(),node=>node.props['aria-label']==='Link picture and sound edits')[0].props.onChange({target:{checked:false}});
 clip().props.onPointerDown(event(0));clip().props.onPointerMove(event(35));clip().props.onPointerUp(event(35));
 assert.equal(commits[2].length,1);assert.equal(sequence.instances.find(row=>row.id==='sound').startFrame,24);
 linkedEdits=true;sequence={...sequence,tracks:sequence.tracks.map(row=>row.id==='a1'?{...row,locked:true}:row)};
 clip().props.onPointerDown(event(0));clip().props.onPointerMove(event(35));clip().props.onPointerUp(event(35));
 assert.equal(commits.length,3,'a locked linked sound track prevents a picture gesture from changing the group');
});
