import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStillDirection, parseStillDirectionDraft, composeStillDirectionDraftInstruction, instructionParagraphs, artistAuthoredInstruction } from "@/lib/projects/artist-still-direction";
import { stillDirectionRevision, stillDirectionInputConflict, stillDirectionOptions, initialStillDirectionDraft, unresolvedStillDirectionInputs } from "@/lib/projects/artist-still-direction-authority";

const ref={filename:"reference.png",subfolder:"test",type:"output"};
const input={role:"identity",origin:{kind:"character",characterId:"person",view:"body"},ref,sha256:"a".repeat(64),byteLength:10};
const draft=(text="A person beside a window.")=>({version:1,composition:{source:"words",text},identities:[],subjectText:"",treatment:{mode:"custom",text:""},exactInstruction:text});
const direction=(inputs=[input])=>{const content={version:1,exactInstruction:"  Keep the red coat.\nPaint in oils.  ",inputs,treatment:{mode:"custom",text:"oils"},compositionText:"A window.",subjectText:""};return {...content,revision:stillDirectionRevision(content),acceptedAt:"2026-09-08T00:00:00.000Z"};};

test("a legacy Full Body choice stays unavailable until the artist explicitly chooses another view",()=>{
 const shot={id:"shot",prompt:"The exact being.",castMemberIds:["person"],conditionedReferenceView:"body"};
 const sourceArtifact={ref,artifactId:`sha256:${input.sha256}`,artifactSha256:input.sha256,byteLength:10,provenance:"generated-derivative",selectedFrom:{kind:"managed-view",view:"headshot"},selectedAt:"2026-09-04T00:00:00.000Z"};
 const project={id:"project",castDescriptors:{person:{name:"A being",sourceArtifact}}};
 assert.equal(stillDirectionOptions(project,shot).identities[0].views[0].view,"source","the tempting fallback really exists");
 const initial=initialStillDirectionDraft(project,shot);
 assert.deepEqual(initial.identities,[{characterId:"person",view:"body"}]);
 assert.throws(()=>unresolvedStillDirectionInputs(project,shot,initial),/view is unavailable/);
 const chosen={...initial,identities:[{characterId:"person",view:"source"}]};
 assert.deepEqual(unresolvedStillDirectionInputs(project,shot,chosen)[0].ref,ref);
});

