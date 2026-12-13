import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedNodes, renderedText, clickRendered } from './component-runtime.mjs';

async function setup(t, name, globals={}, prefs={}) {
 const restored=[];const values=new Map(Object.entries(prefs));const listeners=new Map();
 const events={addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);}};
 const styles=new Map(); const document={...events,documentElement:{dataset:{},style:{setProperty:(k,v)=>styles.set(k,v),removeProperty:k=>styles.delete(k)}}};
 for(const[key,value]of Object.entries({document,window:{},localStorage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},...globals})){
  const old=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});restored.push(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
 }
 const runtime=await componentRuntime({mountEffects:true,clientModules:[`@/components/${name}`]});
 t.after(()=>{runtime.dispose();for(const reset of restored)reset();});
 const module=await runtime.load(`@/components/${name}`);
 return{runtime,module,values,styles,document:globalThis.document,emit(type,event){for(const fn of listeners.get(type)??[])fn(event);}};
}
const byTitle=(tree,title)=>{const nodes=renderedNodes(tree,n=>n.type==='button'&&n.props.title===title);assert.equal(nodes.length,1,title);return nodes[0];};

test('theme controls apply, persist and reset their actual document appearance',async t=>{
 const h=await setup(t,'theme-switcher');const render=()=>h.runtime.render(h.module.ThemeSwitcher,{});
 render();await h.runtime.flushEffects();await clickRendered(byTitle(render(),'Theme'));render();await h.runtime.flushEffects();
 const midnight=renderedNodes(render(),n=>n.type==='button'&&renderedText(n).includes('Midnight Ocean'))[0];await clickRendered(midnight);
 assert.equal(h.document.documentElement.dataset.theme,'midnight');assert.equal(h.values.get('zb-theme'),'midnight');
 renderedNodes(render(),n=>n.type==='input')[0].props.onChange({target:{value:'#123456'}});
 assert.equal(h.styles.get('--color-bg'),'#123456');assert.equal(h.values.get('zb-custom-bg'),'#123456');
 await clickRendered(renderedNodes(render(),n=>n.type==='button'&&renderedText(n)==='reset')[0]);
 assert.equal(h.styles.has('--color-bg'),false);assert.equal(h.values.has('zb-custom-bg'),false);
 await clickRendered(renderedNodes(render(),n=>n.type==='button'&&renderedText(n).includes('ZeroBandwidth'))[0]);
 assert.equal(h.document.documentElement.dataset.theme,undefined);assert.equal(h.values.get('zb-theme'),'zerobandwidth');
 h.emit('keydown',{key:'Escape'});assert.equal(renderedNodes(render(),n=>n.type==='input').length,0);
});

test('toast dismissal affects only the chosen message and expiry clears the rest',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const h=await setup(t,'toast');const render=()=>h.runtime.render(h.module.ToastHost,{});
 render();await h.runtime.flushEffects();h.module.toast('First failure');h.module.toast('Second result','success');
 const buttons=renderedNodes(render(),n=>n.type==='button');assert.equal(buttons.length,2);await clickRendered(buttons[0]);
 assert.doesNotMatch(renderedText(render()),/First failure/);assert.match(renderedText(render()),/Second result/);
 t.mock.timers.tick(7000);assert.equal(render(),null);
});

test('a thumbnail opens its full picture in the lightbox, named by data-zoom-src (2026-09-15)',async t=>{
 class Picture{constructor(src,alt,zoomSrc){this.src=src;this.alt=alt;this.dataset=zoomSrc?{zoomSrc}:{};}closest(){return this;}getClientRects(){return [this];}}
 const h=await setup(t,'image-lightbox',{HTMLImageElement:Picture});
 const pictures=[new Picture('/view?f=a.png&w=640','A frame','/view?f=a.png'),new Picture('/plain.png','Plain')];h.document.querySelectorAll=()=>pictures;
 const render=()=>h.runtime.render(h.module.ImageLightbox,{});render();await h.runtime.flushEffects();
 h.emit('click',{target:pictures[0],preventDefault(){},stopPropagation(){}});render();await h.runtime.flushEffects();
 const image=()=>renderedNodes(render(),n=>n.type==='img')[0];assert.equal(image().props.src,'/view?f=a.png','the full picture, not the thumbnail');
 await clickRendered(renderedNodes(render(),n=>n.props['aria-label']==='Next image')[0]);assert.equal(image().props.src,'/plain.png','a picture with no full source opens as itself');
});

