import test,{after} from 'node:test';import assert from 'node:assert/strict';
import {componentRuntime,renderedText,renderedNodes,renderedButton,clickRendered} from './component-runtime.mjs';
import {fixture,store,artifacts} from './film-projection-writer-fixture.mjs';
const routes=await import('@/lib/projects/planning/planning-route-server');
const {registerFilmDesignStages}=await import('@/lib/projects/planning/stages/film-design');
const off=registerFilmDesignStages();after(off);
const modules=['@/components/director/film-planning-views','@/components/director/film-look-board','@/components/director/planning-card'];
async function runtime(t,mountEffects=false){const r=await componentRuntime({mountEffects,clientModules:modules});t.after(()=>r.dispose());return r;}
const flat=t=>renderedText(t).replace(/\s+/g,' ').trim();

test('Film review exposes exact source lines and frames without claiming audio or accepted images',async t=>{
 const f=await fixture(),r=await runtime(t),views=await r.load(modules[0]);
 const reading=f.rows.find(row=>row.kind==='film.notes').content;
 const notes=r.render(views.FilmNotesView,{reading});
 assert.deepEqual(renderedNodes(notes,row=>row.type==='blockquote').map(row=>row.props.children),f.material.notes.scenes.flatMap(scene=>scene.dialogue.map(line=>line.text)));
 assert.deepEqual(renderedNodes(notes,row=>row.type==='pre').map(row=>row.props.children),reading.coverage.pages.map(page=>page.text));
 assert.match(flat(notes),/unvoiced.*recording needed/);
 const scenes=r.render(views.FilmScenePlanView,{plan:f.scenePlan});assert.match(flat(scenes),/754 total frames/);assert.match(flat(scenes),/301 frames/);
 const proposal=f.shots[0].content,tree=r.render(views.FilmShotProposalView,{proposal,characters:[f.character]});
 assert.deepEqual(renderedNodes(tree,row=>row.type==='blockquote').map(row=>row.props.children),proposal.plan.shots.flatMap(shot=>shot.dialogue.map(row=>row.line.text)));
 assert.ok(renderedNodes(tree,row=>row.type==='dd').some(row=>row.props.children===proposal.preview.shots[0].stillInstruction));
 assert.match(flat(tree),/instruction drafts/);assert.match(flat(tree),/Speaker identity unresolved/);assert.match(flat(tree),/No audio or measured speaking interval/);
 const historical=r.render(views.FilmShotProposalView,{proposal:proposal.plan,characters:[]});assert.match(flat(historical),/no recorded preview/);
});

test('three Film choices dispatch the artist-selected letter without automatic adoption',async t=>{
 const f=await fixture(),r=await runtime(t),{FilmLookBoard}=await r.load(modules[1]),calls=[];
 const look=structuredClone(f.rows.find(row=>row.kind==='film.look').content);look.chosen=null;
 const props={project:f.project,look,artifactId:'shown-version',characters:[f.character],draft:true,busy:null,blocked:index=>index===1?'Review cast.':null,onChoose:letter=>calls.push(letter)};
 const tree=r.render(FilmLookBoard,props);assert.equal(renderedNodes(tree,row=>row.type==='article').length,3);assert.deepEqual(calls,[]);
 assert.equal(renderedButton(tree,'Choose B').props.disabled,true);await clickRendered(renderedButton(tree,'Choose C'));assert.deepEqual(calls,['C']);
 const accepted=r.render(FilmLookBoard,{...props,look:{...look,chosen:'A'},draft:false});await clickRendered(renderedButton(accepted,'Choose C instead'));assert.deepEqual(calls,['C','C']);
 assert.equal(renderedButton(r.render(FilmLookBoard,{...props,look:{...look,chosen:'A'},draft:false,locked:true}),'Choose C instead').props.disabled,true);
});

