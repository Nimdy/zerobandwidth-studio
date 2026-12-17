import assert from 'node:assert/strict';
import { test } from 'node:test';
import { studioCapability } from '../lib/studio/kernel/capability.ts';
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from './component-runtime.mjs';

async function setup(t,effects=false){
 const runtime=await componentRuntime({mountEffects:effects,clientModules:['@/components/studio/new-piece']});
 t.after(()=>runtime.dispose());
 const {NewPiece}=await runtime.load('@/components/studio/new-piece');
 const render=()=>runtime.render(NewPiece,{capability:studioCapability()});
 const names=()=>renderedNodes(render(),n=>n.type==='input'&&n.props.placeholder==='The Long Way Down');
 names()[0].props.onChange({target:{value:'Disposable intake test'}});
 const start=()=>renderedNodes(render(),n=>n.type==='button'&&n.props.title?.startsWith('Creates the piece'))[0];
 return{runtime,render,names,start};
}

test('keyboard and button creation share one in-flight project request across intake tabs',async t=>{
 const calls=[];let finish;
 t.mock.method(globalThis,'fetch',(url,options)=>{calls.push({url,options});return new Promise(resolve=>{finish=resolve;});});
 const h=await setup(t);const names=h.names();const button=h.start();
 names[0].props.onKeyDown({key:'Enter'});
 names[0].props.onKeyDown({key:'Enter'});
 button.props.onClick();
 names[1].props.onKeyDown({key:'Enter'});
 assert.equal(calls.length,1,'Enter and a stale click must not create duplicate projects');
 assert.equal(calls[0].url,'/api/projects');assert.equal(calls[0].options.method,'POST');
 assert.equal(JSON.parse(calls[0].options.body).name,'Disposable intake test');
 finish(Response.json({project:{id:'created'}}));await h.runtime.flushEffects();
 assert.deepEqual(h.runtime.navigation,[{method:'push',args:['/projects/created']}]);
 names[0].props.onKeyDown({key:'Enter'});assert.equal(calls.length,1,'successful navigation keeps the latch closed');
});

test('a failed project creation shows its route error and allows a deliberate retry',async t=>{
 let count=0;
 t.mock.method(globalThis,'fetch',async()=>++count===1?Response.json({error:'Create was refused'},{status:409}):Response.json({project:{id:'retried'}}));
 const h=await setup(t);
 await clickRendered(h.start());
 assert.match(renderedText(h.render()),/Create was refused/);assert.equal(count,1);
 await clickRendered(h.start());
 assert.equal(count,2);assert.equal(h.runtime.navigation[0].args[0],'/projects/retried');
});

test('unavailable character inventory is reported as unknown rather than an empty library',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({error:'Library temporarily unavailable'},{status:503}));
 const h=await setup(t,true);await h.runtime.flushEffects();
 assert.match(renderedText(h.render()),/Could not read the character library/);
 assert.doesNotMatch(renderedText(h.render()),/Your character library is empty/);
 assert.equal(h.start().props.disabled,false,'inventory failure does not block project creation');
});

/* Start with the Director, for someone new (owner, 2026-11-16: "still leaving users guessing"). */
test('the idea typed under "What is it about?" is posted verbatim as the brief, and an empty one sends none',async t=>{
 const bodies=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{if(options?.method==='POST')bodies.push(JSON.parse(options.body));return Response.json({project:{id:'created'}});});
 const h=await setup(t);
 const idea=()=>renderedNodes(h.render(),n=>n.type==='textarea'&&n.props['aria-labelledby']==='piece-step-idea')[0];
 idea().props.onChange({target:{value:'  Bandwidth descends into the Matrix Underworld and finds an artifact.  '}});
 await clickRendered(h.start());
 assert.equal(bodies[0].brief,'Bandwidth descends into the Matrix Underworld and finds an artifact.');
 const empty=await setup(t);
 await clickRendered(empty.start());
 assert.equal('brief' in bodies[1],false,'no idea, no brief: the Director asks inside the piece');
});

