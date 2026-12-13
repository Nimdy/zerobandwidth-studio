import {test} from 'node:test';
import assert from 'node:assert/strict';
const critic=await import('@/lib/qa/vlm-critic');
const source={id:'story-1',kind:'story',sourcePath:'project.treatment',text:'The lantern light reaches the water.',sha256:'a'.repeat(64),shotId:null,runId:null};
const context={kind:'requirements',sources:[source],shotIds:['shot-1'],requirements:[],frames:[]};
const requirement={sourceId:'story-1',quote:source.text,feature:'Deliver the light reaching water.',category:'story-beat',shotIds:[]};
const parse=(raw,ctx=context)=>critic.parseDirectorQualityVlmResponse(JSON.stringify(raw),ctx);

test('structured quality requirements retain exact authoritative quotes and refuse invented source text',()=>{
  assert.equal(typeof critic.parseDirectorQualityVlmResponse,'function');
  assert.deepEqual(parse({requirements:[requirement],findings:[]}).requirements,[requirement]);
  for(const changed of [{...requirement,sourceId:'unknown'}, {...requirement,quote:'A new invented ending.'}, {...requirement,shotIds:['foreign-shot']}, {...requirement,category:'score'}]){
    assert.throws(()=>parse({requirements:[changed],findings:[]}),/source|quote|shot|category/i);
  }
});

test('quality findings cannot manufacture timecodes, accept an overall score or assert defects without bound evidence',()=>{
  const req={...requirement,id:'requirement-1'}, frame={id:'frame-1',shotId:'shot-1',runId:'run-1',sourceFrame:24,sourceSeconds:1};
  const ctx={...context,kind:'shot',requirements:[req],frames:[frame]};
  const finding={requirementIds:['requirement-1'],classification:'rendering-defect',observed:'The sampled water remains dark.',confidence:'medium',evidenceFrameIds:['frame-1'],limitations:['Only sampled frames were inspected.'],correction:{kind:'motion',proposalOnly:true,text:'Review a motion proposal that actually delivers the accepted light movement.'}};
  assert.equal(parse({requirements:[],findings:[finding]},ctx).findings[0].evidenceFrameIds[0],'frame-1');
  for(const changed of [{...finding,evidenceFrameIds:['frame-at-invented-time']},{...finding,requirementIds:['fake']},{...finding,evidenceFrameIds:[]},{...finding,correction:{...finding.correction,proposalOnly:false}},{...finding,timecode:10}]){
    assert.throws(()=>parse({requirements:[],findings:[changed]},ctx),/evidence|requirement|proposal|field/i);
  }
  assert.throws(()=>parse({requirements:[],findings:[],score:10},ctx),/field|score/i);
});

test('coverage gaps cite story requirements but cannot be confused with rendering failures',()=>{
  const ctx={...context,kind:'coverage',requirements:[{...requirement,id:'requirement-1'}]};
  const f={requirementIds:['requirement-1'],classification:'authored-coverage-gap',observed:'No authored Shot depicts the light reaching water.',confidence:'high',evidenceFrameIds:[],limitations:['This compares the authored sequence; footage is not required to establish absent coverage.'],correction:{kind:'board',proposalOnly:true,text:'Propose a closing Board panel that depicts the missing beat.'}};
  assert.equal(parse({requirements:[],findings:[f]},ctx).findings[0].classification,'authored-coverage-gap');
  assert.throws(()=>parse({requirements:[],findings:[{...f,classification:'rendering-defect'}]},ctx),/evidence|coverage/i);
});

test('image requirements bind an actual approved reference without pretending the image supplied a textual quotation',()=>{
  const ref={...source,id:'reference-1',kind:'reference',text:'Approved character source',ref:{filename:'source.png',subfolder:'',type:'output'}};
  const ctx={...context,sources:[ref]};
  const r={...requirement,sourceId:ref.id,quote:null,category:'nonhuman-form',feature:'Preserve the approved visible mechanical silhouette.'};
  assert.equal(parse({requirements:[r],findings:[]},ctx).requirements[0].quote,null);
  assert.throws(()=>parse({requirements:[{...r,quote:'Invented verbal anatomy'}],findings:[]},ctx),/quote|reference/i);
});

test('the installed 8k critic budget reserves image patches, text, output and template space explicitly',()=>{
 const eight=Array.from({length:8},()=>({width:448,height:448}));
 const budget=critic.directorQualityVlmTextBudget('shot',eight);
 assert.ok(budget>1000&&budget<6000);
 assert.ok(critic.directorQualityVlmTextBudget('coverage',[])>=budget);
});