test('the chosen Film overview exposes exact palette roles and inspiration while draft/history keep all choices and existing proofs stay honest',async t=>{
 const f=await fixture(),r=await runtime(t),{FilmLookBoard}=await r.load(modules[1]);
 const look=structuredClone(f.rows.find(row=>row.kind==='film.look').content),pitch=look.pitches[0];
 pitch.palette=[{group:'warm',name:'deep slate',hex:'#123456',role:'stone facets'},{group:'warm',name:'warm copper',hex:'#AB6712',role:'the practical lamp'}];
 pitch.anchors=['a split stone surface','a copper lamp in darkness'];
 const before=structuredClone(look),calls=[];
 const props={project:f.project,look,artifactId:'chosen-artifact',characters:[f.character],draft:false,busy:null,blocked:()=>null,onChoose:letter=>calls.push(letter)};
 let tree=r.render(FilmLookBoard,props);
 const overview=renderedNodes(tree,row=>row.props['aria-label']==='Chosen Film direction overview')[0];assert.ok(overview);
 const palette=renderedNodes(overview,row=>row.props['aria-label']==='Chosen direction palette')[0];assert.ok(palette);
 assert.deepEqual(renderedNodes(palette,row=>row.type==='span'&&row.props.style?.backgroundColor).map(row=>row.props.style.backgroundColor),pitch.palette.map(row=>row.hex));
 for(const colour of pitch.palette){assert.ok(flat(palette).includes(colour.name));assert.ok(flat(palette).includes(colour.role));}
 for(const anchor of pitch.anchors)assert.ok(flat(overview).includes(anchor));
 assert.ok(flat(overview).includes(pitch.medium.phrase));assert.ok(flat(overview).includes(pitch.worldSentence));
 assert.match(flat(overview),/Concept proof images have not been generated/);assert.equal(renderedNodes(overview,row=>row.type==='img').length,0);
 const comparison=renderedNodes(tree,row=>row.type==='details'&&row.props['aria-label']==='Compare Film directions')[0];assert.ok(comparison);assert.notEqual(comparison.props.open,true);
 assert.equal(renderedNodes(comparison,row=>row.type==='article').length,3);await clickRendered(renderedButton(comparison,'Choose C instead'));assert.deepEqual(calls,['C']);
 const {filmPitchProofBlocks}=await import('@/lib/projects/planning/film-look-proofs');
 const proof={...filmPitchProofBlocks(pitch,0),id:'existing-selected-proof',role:'film-pitch',pitchLetter:'A',pitchFrameIndex:0,artRunId:null,updatedAt:'2026-10-18T00:00:00Z',art:{ref:{filename:'existing-selected-proof.png',subfolder:'recorded',type:'output'}}};
 tree=r.render(FilmLookBoard,{...props,project:{...f.project,storyboardBoard:{...f.project.storyboardBoard,concepts:[proof]}}});
 const withProof=renderedNodes(tree,row=>row.props['aria-label']==='Chosen Film direction overview')[0];
 assert.equal(renderedNodes(withProof,row=>row.type==='img').length,1);assert.match(renderedNodes(withProof,row=>row.type==='img')[0].props.src,/existing-selected-proof\.png/);
 const params=url=>new URL(url,'http://sandbox').searchParams,[chosenProof]=renderedNodes(withProof,row=>row.type==='img');
 assert.equal(params(chosenProof.props.src).get('w'),'640','a proof in a four-up grid is a 640 px picture');
 const inspect=renderedNodes(withProof,row=>row.type==='a'&&row.props['aria-label']?.startsWith('Inspect concept proof'))[0];
 assert.deepEqual([params(inspect.props.href).get('filename'),params(inspect.props.href).get('w')],['existing-selected-proof.png',null],'Inspect opens the original proof');
 const pitchA=renderedNodes(tree,row=>row.type==='article'&&row.props['aria-label']==='Film pitch A')[0];
 const comparedProof=renderedNodes(pitchA,row=>row.type==='img'&&row.props.alt?.startsWith('A: '))[0];assert.ok(comparedProof,'the comparison lists the same proof under its frame');
 assert.deepEqual([params(comparedProof.props.src).get('filename'),params(comparedProof.props.src).get('w')],['existing-selected-proof.png','640'],'at its mood band\'s width');
 assert.doesNotMatch(flat(withProof),/have not been generated/);
 for(const variant of [{draft:true,look:{...look,chosen:null}},{historical:true}]){
  const review=r.render(FilmLookBoard,{...props,...variant});assert.equal(renderedNodes(review,row=>row.props['aria-label']==='Chosen Film direction overview').length,0);
  assert.equal(renderedNodes(review,row=>row.type==='article').length,3);
  const palettes=renderedNodes(review,row=>row.type==='details'&&flat(row.props.children).startsWith('Medium and palette'));
  assert.equal(palettes.length,3);assert.equal(palettes.every(row=>row.props.open===true),true);
 }
 assert.deepEqual(look,before);assert.deepEqual(calls,['C']);
});