test('lightbox navigation keeps its opening gallery and original link until dismissal',async t=>{
 class Picture{constructor(src,alt){this.src=src;this.alt=alt;}closest(){return this;}getClientRects(){return [this];}}
 const h=await setup(t,'image-lightbox',{HTMLImageElement:Picture});
 const pictures=[new Picture('/first.png','First'),new Picture('/second.png','Second')];h.document.querySelectorAll=()=>pictures;
 const render=()=>h.runtime.render(h.module.ImageLightbox,{});render();await h.runtime.flushEffects();
 h.emit('click',{target:pictures[0],preventDefault(){},stopPropagation(){}});render();await h.runtime.flushEffects();
 const image=()=>renderedNodes(render(),n=>n.type==='img')[0];assert.equal(image().props.src,'/first.png');
 pictures.splice(0,pictures.length,new Picture('/unrelated.png','New page image'));
 await clickRendered(renderedNodes(render(),n=>n.props['aria-label']==='Next image')[0]);assert.equal(image().props.src,'/second.png');
 h.emit('keydown',{key:'ArrowRight',preventDefault(){}});assert.equal(image().props.src,'/first.png');
 await clickRendered(renderedNodes(render(),n=>n.props['aria-label']==='Previous image')[0]);assert.equal(image().props.src,'/second.png');
 const original=renderedNodes(render(),n=>n.type==='a')[0];assert.equal(original.props.href,'/second.png');let stopped=false;original.props.onClick({stopPropagation(){stopped=true;}});assert.equal(stopped,true);assert.ok(image());
 h.emit('keydown',{key:'Escape',stopPropagation(){}});assert.equal(render(),null);
});

test('the zoom ring holds only pictures on screen, and Escape stops at the zoom (2026-09-29)',async t=>{
 /* A hidden Canvas tab keeps its pictures in the page; a picture with no box on screen is not in the ring. */
 class Picture{constructor(src,alt,shown=true){this.src=src;this.alt=alt;this.shown=shown;}closest(){return this;}getClientRects(){return this.shown?[this]:[];}}
 const h=await setup(t,'image-lightbox',{HTMLImageElement:Picture});
 const pictures=[new Picture('/studio.png','The open studio'),new Picture('/hidden-tab.png','A hidden tab',false)];h.document.querySelectorAll=()=>pictures;
 const render=()=>h.runtime.render(h.module.ImageLightbox,{});render();await h.runtime.flushEffects();
 h.emit('click',{target:pictures[0],preventDefault(){},stopPropagation(){}});render();await h.runtime.flushEffects();
 assert.equal(renderedNodes(render(),n=>n.type==='img')[0].props.src,'/studio.png');
 assert.equal(renderedNodes(render(),n=>n.props['aria-label']==='Next image').length,0,'one picture on screen: no ring to walk');
 let stopped=false;h.emit('keydown',{key:'Escape',stopPropagation(){stopped=true;}});
 assert.equal(stopped,true,'the dialog under the zoom never hears this Escape');assert.equal(render(),null);
});

