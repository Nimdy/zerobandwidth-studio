import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedNodes } from './component-runtime.mjs';

async function setup(t) {
  const listeners = new Set(); const focused=[]; const restore=[];
  const origin={focus(){ focused.push('origin'); document.activeElement=origin; }, isConnected:true};
  for (const [key,value] of Object.entries({
    document:{body:{style:{overflow:'auto'}},activeElement:origin},
    window:{addEventListener(type,fn){if(type==='keydown')listeners.add(fn);},removeEventListener(type,fn){listeners.delete(fn);}},
    requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},
  })) {
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
    restore.push(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
  }
  t.mock.timers.enable({apis:['setTimeout']});
  const runtime=await componentRuntime({mountEffects:true,clientModules:['@/components/ui/overlay']});
  t.after(()=>{runtime.dispose();for(const reset of restore)reset();});
  const {Modal}=await runtime.load('@/components/ui/overlay');
  const panels=new Map();const panelRefs=new Map();
  function Group({modals}){return modals.map(m=>({type:Modal,key:m.id,props:{...m,children:m.id}}));}
  const render=modals=>{
    const tree=runtime.render(Group,{modals});
    for(const node of renderedNodes(tree,n=>n.props.ref)) {
      const id=node.props.children;
      if(!panels.has(id)){
        const focusable={focus(){focused.push(id);document.activeElement=focusable;},isConnected:true,offsetParent:{}};
        panels.set(id,{querySelector:()=>focusable,querySelectorAll:()=>[focusable],contains:el=>el===focusable});
      }
      node.props.ref.current=panels.get(id);
      panelRefs.set(id,node.props.ref);
    }
    return tree;
  };
  return {runtime,render,focused,detach(id){
    // React detaches host refs and DOM before passive unmount cleanup.
    panelRefs.get(id).current=null;
    panels.get(id).querySelector().isConnected=false;
  },key(key){for(const listener of [...listeners])listener({key,preventDefault(){}});}};
}

test('modal edits preserve focus while Escape invokes the latest close callback',async t=>{
  const h=await setup(t);const closed=[];
  h.render([{id:'editor',open:true,onClose:()=>closed.push('old')}]);await h.runtime.flushEffects();
  assert.deepEqual(h.focused,['editor']);
  h.render([{id:'editor',open:true,onClose:()=>closed.push('latest')}]);await h.runtime.flushEffects();
  assert.deepEqual(h.focused,['editor'],'typing must not refocus the first field');
  h.key('Escape');assert.deepEqual(closed,['latest']);
});

test('nested modal Escape belongs to the top dialog and scroll stays locked until all close',async t=>{
  const h=await setup(t);const closed=[];
  const base={id:'editor',open:true,onClose:()=>closed.push('editor')};
  const top={id:'confirm',open:true,onClose:()=>closed.push('confirm')};
  h.render([base]);await h.runtime.flushEffects();
  h.render([base,top]);await h.runtime.flushEffects();
  h.key('Escape');assert.deepEqual(closed,['confirm']);
  // Unmounting an underlying screen while a confirmation remains must not unlock it.
  h.render([top]);await h.runtime.flushEffects();
  assert.equal(document.body.style.overflow,'hidden');
  h.render([]);await h.runtime.flushEffects();
  assert.equal(document.body.style.overflow,'auto');
});

test('closing a modal returns focus to its opening control',async t=>{
  const h=await setup(t);
  h.render([{id:'editor',open:true,onClose:()=>{}}]);await h.runtime.flushEffects();
  h.render([]);await h.runtime.flushEffects();
  assert.deepEqual(h.focused,['editor','origin']);
});

test('a removed parent transfers its return target after React has detached the panel ref',async t=>{
  const h=await setup(t);
  const parent={id:'editor',open:true,onClose:()=>{}};
  const confirm={id:'confirm',open:true,onClose:()=>{}};
  h.render([parent]);await h.runtime.flushEffects();
  h.render([parent,confirm]);await h.runtime.flushEffects();
  h.detach('editor');
  h.render([confirm]);await h.runtime.flushEffects();
  assert.equal(document.body.style.overflow,'hidden');
  h.detach('confirm');
  h.render([]);await h.runtime.flushEffects();
  assert.deepEqual(h.focused,['editor','confirm','origin']);
  assert.equal(document.body.style.overflow,'auto');
});

test('only the top open backdrop dismisses and interior clicks stay inside its dialog',async t=>{
 const h=await setup(t),closed=[];
 const modals=[{id:'editor',open:true,onClose:()=>closed.push('editor')},{id:'confirm',open:true,onClose:()=>closed.push('confirm')}];
 let tree=h.render(modals);await h.runtime.flushEffects();
 const dialogs=renderedNodes(tree,n=>n.props.role==='dialog');
 dialogs[0].props.onClick();assert.deepEqual(closed,[]);
 dialogs[1].props.onClick();assert.deepEqual(closed,['confirm']);
 let stopped=false;renderedNodes(tree,n=>n.props.ref)[1].props.onClick({stopPropagation(){stopped=true;}});assert.equal(stopped,true);
 tree=h.render([modals[0],{...modals[1],open:false}]);await h.runtime.flushEffects();
 renderedNodes(tree,n=>n.props.role==='dialog')[1].props.onClick();h.key('Escape');assert.deepEqual(closed,['confirm'],'exit animation cannot dismiss either another dialog or itself again');
});
