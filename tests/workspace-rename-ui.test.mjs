import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedNodes, renderedText } from './component-runtime.mjs';
import { mkProject } from './helpers.mjs';

async function setup(t) {
 const h=await componentRuntime();t.after(()=>h.dispose());
 const {ProjectWorkspace}=await h.load('@/components/project-workspace');
 const p=mkProject([],{name:'Original'});
 const render=()=>h.render(ProjectWorkspace,{initialProject:p,ltxWorkflowPackages:{}});
 renderedNodes(render(),n=>n.type==='h1')[0].props.onClick();
 const field=()=>renderedNodes(render(),n=>n.type==='input'&&n.props.defaultValue==='Original')[0];
 return {h,p,render,field};
}

test('project rename keeps its draft and exposes a refused save in either face before retry',async t=>{
 let calls=0;
 const h=await setup(t);
 t.mock.method(globalThis,'fetch',async()=>++calls===1?Response.json({error:'Rename refused'},{status:409}):Response.json({project:{...h.p,name:'Reviewed name'}}));
 await assert.doesNotReject(()=>h.field().props.onKeyDown({key:'Enter',currentTarget:{value:'Reviewed name'}}));
 assert.match(renderedText(h.render()),/Rename refused/);
 assert.ok(h.field(),'failed rename retains the mounted input and its unsaved DOM value');
 await h.field().props.onKeyDown({key:'Enter',currentTarget:{value:'Reviewed name'}});
 assert.equal(calls,2);assert.match(renderedText(h.render()),/Reviewed name/);assert.doesNotMatch(renderedText(h.render()),/Rename refused/);
});

test('project rename owns one request while Enter, blur and Escape repeat',async t=>{
 const h=await setup(t);let finish;let calls=0;
 t.mock.method(globalThis,'fetch',()=>{calls++;return new Promise(resolve=>finish=resolve);});
 const field=h.field();const first=field.props.onKeyDown({key:'Enter',currentTarget:{value:'Reviewed name'}});
 const duplicate=field.props.onKeyDown({key:'Enter',currentTarget:{value:'Another name'}});
 field.props.onBlur();await field.props.onKeyDown({key:'Escape'});
 assert.equal(calls,1);await duplicate;assert.ok(h.field());assert.equal(h.field().props.disabled,true);
 finish(Response.json({project:{...h.p,name:'Reviewed name'}}));await first;
 assert.match(renderedText(h.render()),/Reviewed name/);
});