/* Owner, 2026-12-07, of a Film still in the viewer: "the modal is completely basic AF it should have options in it to do stuff as well". */
test('a Film shot\'s picture walks the film one shot at a time, says its words, and hands its actions back to the page',async t=>{
 class Picture{constructor(src,alt,dataset){this.src=src;this.alt=alt;this.dataset=dataset;}closest(){return this;}getClientRects(){return [this];}}
 const said=[];const window={dispatchEvent(event){said.push([event.type,event.detail]);return true;},addEventListener(){},removeEventListener(){}};
 const h=await setup(t,'image-lightbox',{HTMLImageElement:Picture,window});
 const actions=JSON.stringify([{id:'draw-again',label:'Draw it again · 1 still on the GPU'},{id:'by-hand',label:'Change it by hand'}]);
 const of=(key,title,note,extra={})=>({zoomGroup:'film-stills',zoomKey:key,zoomSrc:`/${key}.png`,zoomTitle:title,zoomNote:note,zoomActions:actions,...extra});
 const tile1=new Picture('/s1-480.png','',of('s1','Shot 1 · Shore','She stands at the rock.')),tile2=new Picture('/s2-480.png','',of('s2','Shot 2 · Path','She walks the path.'));
 const large2=new Picture('/s2-1280.png','Shot 2\'s still',of('s2','Shot 2 · Path','She walks the path.',{zoom:'',receipt:'/runs/r2'}));
 const asked=[];h.document.querySelectorAll=selector=>{asked.push(selector);return [tile1,tile2,large2];};
 const render=()=>h.runtime.render(h.module.ImageLightbox,{});render();await h.runtime.flushEffects();
 h.emit('click',{target:large2,preventDefault(){},stopPropagation(){}});render();await h.runtime.flushEffects();
 assert.deepEqual(asked,['img[data-zoom-group="film-stills"]'],'the ring is the film\'s stills, not every picture on the page');
 const image=()=>renderedNodes(render(),n=>n.type==='img')[0];
 assert.equal(image().props.src,'/s2.png','the shot pressed, at full size');
 assert.match(renderedText(render()),/Shot 2 · Path/);assert.match(renderedText(render()),/She walks the path\./);
 assert.equal(renderedNodes(render(),n=>n.type==='a'&&n.props.href==='/runs/r2').length,1,'how it was made');
 assert.equal(renderedNodes(render(),n=>n.props['aria-label']==='Next image').length,1,'two shots, each once, though three pictures name them');
 await clickRendered(renderedNodes(render(),n=>n.props['aria-label']==='Previous image')[0]);
 assert.equal(image().props.src,'/s1.png');assert.match(renderedText(render()),/Shot 1 · Shore/);
 assert.deepEqual(said,[],'looking writes nothing');
 await clickRendered(renderedNodes(render(),n=>n.props['data-zoom-action']==='draw-again')[0]);
 assert.deepEqual(said,[['zb:zoom-action',{action:'draw-again',key:'s1'}]],'the action, for the shot on screen, said to the page');
 assert.equal(render(),null,'and the viewer closes');
});

async function radio(t,prefs={},behavior={}){
 const audios=[];
 class Audio{
  constructor(){this.events=new Map();this.src='';this.paused=true;this.currentTime=0;this.duration=20;audios.push(this);}
  set volume(v){if(!Number.isFinite(v)||v<0||v>1)throw new RangeError('invalid volume');this.level=v;}get volume(){return this.level;}
  addEventListener(k,fn){this.events.set(k,fn);}play(){if(behavior.play)return behavior.play.call(this);this.paused=false;this.events.get('play')?.();return Promise.resolve();}pause(){this.paused=true;this.events.get('pause')?.();}
 }
 t.mock.method(globalThis,'fetch',async(url,options)=>{assert.equal(url,'/api/radio');assert.equal(options.method??'GET','GET');if(behavior.fetch)return behavior.fetch();return Response.json({tracks:[{title:'First track',url:'/first.mp3'},{title:'Second track',url:'/second.mp3'}]});});
 const h=await setup(t,'radio-player',{Audio},prefs);const render=()=>h.runtime.render(h.module.RadioPlayer,{});render();await h.runtime.flushEffects();render();await h.runtime.flushEffects();
 return{...h,render,audios};
}

