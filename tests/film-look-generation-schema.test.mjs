import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { filmLookFixture } from "./film-design-fixture.mjs";
import { installPlannerStub } from "./director-planner-stub.mjs";
import { mkProject } from "./helpers.mjs";
import { createFilmNotes, createFilmSourceSpan } from "@/lib/projects/planning/film-sources";
import { filmNotesPages } from "@/lib/projects/planning/film-notes";
import { namedColourNames } from "@/lib/projects/planning/named-colours";
import { parseFilmLookProposal, filmLookFindings } from "@/lib/projects/planning/film-look";
import { MEDIUM_CASTS, mediumSupportsCharacterEmbodiment } from "@/lib/projects/planning/look-types";

const planner=installPlannerStub({});
after(()=>planner.restore());
const {filmLookStageDefinition}=await import("@/lib/projects/planning/stages/film-look");
const {filmLookMessages}=await import("@/lib/projects/planning/prompts/film-look");
const {runPlannerStage}=await import("@/lib/projects/planning/stage-kit");

function material() {
  const source={version:1,treatment:"A keeper and a solid mechanical companion carry a lamp along a stone passage.",brief:""};
  const notes=createFilmNotes(source,[{source:createFilmSourceSpan(source,"treatment",0,source.treatment.length),heading:null,duration:null,dialogue:[]}],[]);
  return {notes:{version:1,notes,coverage:{pageChars:6000,pages:filmNotesPages(source)}},cast:{characters:[],pieceOnly:true},styles:{styles:[]},colourNames:namedColourNames(),libraryNames:[],castPolicy:{version:1,policy:"ensemble"}};
}
function proposal(m) {
  const value=filmLookFixture(m.notes.notes.scenes[0].id);
  /* A new answer (look@7) states each place's setting; the fixture hall is a concrete hall, inside walls. */
  return {version:2,chosen:null,pitches:value.pitches.map(({styleId,styleName,...pitch},index)=>({...pitch,styleRef:null,places:pitch.places.map(place=>({...place,setting:"interior"})),
    idea:`${pitch.idea} Interpretation ${index+1} keeps the original event.`,cast:[{needs:"a human keeper",why:"The source needs the keeper."},{needs:"a solid mechanical companion",why:"The source needs the companion."}],
    keyFrames:pitch.keyFrames.map(frame=>({...frame,presence:"anonymous",characterId:null}))}))};
}

// A small generic JSON-schema evaluator for the emitted standard keywords.
// It compares actual refused field shapes against the same schema sent to the decoder.
function accepts(schema,value) {
  if(schema.anyOf&&!schema.anyOf.some(branch=>accepts(branch,value)))return false;
  if(schema.enum&&!schema.enum.some(entry=>JSON.stringify(entry)===JSON.stringify(value)))return false;
  if(schema.type==="null"&&value!==null)return false;
  if(schema.type==="string"&&(typeof value!=="string"||(schema.minLength!==undefined&&value.length<schema.minLength)||(schema.maxLength!==undefined&&value.length>schema.maxLength)))return false;
  if(schema.type==="array") {
    if(!Array.isArray(value)||(schema.minItems!==undefined&&value.length<schema.minItems)||(schema.maxItems!==undefined&&value.length>schema.maxItems))return false;
    if(schema.uniqueItems&&new Set(value.map(entry=>JSON.stringify(entry))).size!==value.length)return false;
    if(schema.items&&!value.every(entry=>accepts(schema.items,entry)))return false;
  }
  if(schema.type==="object") {
    if(!value||typeof value!=="object"||Array.isArray(value))return false;
    if(schema.required?.some(key=>!Object.hasOwn(value,key)))return false;
    if(schema.additionalProperties===false&&Object.keys(value).some(key=>!Object.hasOwn(schema.properties??{},key)))return false;
    if(Object.entries(value).some(([key,entry])=>schema.properties?.[key]&&!accepts(schema.properties[key],entry)))return false;
  }
  return true;
}
function generationSchema(m) {
  assert.equal(typeof filmLookStageDefinition.jsonSchema,"function","Film Look must use the existing material-bound decoder hook");
  return filmLookStageDefinition.jsonSchema(m,null);
}