test('quality generation constrains the actual invalid ending-payoff category without rewriting the refused response',async t=>{
 const raw=JSON.stringify({requirements:[{...requirement,category:'ending-payoff'}],findings:[]});
 assert.throws(()=>critic.parseDirectorQualityVlmResponse(raw,context),/category/);
 let requests=0;
 t.mock.method(globalThis,'fetch',async(_url,init)=>{
  requests++;const body=JSON.parse(init.body);
  assert.equal(body.response_format.type,'json_object');
  const schema=body.response_format.schema;assert.ok(schema,'actual VLM request must bind the generation schema');
  assert.deepEqual(schema.properties.requirements.items.properties.category.enum,['story-beat','identity','wardrobe','nonhuman-form','action','environment','framing','continuity']);
  assert.equal(schema.properties.requirements.items.properties.category.enum.includes('ending-payoff'),false);
  assert.deepEqual(schema.properties.requirements.items.properties.sourceId.enum,['story-1']);
  assert.equal(schema.additionalProperties,false);
  return new Response(JSON.stringify({model:'synthetic-existing-critic',usage:{prompt_tokens:1200,completion_tokens:400,total_tokens:1600},choices:[{finish_reason:'stop',message:{content:raw}}]}),{status:200,headers:{'content-type':'application/json'}});
 });
 await assert.rejects(critic.reviewDirectorQualityEvidence({...context,text:'Read the exact supplied authoritative source.',images:[]}),error=>/category/.test(error.message)&&error.rawResponse===raw&&error.model==='synthetic-existing-critic'&&error.tokenUsage.totalTokens===1600&&error.estimatedInputTokens>0);
 assert.equal(requests,1,'invalid structured output is refused without a correction completion');
});


test('a length-truncated completion preserves its exact raw response and actual model/token provenance without a repair',async t=>{
 const raw='{"requirements":[],"findings":[{"observed":"'+ 'The reference owns environment only. '.repeat(80);
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response(JSON.stringify({model:'synthetic-existing-critic',usage:{prompt_tokens:6100,completion_tokens:1800,total_tokens:7900},choices:[{finish_reason:'length',message:{content:raw}}]}),{status:200,headers:{'content-type':'application/json'}});});
 await assert.rejects(critic.reviewDirectorQualityEvidence({...context,text:'Inspect the supplied evidence.',images:[]}),error=>/truncated/.test(error.message)&&error.rawResponse===raw&&error.model==='synthetic-existing-critic'&&error.tokenUsage.promptTokens===6100&&error.tokenUsage.completionTokens===1800&&error.estimatedInputTokens>0);
 assert.equal(calls,1);
});


test('zero-image coverage uses the actual 8k allowance instead of an artificial 6000-character cutoff',async t=>{
 const text='x'.repeat(7000);assert.ok(Buffer.byteLength(text)<critic.directorQualityVlmTextBudget('coverage',[]));let calls=0;
 t.mock.method(globalThis,'fetch',async(_url,init)=>{calls++;const request=JSON.parse(init.body);assert.equal(request.max_tokens,1800);assert.equal(request.messages[1].content[0].text,text);return new Response(JSON.stringify({model:'synthetic-existing-critic',choices:[{finish_reason:'stop',message:{content:'{"requirements":[],"findings":[]}'}}]}),{status:200,headers:{'content-type':'application/json'}});});
 const result=await critic.reviewDirectorQualityEvidence({...context,kind:'coverage',text,images:[]});assert.ok(result.estimatedInputTokens+1800+256<=8192);assert.equal(calls,1);
 await assert.rejects(critic.reviewDirectorQualityEvidence({...context,kind:'coverage',text:'x'.repeat(18000),images:[]}),/8192-token context/);assert.equal(calls,1,'a genuinely oversized packet cannot invoke inference');
});


test('the generation decoder binds exact source quote spans to their owning source without relaxing historical refusal',async t=>{
 const sources=[{...source,id:'source-a',text:'The keeper, Mira, enters the room. She turns the lamp amber.'},{...source,id:'source-b',text:'The small mechanism, Lume, rests by the door.'}];
 const ctx={...context,sources};const invalid={requirements:[{...requirement,sourceId:'source-a',quote:'Mira, the keeper',feature:'Identify the keeper.'}],findings:[]};assert.throws(()=>critic.parseDirectorQualityVlmResponse(JSON.stringify(invalid),ctx),/exact authoritative/);
 let calls=0;t.mock.method(globalThis,'fetch',async(_url,init)=>{calls++;const schema=JSON.parse(init.body).response_format.schema,variants=schema.properties.requirements.items.anyOf;assert.ok(variants,'the decoder must bind sourceId and quote as one branch');assert.equal(variants.length,2);
  for(const branch of variants){const [id]=branch.properties.sourceId.enum,original=sources.find(row=>row.id===id);assert.ok(original);const quotes=branch.properties.quote.enum;assert.ok(quotes.length);assert.ok(quotes.every(quote=>original.text.includes(quote)&&quote.length<=200));assert.equal(quotes.includes('Mira, the keeper'),false);assert.equal(quotes.includes('The small mechanism, Lume, rests by the door.'),id==='source-b');}
  return new Response(JSON.stringify({model:'synthetic-existing-critic',choices:[{finish_reason:'stop',message:{content:JSON.stringify(invalid)}}]}),{status:200,headers:{'content-type':'application/json'}});
 });await assert.rejects(critic.reviewDirectorQualityEvidence({...ctx,text:'Extract only requirements from both complete supplied sources.',images:[]}),/exact authoritative/);assert.equal(calls,1,'even a violated decoder contract cannot trigger salvage or a repair completion');
 const extended={...context,sources:[{...source,id:'long-source',text:'A visible beginning. '+'Long complete source words remain authoritative, '.repeat(18)+'The final lamp reaches water.'}]};const schema=critic.directorQualityGenerationSchema(extended),quotes=schema.properties.requirements.items.properties.quote.enum;assert.ok(quotes.every(quote=>extended.sources[0].text.includes(quote)&&quote.length<=200));assert.ok(extended.sources[0].text.split(/\s+/).every(word=>quotes.some(quote=>quote.includes(word))),'all distinct source words remain quotable in bounded exact spans');
});