test('radio transport, seek and volume operate on local playback without project mutations',async t=>{
 const h=await radio(t);await clickRendered(byTitle(h.render(),'Play'));const audio=h.audios[0];assert.equal(audio.src,'/first.mp3');
 await clickRendered(byTitle(h.render(),'Pause'));assert.equal(audio.paused,true);
 await clickRendered(byTitle(h.render(),'Next'));assert.equal(audio.src,'/second.mp3');
 await clickRendered(byTitle(h.render(),'Previous'));assert.equal(audio.src,'/first.mp3');
 const seek=renderedNodes(h.render(),n=>n.type==='input'&&n.props.step===0.5)[0];seek.props.onChange({target:{value:'7.5'}});assert.equal(audio.currentTime,7.5);
 const volume=renderedNodes(h.render(),n=>n.props.title==='Volume')[0];volume.props.onChange({target:{value:'0.3'}});h.render();await h.runtime.flushEffects();assert.equal(audio.volume,0.3);assert.equal(h.values.get('zb-radio-volume'),'0.3');
 await clickRendered(byTitle(h.render(),'Shuffle'));h.render();await h.runtime.flushEffects();assert.equal(h.values.get('zb-radio-shuffle'),'1');
 audio.events.get('ended')();assert.equal(audio.src,'/second.mp3');
 await clickRendered(byTitle(h.render(),'Open the deck'));assert.match(renderedText(h.render()),/ZeroBandwidth Radio/);
 await clickRendered(byTitle(h.render(),'Collapse the deck'));assert.doesNotMatch(renderedText(h.render()),/ZeroBandwidth Radio/);
});

test('a malformed saved radio volume cannot crash the shared footer on Play',async t=>{
 const h=await radio(t,{'zb-radio-volume':'broken'});await clickRendered(byTitle(h.render(),'Play'));assert.equal(h.audios[0].volume,0.85);
});

test('radio local file picker previews a blob and releases it without uploading the file',async t=>{
 const h=await radio(t);const revoked=[];
 t.mock.method(URL,'createObjectURL',file=>{assert.equal(file.name,'personal.wav');return 'blob:personal';});
 t.mock.method(URL,'revokeObjectURL',url=>revoked.push(url));
 let opened=0;const input=renderedNodes(h.render(),n=>n.type==='input'&&n.props.type==='file')[0];input.props.ref.current={click(){opened++;}};
 await clickRendered(byTitle(h.render(),'Load local audio'));assert.equal(opened,1);
 const event={target:{files:[new File(['audio'],'personal.wav')],value:'chosen'}};input.props.onChange(event);
 assert.equal(event.target.value,'');assert.equal(h.audios[0].src,'blob:personal');assert.match(renderedText(h.render()),/personal · local/);
 await clickRendered(byTitle(h.render(),'Open the deck'));
 await clickRendered(renderedNodes(h.render(),n=>n.type==='button'&&renderedText(n).trim()==='Second track')[0]);assert.equal(h.audios[0].src,'/second.mp3');
 h.runtime.dispose();assert.deepEqual(revoked,['blob:personal']);assert.equal(h.audios[0].paused,true);
});

test('shared field primitives forward the owning control value, disabled state and event without submitting',async t=>{
 const h=await setup(t,'ui/primitives');const changes=[];
 for(const [Component,type]of [[h.module.TextInput,'input'],[h.module.Textarea,'textarea'],[h.module.Select,'select']]){
  const tree=h.runtime.render(Component,{value:'saved',disabled:true,onChange:e=>changes.push(e.target.value)});
  assert.equal(tree.type,type);assert.equal(tree.props.value,'saved');assert.equal(tree.props.disabled,true);
  tree.props.onChange({target:{value:type}});
 }
 assert.deepEqual(changes,['input','textarea','select']);
 const toggle=h.runtime.render(h.module.Toggle,{checked:true,onChange:v=>changes.push(v)});assert.equal(toggle.props.type,'button');assert.equal(toggle.props['aria-checked'],true);await clickRendered(toggle);assert.equal(changes.at(-1),false);
 const button=h.runtime.render(h.module.Button,{});assert.equal(button.props.type,'button','a craft action never submits an enclosing form by default');
});

