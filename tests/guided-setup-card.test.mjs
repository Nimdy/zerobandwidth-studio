import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedText, renderedButton, clickRendered } from './component-runtime.mjs';

test('Guided setup shows the exact planning length and applies only the reviewed proposal',async t=>{
 const h=await componentRuntime();t.after(()=>h.dispose());const {GuidedConversation}=await h.load('@/components/guided/guided-conversation');const used=[];
 for(const [seconds,label]of [[15,'0:15'],[90,'1:30']]){
  const proposal={name:'Acceptance fixture',brief:'A city in rain',castPolicy:'none',targetSeconds:seconds,reading:'A short visual.',question:''};
  const tree=h.render(GuidedConversation,{state:{stages:[],current:'brief'},viewing:{id:'brief',say:[],options:[],replyPlaceholder:'Say it'},turns:[],pendingSetup:{proposal,recovered:false},draft:'',onDraftChange:()=>{},busy:false,onUseSetup:async p=>used.push(p),onReply:async()=>{},onPick:async()=>{}});
  assert.match(renderedText(tree),new RegExp(`Planning length ${label}`),'subminute and fractional-minute lengths must remain precise');
  assert.deepEqual(used,seconds===15?[]:[used[0]],'displaying the proposal does not apply it');await clickRendered(renderedButton(tree,'Use this'));assert.equal(used.at(-1),proposal);
 }
});