test("artist instruction validation preserves exact accepted bytes and rejects unknown or malformed authority",()=>{
 const d=direction();assert.deepEqual(parseStillDirection(d),d);
 assert.equal(parseStillDirection({...d,hiddenStyle:"photoreal"}),null);
 assert.equal(parseStillDirection({...d,exactInstruction:"\0bad"}),null);
 assert.equal(parseStillDirection({...d,inputs:[{...input,sha256:"bad"}]}),null);
 assert.equal(parseStillDirection({...d,inputs:[{...input,ref:{...ref,type:"temp"}}]}),null);
 assert.equal(parseStillDirection({...d,inputs:[input,input]}),null);
 assert.equal(parseStillDirection({...d,treatment:{mode:"reference",referenceInputIndex:1,text:""}}),null);
 assert.equal(parseStillDirectionDraft({...draft(),identities:[{characterId:"x",view:"missing"}]}),null);
});
test("draft proposals honor diverse authored treatments without universal anatomy, scenery or photoreal clauses",()=>{
 for(const [scene,look] of [["A woman in a linen coat.","Available-light documentary photograph."],["A filament organism.","Luminous linework on black."],["A red bird.","Loose impasto oil painting."],["Three asymmetrical shapes.","Flat paper collage."],["A porcelain vessel.","Photoreal studio product lighting."]]){
  const d={...draft(scene),treatment:{mode:"custom",text:look}};
  const proposed=composeStillDirectionDraftInstruction(d);
  assert.ok(proposed.includes(scene));assert.ok(proposed.includes(look));
  assert.doesNotMatch(proposed,/crest|core|tail|void|rings|off-white|masculine|palette only|no camera tilt/i);
 }
 const reference={...draft(),identities:[{characterId:"person",view:"body"}],treatment:{mode:"reference",referenceInputIndex:0,text:""}};
 assert.match(composeStillDirectionDraftInstruction(reference),/Image 1/);
 assert.doesNotMatch(composeStillDirectionDraftInstruction(reference),/photoreal|cinematic|feet|skin|pencil/i);
});
test("direction revision changes for actual accepted content, never acceptance time",()=>{
 const d=direction();assert.equal(stillDirectionRevision(d),d.revision);
 assert.equal(stillDirectionRevision({...d,acceptedAt:"later"}),d.revision);
 for(const patch of [{exactInstruction:d.exactInstruction+" "},{inputs:[{...input,sha256:"b".repeat(64)}]},{treatment:{mode:"custom",text:"ink"}},{compositionText:"A door."},{subjectText:"A new coat."}]){
  assert.notEqual(stillDirectionRevision({...d,...patch}),d.revision);
 }
});
test("chosen frozen inputs are authoritative while unrelated look and motion stay independent",()=>{
 const d=direction();const shot={id:"shot",castMemberIds:["person"],stillDirection:d};
 const project={id:"project",castDescriptors:{person:{viewArtifacts:{body:{ref,sha256:input.sha256,byteLength:10}}}}};
 assert.equal(stillDirectionInputConflict(project,shot,d),null);
 assert.equal(stillDirectionInputConflict({...project,brief:"changed",styleTags:["new"]},{...shot,motionPrompt:"A camera turn."},d),null);
 assert.match(stillDirectionInputConflict(project,{...shot,castMemberIds:[]},d),/cast/i);
 assert.match(stillDirectionInputConflict({...project,castDescriptors:{person:{viewArtifacts:{body:{ref,sha256:"b".repeat(64),byteLength:10}}}}},shot,d),/reference/i);
});
test("drawing replacements require review while an accepted plate survives subsequent adoption",()=>{
 const drawing={...input,role:"composition",origin:{kind:"drawing",panelId:"panel",runId:"drawing-run"}};
 const d=direction([drawing]);const shot={id:"shot",castMemberIds:[],storyboardPanelId:"panel"};
 const project={storyboardBoard:{panels:[{id:"panel",art:{ref,runId:"drawing-run"}}]}};
 assert.equal(stillDirectionInputConflict(project,shot,d),null);
 assert.match(stillDirectionInputConflict({storyboardBoard:{panels:[{id:"panel",art:{ref,runId:"new"}}]}},shot,d),/drawing changed/i);
 assert.match(stillDirectionInputConflict(project,{...shot,storyboardPanelId:"other"},d),/drawing changed/i);
 const plate=direction([{...drawing,origin:{kind:"plate",shotId:"shot",runId:"old"}}]);
 assert.equal(stillDirectionInputConflict(project,{...shot,keyframe:{...ref,filename:"new.png"},keyframeRunId:"new"},plate),null);
 assert.match(stillDirectionInputConflict(project,{...shot,id:"other"},plate),/another Shot/);
});
test("copy project look exposes chosen finish, authored staging and colour roles without constraining their use",()=>{
 const project={styleContract:{world:"A kitchen",staging:"One asymmetric corner",light:"Crimson walls in daylight",filmLook:"Documentary photography",tags:"Humanist",styleTags:"Visible grain",finish:"photoreal"},storyboardBoard:{panels:[],treatmentCard:{palette:[{hex:"#bb0000",role:"wall paint"}]}}};
 const copied=stillDirectionOptions(project,{castMemberIds:[]}).projectTreatment;
 for(const words of ["A kitchen","One asymmetric corner","Crimson walls in daylight","Documentary photography","Humanist","Visible grain","photoreal photographic finish","#bb0000: wall paint"]) assert.ok(copied.includes(words),words);
 assert.doesNotMatch(copied,/only in.*light/);
});
test("identity bound to Full Body is a still Full Body without a separate adoption",()=>{
 const sourceArtifact={ref,artifactId:`sha256:${input.sha256}`,artifactSha256:input.sha256,byteLength:10,provenance:"source-upload",selectedFrom:{kind:"managed-view",view:"body"},selectedAt:"2026-09-04T00:00:00.000Z"};
 const shot={id:"shot",prompt:"The exact being.",castMemberIds:["person"]};
 const project={id:"project",castDescriptors:{person:{name:"Bandwidth",sourceArtifact}}};
 assert.deepEqual(stillDirectionOptions(project,shot).identities[0].views.map(v=>v.view),["source","body"]);
 const chosen={...initialStillDirectionDraft(project,shot),identities:[{characterId:"person",view:"body"}]};
 assert.deepEqual(unresolvedStillDirectionInputs(project,shot,chosen)[0].ref,ref);
});
test("a single frozen board location is composition Image 1 and the identity is Image 2",()=>{
 const locRef={filename:"beach.png",subfolder:"location-library/neon",type:"output"};
 const locSha="c".repeat(64);
 const sourceArtifact={ref,artifactId:`sha256:${input.sha256}`,artifactSha256:input.sha256,byteLength:10,provenance:"source-upload",selectedFrom:{kind:"managed-view",view:"body"},selectedAt:"2026-09-04T00:00:00.000Z"};
 const project={id:"project",castDescriptors:{person:{name:"Bandwidth",sourceArtifact}},
  locationDescriptors:{neon:{name:"Neon Beach",description:"Night sand and neon.",image:locRef,artifactSha256:locSha,byteLength:20}},
  storyboardBoard:{panels:[],casting:[{kind:"place",officialId:"neon",name:"Neon Beach"}]}};
 const shot={id:"shot",prompt:"Bandwidth at Neon Beach.",castMemberIds:["person"]};
 const initial=initialStillDirectionDraft(project,shot);
 assert.equal(initial.composition.source,"location");
 assert.equal(initial.treatment.referenceInputIndex,1);
 const unresolved=unresolvedStillDirectionInputs(project,shot,initial);
 assert.equal(unresolved[0].origin.kind,"location");
 assert.equal(unresolved[0].ref.filename,"beach.png");
 assert.equal(unresolved[1].origin.kind,"character");
 assert.match(composeStillDirectionDraftInstruction(initial),/Image 1 for the place/);
 assert.match(composeStillDirectionDraftInstruction(initial),/Image 2 for the subject's identity/);
 const locInput={role:"composition",origin:{kind:"location",locationId:"neon"},ref:locRef,sha256:locSha,byteLength:20};
 const d=direction([locInput,input]);
 assert.deepEqual(parseStillDirection(d),d);
 assert.equal(stillDirectionInputConflict(project,{...shot,stillDirection:d},d),null);
 assert.match(stillDirectionInputConflict({...project,locationDescriptors:{neon:{name:"Neon Beach",description:"Night sand.",image:locRef,artifactSha256:"d".repeat(64),byteLength:20}}},{...shot,stillDirection:d},d),/location image changed/i);
 assert.equal(initialStillDirectionDraft(project,{...shot,stillDirection:d}).composition.source,"location");
});
/*
 * WAS "two identities leave no image slot for a board location" (2026-09-19).
 *
 * That was true while the direction refused a third image, and it cost the
 * product its most ordinary shot: a two-hander somewhere. The shipped
 * `03-two-shot` bound two identities and NO location, so its loft came from
 * words alone. The three-reference klein graphs lifted the ceiling on measured
 * evidence (MEASURED_REFERENCE 8o), so the place now fits beside both people --
 * and this test pins the new truth rather than the old one.
 */
test("a board location fits beside two identities, and a THIRD identity still does not",()=>{
 const locRef={filename:"beach.png",subfolder:"places",type:"output"};
 const sourceArtifact={ref,artifactId:`sha256:${input.sha256}`,artifactSha256:input.sha256,byteLength:10,provenance:"source-upload",selectedFrom:{kind:"managed-view",view:"headshot"},selectedAt:"2026-09-04T00:00:00.000Z"};
 const project={id:"project",castDescriptors:{a:{name:"A",sourceArtifact},b:{name:"B",sourceArtifact},c:{name:"C",sourceArtifact}},
  locationDescriptors:{neon:{name:"Neon Beach",description:"Night sand.",image:locRef,artifactSha256:"c".repeat(64),byteLength:20}},
  storyboardBoard:{panels:[],casting:[{kind:"place",officialId:"neon",name:"Neon Beach"}]}};
 const shot={id:"shot",prompt:"Two at the beach.",castMemberIds:["a","b"]};
 assert.equal(initialStillDirectionDraft(project,shot).composition.source,"location",
  "the draft keeps the board's place now that three images fit");
 const withPlace={...draft(),composition:{source:"location",text:"At the beach.",locationId:"neon"},identities:[{characterId:"a",view:"source"},{characterId:"b",view:"source"}]};
 assert.deepEqual(parseStillDirectionDraft(withPlace),withPlace,"place + two people is three inputs");
 assert.equal(parseStillDirectionDraft({...withPlace,identities:[{characterId:"a",view:"source"},{characterId:"b",view:"source"},{characterId:"c",view:"source"}]}),null,
  "a third IDENTITY is a separate, unmeasured question and stays refused");
});
test("several board places: the artist names the place, and none is picked for them",()=>{
 const place=(id,sha)=>({name:id==="neon"?"Neon Beach":"Glass Pier",description:"",image:{filename:`${id}.png`,subfolder:`location-library/${id}`,type:"output"},artifactSha256:sha.repeat(64),byteLength:20});
 const project={id:"project",locationDescriptors:{neon:place("neon","c"),pier:place("pier","e")},
  storyboardBoard:{panels:[],casting:[{kind:"place",officialId:"neon",name:"Neon Beach"},{kind:"place",officialId:"pier",name:"Glass Pier"}]}};
 const shot={id:"shot",prompt:"On the shore.",castMemberIds:[]};
 assert.equal(stillDirectionOptions(project,shot).locations.length,2);
 assert.equal(initialStillDirectionDraft(project,shot).composition.source,"words","with two places nothing is chosen automatically");
 /* A shot of the Director's shot list was planned in one of them: its draft uses that place, never the other. */
 const planned={locationId:"pier",name:"Glass Pier",kind:null,view:null,reason:null};
 assert.deepEqual(initialStillDirectionDraft(project,shot,planned).composition,{source:"location",text:"On the shore.",locationId:"pier"});
 assert.deepEqual(unresolvedStillDirectionInputs(project,shot,initialStillDirectionDraft(project,shot,planned)).map(input=>input.origin),[{kind:"location",locationId:"pier"}]);
 const unnamed={...draft("On the shore."),composition:{source:"location",text:"On the shore."}};
 assert.throws(()=>unresolvedStillDirectionInputs(project,shot,unnamed),/Choose which board place/);
 const named={...unnamed,composition:{...unnamed.composition,locationId:"pier"}};
 assert.deepEqual(parseStillDirectionDraft(named),named);
 const [composition]=unresolvedStillDirectionInputs(project,shot,named);
 assert.deepEqual(composition.origin,{kind:"location",locationId:"pier"});
 assert.equal(composition.ref.filename,"pier.png","the named place is Image 1, not the first place on the board");
 assert.throws(()=>unresolvedStillDirectionInputs(project,shot,{...unnamed,composition:{...unnamed.composition,locationId:"gone"}}),/no longer on the board/);
 assert.equal(parseStillDirectionDraft({...draft(),composition:{source:"words",text:"x",locationId:"pier"}}),null,"a place id belongs only to a location composition");
 assert.deepEqual(parseStillDirectionDraft(unnamed),unnamed,"earlier drafts without a place id still parse");
 const locInput={role:"composition",origin:{kind:"location",locationId:"pier"},ref:composition.ref,sha256:"e".repeat(64),byteLength:20};
 const accepted=direction([locInput]);
 assert.equal(stillDirectionInputConflict(project,{...shot,stillDirection:accepted},accepted),null);
 assert.equal(initialStillDirectionDraft(project,{...shot,stillDirection:accepted}).composition.locationId,"pier","reopening keeps the accepted place");
});

test("an instruction's paragraphs join back to its exact bytes, and only the composer's own lines are marked as the studio's",()=>{
 const place="Use Image 1 for the place: keep its layout, light, and surfaces.";
 const exact=` ${place} \n\n  She waits at the rail.\nThe lake is grey.  \n\n\nRetain the rendering treatment and appearance of Image 2.\n\nUse Image 1 for the place, and keep it.`;
 const paragraphs=instructionParagraphs(exact);
 assert.equal(paragraphs.map(p=>p.text).join("\n\n"),exact,"every byte, in order, whitespace and a third newline included");
 assert.deepEqual(paragraphs.map(p=>p.system),[true,false,true,false],"the place and treatment lines are the studio's; a sentence that only starts like one is the artist's");
 assert.equal(artistAuthoredInstruction(exact),"  She waits at the rail.\nThe lake is grey.  \n\nUse Image 1 for the place, and keep it.","the artist's words, for linting, are the same filter as before");
 assert.deepEqual(instructionParagraphs(""),[{text:"",system:false}]);
});
