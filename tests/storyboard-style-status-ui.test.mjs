import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedText, renderedNodes } from './component-runtime.mjs';

test('Workshop recognizes the saved style tags that Guided locks', async t => {
  const h = await componentRuntime({clientModules:['@/components/storyboard/storyboard-style-contract-editor']});
  t.after(() => h.dispose());
  const {StoryboardStyleContractEditor} = await h.load('@/components/storyboard/storyboard-style-contract-editor');
  const empty = {version:3,world:'',staging:'',light:'',filmLook:'',tags:'',styleTags:'',finish:'unset'};
  const board = {version:1,id:'board',title:'Test',panels:[],sketchFidelity:'drawn',sketchMedium:'graphite'};
  const render = extra => h.render(StoryboardStyleContractEditor,{projectId:'project',board:{...board,...extra},disabled:false,onSaved:()=>{}});
  const label = extra => renderedText(renderedNodes(render(extra), node => node.type === 'button' && /Board style/.test(renderedText(node)))[0]).replace(/\s+/g, ' ');
  assert.match(label({styleContract:empty}), /not set/);
  assert.match(label({styleContract:{...empty,tags:'Tech Noir'},styleConfirmedCandidate:'Tech Noir'}), /Tech Noir/);
  assert.doesNotMatch(label({styleContract:{...empty,styleTags:'dramatic shadows'}}), /not set/);
  assert.match(label({styleContract:{...empty,world:'An empty rainy street'}}), /1 of 4 set/);
});