test('"What happens next" walks the workspace\'s own seven stages in order, and the music video card says it needs a song',async t=>{
 const {ARTIST_STAGES}=await import('../lib/projects/artist-workspace-stage.ts');
 t.mock.method(globalThis,'fetch',async()=>Response.json({characters:[]}));
 const h=await setup(t);
 const aside=renderedNodes(h.render(),n=>n.type==='aside'&&n.props['aria-labelledby']==='piece-next')[0];
 const steps=renderedNodes(aside,n=>n.type==='li').map(li=>renderedNodes(li,n=>n.type==='span'&&/font-semibold text-fg/.test(n.props.className??''))[0]).map(span=>renderedText(span).trim());
 assert.deepEqual(steps,[...ARTIST_STAGES]);
 const video=renderedNodes(h.render(),n=>n.type==='button'&&n.props['data-piece-kind']==='music-video')[0];
 assert.match(renderedText(video).replace(/\s+/g,' '),/Needs · A song/);
 const film=renderedNodes(h.render(),n=>n.type==='button'&&n.props['data-piece-kind']==='film')[0];
 assert.doesNotMatch(renderedText(film),/Needs ·/);
});

/* Start a piece, as the start of something (owner, 2026-11-16): the kind is a visual pick and the name and idea are its hero. */
test('picking a kind is one press on its card: the card is chosen, the canvas takes its words, and the post carries it',async t=>{
 const bodies=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{if(options?.method==='POST')bodies.push(JSON.parse(options.body));return Response.json({project:{id:'created'}});});
 const h=await setup(t);
 const card=id=>renderedNodes(h.render(),n=>n.type==='button'&&n.props['data-piece-kind']===id)[0];
 const canvas=()=>renderedNodes(h.render(),n=>n.props['data-piece-canvas'])[0];
 assert.equal(card('film').props['aria-pressed'],true,'Film is the starting pick');
 assert.equal(canvas().props['data-piece-canvas'],'film');
 await clickRendered(card('music-video'));
 assert.equal(card('music-video').props['aria-pressed'],true);
 assert.equal(card('film').props['aria-pressed'],false);
 assert.equal(canvas().props['data-piece-canvas'],'music-video');
 assert.match(renderedText(canvas()).replace(/\s+/g,' '),/A new music video/);
 const idea=renderedNodes(h.render(),n=>n.type==='textarea'&&n.props['aria-labelledby']==='piece-step-idea')[0];
 assert.match(idea.props.placeholder,/cut to the beat/,"the idea box speaks the kind's language");
 const name=renderedNodes(h.render(),n=>n.type==='input'&&n.props['aria-labelledby']==='piece-step-name')[0];
 name.props.onChange({target:{value:'Night Drive'}});
 await clickRendered(h.start());
 assert.equal(bodies[0].kind,'music-video','the chosen kind is the kind created');
 assert.equal(bodies[0].name,'Night Drive');
});

/* The size a film is made at, said where it starts (owner, 2026-12-16: "I didn't see a size in which people are wanting their film"). */
test('the first page says the size every shot renders at and the size the film exports at',async t=>{
 const h=await setup(t);
 const {LTX_RENDER_BUDGETS,LTX_DEFAULT_RENDER_BUDGET_ID}=await import('../lib/projects/ltx-render-budget.ts');
 const {EDIT_ASPECTS}=await import('../lib/projects/edit-export.ts');
 const line=renderedText(renderedNodes(h.render(),n=>n.props['data-new-piece-size']!==undefined)[0]);
 const wide=EDIT_ASPECTS.find(row=>row.id==='16:9');
 assert.ok(line.includes(LTX_RENDER_BUDGETS[LTX_DEFAULT_RENDER_BUDGET_ID].example),line);
 assert.ok(line.includes(`${wide.width} x ${wide.height}`),line);
});
