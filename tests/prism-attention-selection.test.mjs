import {test} from 'node:test';
import assert from 'node:assert/strict';
const {parseAttentionSelection,parseAttentionSpans,parseAttentionRows}=await import('@/lib/lab/prism-attention-selection');
const {parseLabAttentionSelections,attentionStage2CallbackMax}=await import('@/lib/lab/lab-attention-slots');
const {LTX25_LAB_STAGE2_LADDERS}=await import('@/lib/comfy/ltx25-lab-packages');
const prompt='😀 zero\r\nzero';
const spans=' [ {"text":"zero", "startUtf16":9,"endUtf16":13} ] ';
const guider={block_index:47,callback_index:2,query_rows_json:'[7,0,131071]'};
test('attention selection resolves the requested repeated occurrence with exact astral/CRLF text',()=>{
 assert.deepEqual(parseAttentionSelection(prompt,spans,guider),{spans:[{text:'zero',startUtf16:9,endUtf16:13}],blockIndex:47,callbackIndex:2,queryRows:[7,0,131071]});
 assert.equal(spans,' [ {"text":"zero", "startUtf16":9,"endUtf16":13} ] ');
 assert.deepEqual(parseAttentionSpans(prompt,JSON.stringify([{text:'😀',startUtf16:0,endUtf16:2}])),[{text:'😀',startUtf16:0,endUtf16:2}]);
});
test('attention spans reject changed prompt, split surrogate, extras, duplicate keys/spans and oversize input',()=>{
 for(const [p,s] of [[prompt+'x',spans.replace('"zero"','"zerox"')],['q'+prompt,spans],[prompt,JSON.stringify([{text:'\ud83d',startUtf16:0,endUtf16:1}])],[prompt,'[{"text":"zero","startUtf16":9,"endUtf16":13,"other":1}]'],[prompt,'[{"text":"wrong","text":"zero","startUtf16":9,"endUtf16":13}]'],[prompt,JSON.stringify(Array(2).fill({text:'zero',startUtf16:9,endUtf16:13}))],[prompt,' '.repeat(16385)],[prompt,'[]'],[prompt,'null']]) assert.throws(()=>parseAttentionSpans(p,s));
});
test('attention sparse rows reject empty, duplicates, fractional, negative and beyond cap without truncation',()=>{
 for(const s of ['[]','[0,0]','[0.5]','[-1]','[131072]','null','{}',JSON.stringify(Array.from({length:9},(_,i)=>i)),' '.repeat(4097)]) assert.throws(()=>parseAttentionRows(s));
 assert.deepEqual(parseAttentionRows('[0,1,2,3,4,5,6,7]'),[0,1,2,3,4,5,6,7]);
});
test('structural limits preserve historical63/31 but production selection narrows block and ladder callbacks',()=>{
 assert.equal(parseAttentionSelection(prompt,spans,{...guider,block_index:63,callback_index:31}).blockIndex,63);
 const v={attentionSpans:spans,attentionStage1Block:47,attentionStage1Callback:7,attentionStage1Rows:'[0]',attentionStage2Block:47,attentionStage2Callback:2,attentionStage2Rows:'[1]',stage2Ladder:LTX25_LAB_STAGE2_LADDERS[0].sigmas};
 assert.equal(parseLabAttentionSelections(prompt,v).stage2.callbackIndex,2);
 for(const patch of [{attentionStage1Block:48},{attentionStage1Callback:8},{attentionStage2Callback:3},{stage2Ladder:LTX25_LAB_STAGE2_LADDERS[2].sigmas}]) assert.throws(()=>parseLabAttentionSelections(prompt,{...v,...patch}));
 for(const id of Object.keys(v).filter(k=>k.startsWith('attention'))) {const missing={...v};delete missing[id];assert.throws(()=>parseLabAttentionSelections(prompt,missing));}
 assert.equal(attentionStage2CallbackMax(LTX25_LAB_STAGE2_LADDERS[2].sigmas),1);
 assert.equal(parseLabAttentionSelections(prompt,{...v,stage2Ladder:LTX25_LAB_STAGE2_LADDERS[2].sigmas,attentionStage2Callback:1}).stage2.callbackIndex,1);
});

test('selection refuses ill-formed UTF16 anywhere in the prompt without rewriting it',()=>{
 for(const prompt of ['\ud800','\udfff','a\ud800b','a\udfffb','probe \ud800']){
  const text=prompt.startsWith('probe')?'probe':prompt,endUtf16=text.length;
  assert.throws(()=>parseAttentionSpans(prompt,JSON.stringify([{text,startUtf16:0,endUtf16}])),/unpaired UTF-16/);
 }
 assert.deepEqual(parseAttentionSpans('a😀b','[{"text":"😀","startUtf16":1,"endUtf16":3}]'),[{text:'😀',startUtf16:1,endUtf16:3}]);
});