test('Film style review shows its stored treatment and palette meaning without writing or adding imagined reference pictures',async t=>{
 const f=await fixture(),r=await runtime(t,true),{PlanningStage}=await r.load(modules[2]);
 const old=f.rows.find(row=>row.kind==='film.design.style'),content=structuredClone(old.content);
 content.treatment='Photographic surface reflections move from cool slate to warm copper.';
 content.paletteGroups[0].groupPhrase='Cool stone shadows with a warm practical lamp.';
 const style=f.add('film.design.style','',content,old.inputs),row=(await routes.readPlanningStageTable(f.project.id)).body.stages.find(row=>row.stage==='film-design-style');
 const prior=globalThis.fetch,reads=[];globalThis.fetch=async(url,init={})=>{assert.equal(init.method??'GET','GET');reads.push(String(url));return routes.planningResponse(()=>routes.readPlanningStage(f.project.id,'film-design-style',''));};t.after(()=>{globalThis.fetch=prior;});
 const props={project:f.project,row,characters:[f.character],onChanged:async()=>assert.fail('Reading cannot mutate'),onProjectChanged:async()=>assert.fail('Reading cannot project')};
 r.render(PlanningStage,props);await r.flushEffects();
 for(let tick=0;tick<100&&!flat(r.render(PlanningStage,props)).includes(content.world);tick++)await new Promise(resolve=>setTimeout(resolve,5));
 const tree=r.render(PlanningStage,props);
 for(const text of [content.world,content.lightLaw,content.grade,content.formatTags,content.treatment,content.paletteGroups[0].groupPhrase])assert.ok(flat(tree).includes(text),text);
 assert.equal(renderedNodes(tree,node=>node.type==='img').length,0);assert.ok(reads.length>0);
 assert.deepEqual(artifacts.getPlanningArtifact(style.id).content,content);assert.equal(artifacts.getPlanningArtifact(style.id).status,'accepted');
});