test('radio catalog failure stays visible while local audio works and a deliberate retry restores the shelf',async t=>{
 let reads=0;
 const h=await radio(t,{}, {fetch:()=>++reads===1?Response.json({tracks:[]},{status:503}):Response.json({tracks:[{title:'Recovered shelf track',url:'/recovered.mp3'}]})});
 assert.match(renderedText(h.render()),/Radio tracks could not be read/);
 t.mock.method(URL,'createObjectURL',()=> 'blob:personal');t.mock.method(URL,'revokeObjectURL',()=>{});
 const input=renderedNodes(h.render(),n=>n.type==='input'&&n.props.type==='file')[0];
 input.props.onChange({target:{files:[new File(['audio'],'personal.wav')],value:'chosen'}});
 assert.equal(h.audios[0].src,'blob:personal');assert.match(renderedText(h.render()),/personal · local/);
 await clickRendered(byTitle(h.render(),'Retry radio library'));h.render();await h.runtime.flushEffects();h.render();await h.runtime.flushEffects();
 assert.equal(reads,2);assert.doesNotMatch(renderedText(h.render()),/Radio tracks could not be read/);
 await clickRendered(byTitle(h.render(),'Open the deck'));assert.match(renderedText(h.render()),/Recovered shelf track/);assert.match(renderedText(h.render()),/personal · local/);
});

test('radio playback rejection is shown and Retry playback repeats the current source without a project write',async t=>{
 let plays=0;
 const h=await radio(t,{}, {play(){if(++plays===1)return Promise.reject(new Error('decoder refused'));this.paused=false;this.events.get('play')?.();return Promise.resolve();}});
 await clickRendered(byTitle(h.render(),'Play'));await h.runtime.flushEffects();
 assert.match(renderedText(h.render()),/Could not play this audio/);assert.equal(h.audios[0].src,'/first.mp3');
 await clickRendered(byTitle(h.render(),'Retry playback'));await h.runtime.flushEffects();
 assert.equal(plays,2);assert.equal(h.audios[0].src,'/first.mp3');assert.equal(h.audios[0].paused,false);
 assert.doesNotMatch(renderedText(h.render()),/Could not play this audio/);
});

test('a rejected old radio play attempt cannot overwrite the newly playing track',async t=>{
 let rejectOld,plays=0;
 const h=await radio(t,{}, {play(){if(++plays===1)return new Promise((resolve,reject)=>{rejectOld=reject;});this.paused=false;this.events.get('play')?.();return Promise.resolve();}});
 await clickRendered(byTitle(h.render(),'Play'));
 await clickRendered(byTitle(h.render(),'Next'));
 rejectOld(new Error('previous decoder cancelled'));await h.runtime.flushEffects();
 assert.equal(h.audios[0].src,'/second.mp3');assert.equal(h.audios[0].paused,false);
 assert.doesNotMatch(renderedText(h.render()),/Could not play this audio/);
});

test('a rejected earlier play of the same radio source cannot overwrite a successful retry',async t=>{
 let rejectOld,plays=0;
 const h=await radio(t,{}, {play(){if(++plays===1)return new Promise((resolve,reject)=>{rejectOld=reject;});this.paused=false;this.events.get('play')?.();return Promise.resolve();}});
 await clickRendered(byTitle(h.render(),'Play'));
 await clickRendered(byTitle(h.render(),'Play'));
 rejectOld(new Error('superseded attempt'));await h.runtime.flushEffects();
 assert.equal(plays,2);assert.equal(h.audios[0].src,'/first.mp3');
 assert.doesNotMatch(renderedText(h.render()),/Could not play this audio/);
});