test("the actual pre-asset invented IDs, needs-ID frames and unsupported colour cannot be decoded",()=>{
  const m=material(),schema=generationSchema(m),valid=proposal(m),before=structuredClone(m);
  assert.equal(accepts(schema,valid),true);
  // Exact defective field values from project986751ec / job47a5e89b / Room Pass26e3b1a9.
  // Full original answers stay in that immutable production history, not this test fixture.
  const invented=structuredClone(valid);invented.pitches[0].cast[0]={characterId:"elira",form:"human",why:"direct match to source and photographic binding"};
  const needsId=structuredClone(valid);needsId.pitches[0].keyFrames[0]={...needsId.pitches[0].keyFrames[0],presence:"cast",characterId:"needs-elira"};
  const needsEnsemble=structuredClone(valid);needsEnsemble.pitches[0].keyFrames[0]={...needsEnsemble.pitches[0].keyFrames[0],presence:"ensemble",characterId:null,characterIds:["needs-elira","needs-morn"]};
  const colour=structuredClone(valid);colour.pitches[0].palette[0]={name:"stone",role:"aged plaster and timber",group:"pl-2"};
  const wrongRoot=structuredClone(valid);wrongRoot.risks=wrongRoot.pitches[0].risks;
  for(const value of [invented,needsId,needsEnsemble,colour,wrongRoot])assert.equal(accepts(schema,value),false);
  const parsedId=parseFilmLookProposal(invented,m);assert.equal(parsedId.ok,true);
  assert.ok(filmLookFindings(parsedId.value,m.cast).findings.some(row=>row.code==="CAST"&&row.severity==="block"),"existing cast validation still refuses unavailable IDs");
  for(const value of [needsId,needsEnsemble,colour,wrongRoot])assert.equal(parseFilmLookProposal(value,m).ok,false,"historical parser refusals remain in force");
  assert.deepEqual(m,before,"decoder constraints do not modify admitted material or source designs");
});

test("material-bound cast/frame branches retain real eligible identities and optional v2 fields",()=>{
  const m=material();m.cast.characters=[{id:"actual-1",name:"Fixture Woman",castForm:{embodiment:"human",form:"a woman",pronoun:"she"}},{id:"actual-2",name:"Fixture Man",castForm:{embodiment:"human",form:"a man",pronoun:"he"}},{id:"unqualified",name:"Unqualified",castForm:null}];
  const schema=generationSchema(m),valid=proposal(m);
  for(const pitch of valid.pitches){pitch.cast=m.cast.characters.slice(0,2).map(person=>({characterId:person.id,form:person.castForm.form,why:"An actual recorded identity."}));pitch.keyFrames[0]={...pitch.keyFrames[0],presence:"ensemble",characterId:null,characterIds:["actual-1","actual-2"]};}
  assert.equal(accepts(schema,valid),true);
  assert.equal(parseFilmLookProposal(valid,m).ok,true);
  const wrong=structuredClone(valid);wrong.pitches[0].cast[0].characterId="unqualified";assert.equal(accepts(schema,wrong),false);
  const missing=structuredClone(valid);delete missing.pitches[0].keyFrames[0].characterId;assert.equal(accepts(schema,missing),false);
  const mixed=structuredClone(valid);mixed.pitches[0].keyFrames[0].characterId="actual-1";assert.equal(accepts(schema,mixed),false);
  const sparse=proposal(material());for(const pitch of sparse.pitches){for(const place of pitch.places)delete place.scale;pitch.capture=null;pitch.styleRef=null;}
  assert.equal(accepts(generationSchema(material()),sparse),true,"optional scale and explicit styleRef:null remain legal");
});

/* look@7 (owner decision C, 2026-11-23): the pitch says which of its places is an inside, so a story that goes inside can be held to one. */
test("every new place states its setting, interior or exterior; the reader keeps it, and a recorded place without one reads as it was",()=>{
  const schema=generationSchema(material()),valid=proposal(material());
  assert.deepEqual(schema.properties.pitches.items.properties.places.items.properties.setting,{enum:["interior","exterior"]});
  assert.ok(schema.properties.pitches.items.properties.places.items.required.includes("setting"),"required of a new answer");
  assert.equal(accepts(schema,valid),true);
  const missing=structuredClone(valid);delete missing.pitches[0].places[0].setting;assert.equal(accepts(schema,missing),false,"a new place without a setting cannot be decoded");
  const other=structuredClone(valid);other.pitches[0].places[0].setting="indoors";assert.equal(accepts(schema,other),false);
  const parsed=parseFilmLookProposal(valid,material());assert.equal(parsed.ok,true,parsed.error);
  assert.deepEqual(parsed.value.pitches.map(pitch=>pitch.places.map(place=>place.setting)),[["interior"],["interior"],["interior"]]);
  assert.equal(parseFilmLookProposal(other,material()).ok,false,"the reader refuses a setting that is neither");
  /* A pitch written before look@7 has no setting, and reads exactly as recorded: no key is added. */
  const recorded=parseFilmLookProposal(missing,material());assert.equal(recorded.ok,true,recorded.error);
  assert.equal(Object.hasOwn(recorded.value.pitches[0].places[0],"setting"),false);
});