test('Film artist edit sends the shown base artifact, and a same-shaped edit after source change is refused by the actual stage',async t=>{
 const f=await fixture(),r=await runtime(t,true),{PlanningStage}=await r.load(modules[2]);
 const stage='film-design-style',table=await routes.readPlanningStageTable(f.project.id),row=table.body.stages.find(row=>row.stage===stage);assert.ok(row);
 const base=f.rows.find(row=>row.kind==='film.design.style'),prior=globalThis.fetch,seen=[],responses=[];
 globalThis.fetch=async(url,init={})=>{const u=new URL(String(url),'http://film.test');assert.equal(u.pathname,`/api/projects/${f.project.id}/planning/${stage}`);
  if(init.method==='PUT'){const body=JSON.parse(init.body);seen.push(body);const response=await routes.planningResponse(()=>routes.savePlanningArtistEdit(f.project.id,stage,body));responses.push(response.status);return response;}
  return routes.planningResponse(()=>routes.readPlanningStage(f.project.id,stage,u.searchParams.get('key')??''));};t.after(()=>{globalThis.fetch=prior;});
 const props={project:f.project,row,characters:[f.character],onChanged:async()=>{},onProjectChanged:async()=>{}};
 r.render(PlanningStage,props);await r.flushEffects();for(let tick=0;tick<100&&!flat(r.render(PlanningStage,props)).includes('Edit');tick++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.ok(flat(r.render(PlanningStage,props)).includes('Edit'),flat(r.render(PlanningStage,props)));
 await clickRendered(renderedButton(r.render(PlanningStage,props),'Edit'));
 const editor=renderedNodes(r.render(PlanningStage,props),row=>row.type==='textarea')[0];assert.ok(editor);const content={...base.content,grade:'  Exact artist grade.  '};editor.props.onChange({target:{value:JSON.stringify(content)}});
 await store.updateProject(f.project.id,{brief:'Changed while this editor was open.'});
 await clickRendered(renderedButton(r.render(PlanningStage,props),'Save my version'));
 for(let tick=0;tick<100&&responses.length===0;tick++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.deepEqual(responses,[422]);for(let tick=0;tick<6;tick++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(seen.length,1);assert.equal(seen[0].baseArtifactId,base.id);assert.equal(seen[0].content.grade,content.grade);
 assert.equal(artifacts.getPlanningArtifact(base.id).status,'accepted');assert.match(flat(r.render(PlanningStage,props)),/changed|stale|current/i);
});

test('Film bulk still binding refuses every metadata signal before design lookup, preview or acceptance',async()=>{
 const {bindDirectorStills}=await import('@/lib/projects/planning/director-stills-server');
 const {directorPlannedShotIds,directorStillsToBind}=await import('@/lib/projects/planning/planning-card-model');
 for(const signal of ['shot','panel','frames']){
  const panel={id:'panel',plan:{timing:signal==='frames'?'frames':'bars'},art:{runId:'sketch'},...(signal==='panel'?{film:{version:1}}:{})};
  const shot={id:'shot',label:'Film',index:0,storyboardPanelId:'panel',...(signal==='shot'?{film:{version:1}}:{})};
  const project={id:'project',shots:[shot],storyboardBoard:{panels:[panel]}};let sideEffects=0;
  const forbidden=()=>{sideEffects++;throw Error('Forbidden Film automatic binding dependency');};
  const result=await bindDirectorStills('project',{confirmShotIds:['shot']},{getProject:async()=>project,design:forbidden,names:forbidden,referenceShas:forbidden,staleSketchPanelIds:forbidden,preview:forbidden,accept:forbidden});
  assert.equal(result.refused,1);assert.equal(result.bound,0);assert.equal(sideEffects,0);assert.match(result.shots[0].reason,/exact instruction and ordered images/);
  assert.deepEqual(directorPlannedShotIds(project),[]);assert.equal(directorStillsToBind(project,[]),0);
 }
});


test('Film proof drawing uses the existing action with the Film stage, and the client keeps the music endpoint unchanged',async t=>{
 const f=await fixture(),r=await runtime(t,true),{FilmLookBoard}=await r.load(modules[1]),calls=[],http=[],prior=globalThis.fetch;
 globalThis.fetch=async(url,init={})=>{http.push(String(url));if(String(url)==='/api/gpu/busy')return Response.json({busy:null});
  assert.match(String(url),/\/planning\/(film-look|look)\/proofs$/);
  return init.method==='POST'?Response.json({conceptIds:[],engine:'z-image-turbo',board:f.project.storyboardBoard}):Response.json({engines:['z-image-turbo','flux2-klein'],defaultEngine:'z-image-turbo'});};t.after(()=>{globalThis.fetch=prior;});
 const props={project:f.project,look:f.rows.find(row=>row.kind==='film.look').content,artifactId:'exact-artifact',characters:[f.character],draft:true,busy:null,blocked:()=>null,onChoose:()=>assert.fail('Drawing must not adopt'),
 planning:{actions:{drawPitchProofs:async(...args)=>{calls.push(args.slice(0,3));return{drawn:0,total:0,stopped:null};}}}};
 r.render(FilmLookBoard,props);await r.flushEffects();for(let at=0;at<8;at++)await new Promise(resolve=>setImmediate(resolve));
 await clickRendered(renderedButton(r.render(FilmLookBoard,props),'Generate A proofs · GPU'));
 assert.deepEqual(calls,[['exact-artifact','A',{stage:'film-look',engine:'z-image-turbo'}]]);
 const {filmPitchProofBlocks}=await import('@/lib/projects/planning/film-look-proofs');const blocks=filmPitchProofBlocks(props.look.pitches[0],0);
 const concepts=[{...blocks,id:'ui-proof',role:'film-pitch',pitchLetter:'A',pitchFrameIndex:0,artRunId:null,updatedAt:'2026-09-30T00:00:00Z',art:{ref:{filename:'ui-proof.png',subfolder:'',type:'output'}}}];
 const withProof={...props,project:{...props.project,storyboardBoard:{...props.project.storyboardBoard,concepts}}};
 const selector=renderedNodes(r.render(FilmLookBoard,withProof),row=>row.type==='select')[0];assert.ok(selector);selector.props.onChange({target:{value:'flux2-klein'}});
 await clickRendered(renderedButton(r.render(FilmLookBoard,withProof),'Redraw A proofs · GPU'));
 assert.deepEqual(calls.at(-1),['exact-artifact','A',{stage:'film-look',engine:'flux2-klein',redraw:true}]);

 const api=await import('@/lib/api-client');await api.preparePitchProofs(f.project.id,{artifactId:'exact-artifact',letter:'B',stage:'film-look'});await api.preparePitchProofs(f.project.id,{artifactId:'music-artifact',letter:'C'});
 assert.ok(http.includes(`/api/projects/${f.project.id}/planning/film-look/proofs`));assert.equal(http.at(-1),`/api/projects/${f.project.id}/planning/look/proofs`);
});