test("a no-identity material prompt describes needs and anonymous frames without offering ensemble-ID placeholders",()=>{
  const m=material(),prompt=filmLookMessages(m,null)[1].content;
  assert.equal(prompt.includes("ENSEMBLE_IDENTITY_JSON:"),false);
  assert.match(prompt,/no eligible.*identit|no eligible.*character/i);
  assert.match(prompt,/characterId:null/);
  const bound=material();bound.cast.characters=[{id:"one",name:"One",castForm:{embodiment:"human",form:"a man",pronoun:"he"}},{id:"two",name:"Two",castForm:{embodiment:"human",form:"a woman",pronoun:"she"}}];
  assert.ok(filmLookMessages(bound,null)[1].content.includes("ENSEMBLE_IDENTITY_JSON:"),"eligible two-character projects retain their existing ensemble instructions");
});

test("Film Look authoring reads the recorded human and mechanical cast's shared medium eligibility without changing either identity",()=>{
  const m=material();
  // Minimal human/other pair from a measured photographic miscast as a human in a suit.
  // Exact original identities and model outputs remain in private production evidence.
  m.cast.characters=[
    {id:"keeper-identity",name:"Keeper",castForm:{embodiment:"human",form:"a woman in weathered gear",pronoun:"she"}},
    {id:"mechanism-identity",name:"Mechanism",castForm:{embodiment:"other",form:"a small mechanical body with rotating gears",pronoun:"it"}},
  ];
  const before=structuredClone(m),prompt=filmLookMessages(m,null)[1].content;
  const recorded=(label)=>{const line=prompt.split("\n").find(line=>line.startsWith(label+": "));assert.ok(line,`The real planner prompt must carry ${label}`);return JSON.parse(line.slice(label.length+2));};
  const eligibility=recorded("RECORDED_CAST_MEDIUM_ELIGIBILITY_JSON");
  assert.deepEqual(eligibility,[
    {characterId:"keeper-identity",embodiment:"human",form:"a woman in weathered gear",mediumFamilies:["photographic"]},
    {characterId:"mechanism-identity",embodiment:"other",form:"a small mechanical body with rotating gears",mediumFamilies:["photographic"]},
  ],"photographic eligibility must retain the physical mechanical character, not require a human substitute");
  for(const row of eligibility)for(const family of Object.keys(MEDIUM_CASTS))assert.equal(row.mediumFamilies.includes(family),mediumSupportsCharacterEmbodiment(family,row.embodiment));
  assert.deepEqual(recorded("RECORDED_CAST_JSON"),m.cast);
  const valid=proposal(m);
  for(const pitch of valid.pitches){pitch.cast=m.cast.characters.map(person=>({characterId:person.id,form:person.castForm.form,why:"The exact reviewed source identity remains unchanged."}));pitch.keyFrames[0]={...pitch.keyFrames[0],presence:"ensemble",characterId:null,characterIds:m.cast.characters.map(person=>person.id)};}
  const parsed=parseFilmLookProposal(valid,m);assert.equal(parsed.ok,true);
  assert.equal(filmLookFindings(parsed.value,m.cast).findings.some(row=>row.code==="CAST"&&row.severity==="block"),false);
  const incompatible=structuredClone(parsed.value);incompatible.pitches[0].medium={family:"drawn",phrase:"ink drawing"};incompatible.pitches[0].castForm="drawn";
  assert.ok(filmLookFindings(incompatible,m.cast).findings.some(row=>row.code==="CAST"&&row.severity==="block"),"the existing validator still refuses photographic identities in an incompatible medium");
  assert.deepEqual(m,before,"prompt authoring cannot relabel the admitted cast");
});

test("the first Film Look answer and its repair carry the same source-bound schema through the existing runner",async()=>{
  const m=material(),good=proposal(m),bad=structuredClone(good);bad.pitches[0].palette[0].name="stone";
  planner.queue(null,bad,good);
  const definition={...filmLookStageDefinition,maxRetakes:0,gather:async()=>m,check:value=>({value,findings:[]}),leakFields:()=>[]};
  const project=mkProject([],{id:randomUUID(),kind:"visual",song:null}),before=planner.completionsFor(null).length;
  const result=await runPlannerStage(definition,{project,projectId:project.id,jobId:randomUUID(),stage:"film-look",key:"",inputs:{},readInput:()=>null,signal:new AbortController().signal,ensurePlanner:async()=>{}});
  assert.equal(result.metrics.calls,2);assert.equal(result.metrics.repairs,1);assert.equal(result.content.chosen,null);
  const [first,repair]=planner.completionsFor(null).slice(before).map(row=>row.body);
  const schema=generationSchema(m);
  for(const body of [first,repair])assert.deepEqual(body.response_format,{type:"json_object",schema});
  assert.equal(first.chat_template_kwargs.enable_thinking,true);assert.equal(repair.chat_template_kwargs.enable_thinking,false);
});
