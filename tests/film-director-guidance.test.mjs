import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from './component-runtime.mjs';
import { mkProject, mkShot } from './helpers.mjs';
import { artistDirection } from './artist-direction-fixture.mjs';
import { projectBibleSections, projectBibleSource, PROJECT_BIBLE_EMPTY_DIGEST } from '@/lib/projects/project-bible';
import { directorProgram } from '@/lib/director/program';

const names = ['film-notes', 'film-look', 'film-design-style', 'film-design-presence', 'film-design-place', 'film-design-props', 'film-design-angles', 'film-scenes', 'film-blocking', 'film-shots'];
const key = (overrides = {}) => ({key:'',status:'ready',acceptedId:null,acceptedVersion:null,acceptedOrigin:null,draftIds:[],locked:false,stale:false,staleReasons:[],staleSummary:[],findingCounts:{accepted:0,drafts:0},missingInputs:null,missingSummary:null,inputsError:null,orphaned:false,chosen:null,jobs:[],...overrides});
const table = () => names.map((stage,order) => ({stage,applicable:true,kind:stage.replace('film-','film.'),passVersion:`${stage}@1`,schemaVersion:1,order,keyed:false,choosable:stage==='film-look',projects:false,keysError:null,keys:[key()]}));
const accept = (rows,name) => {const row=rows.find(row=>row.stage===name);row.keys=row.keys.map(value=>({...value,status:'accepted',acceptedId:`accepted-${name}-${value.key}`,acceptedVersion:1,locked:true,chosen:name==='film-look'?'B':null}));};
const film = () => ({...mkProject([]),kind:'visual',castPolicy:'none',fps:25,targetDurationSeconds:12,brief:'Two friends open a chest.',treatment:'# Hall\r\nA chest glows.\r\n# Landing\r\nThe friends leave.',updatedAt:'2026-09-30T10:00:00.000Z'});
const next = tree => renderedNodes(tree,n=>n.props['aria-label']==="Director's next step")[0];
const sidebar = tree => renderedNodes(tree,n=>n.props['aria-label']==='Next step')[0];
const dock = tree => renderedNodes(tree,n=>n.props.component==='@/components/director/planning-card:PlanningCard')[0];
/* The Film's next-step card leads Brief, Look, References and Board; the below-xl Next bar leads the other stages, so a stage never says two next steps (2026-11-16). */
const card = tree => renderedNodes(tree,n=>n.props.component==='@/components/director/film-next-step:FilmNextStep')[0];
const PLANNING_TABS = ['Brief','Look','References','Board'];
const noWrites = calls => assert.deepEqual(calls.filter(call=>call.method!=='GET'),[], 'mount/navigation never start legacy bible, directions, setup, casting or treatment-card writes');

async function mount(context, project, state, realDock=false) {
  context.mock.timers.enable({apis:['setInterval']});
  const oldWindow=globalThis.window;
  globalThis.window={location:{search:''},history:{state:null,replaceState(){}},addEventListener(){},removeEventListener(){},localStorage:{getItem(){return null;},setItem(){}}};
  const calls=[];
  context.mock.method(globalThis,'fetch',async(url,options={})=>{
    const raw=String(url), method=options.method??'GET'; calls.push({url:raw,method});
    // A baseline mutation is recorded, then refused. No real network is available.
    if(method!=='GET') return Response.json({error:'Unexpected automatic mutation in Film'},{status:409});
    if(raw.endsWith('/planning')) return Response.json({projectId:project.id,stages:state.rows});
    if(raw.includes('/planning/')) return Response.json({stage:raw.split('/planning/')[1].split('?')[0],key:'',versions:[],jobs:[]});
    if(raw.endsWith('/storyboard-board/build')) return Response.json({approved:state.approved??false,builtPanelIds:state.builtPanelIds??[],plan:{shots:[]}});
    if(raw.endsWith('/storyboard-board')) return Response.json({board:project.storyboardBoard??null,staleSketchPanelIds:[],staleStillShotIds:[]});
    if(raw.endsWith('/director/proposals')) return Response.json({proposals:[]});
    if(raw.endsWith('/director')) return Response.json({messages:[]});
    if(raw.endsWith('/active-work')) return Response.json({shots:[]});
    if(raw==='/api/brain/status') return Response.json({online:true});
    if(raw==='/api/gpu/busy') return Response.json({busy:null});
    throw new Error(`Unexpected read ${raw}`);
  });
  const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/director/director-sidebar','@/components/director/director-step-card',...(realDock?['@/components/director/planning-card']:[])]});
  const {ArtistWorkspace}=await runtime.load('@/components/artist-workspace');
  const draw=()=>runtime.render(ArtistWorkspace,{initialProject:project,characters:[],locations:[],ltxWorkflowPackages:{}});
  const settle=async()=>{let tree;for(let i=0;i<4;i++){tree=draw();await runtime.flushEffects();}return draw();};
  context.after(()=>{runtime.dispose();if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;});
  return {runtime,draw,settle,calls};
}
async function showSteps(client) {
  const tree = await client.settle();
  if (!sidebar(tree)) await clickRendered(renderedButton(tree, 'Steps'));
  return client.settle();
}

test('mounted Film with an online brain never automatically reads a legacy manifest or writes directions', async context=>{
  const state={rows:table()}; const client=await mount(context,film(),state);
  let tree=await client.settle();
  // This project previously reached style:bible and POSTed /bible immediately after the online read.
  noWrites(client.calls);
  assert.equal(sidebar(tree), undefined, 'step guidance stays behind its explicit Steps control');
  tree = await showSteps(client);
  assert.match(renderedText(sidebar(tree)),/Next ·\s+Film notes/);
  assert.equal(next(tree),undefined,'on a planning stage the Film next-step card leads, not a second Next bar');
  assert.equal(card(tree).props.program.current.label,'Film notes','the card reads the same program');
  for(const label of ['Brief','Look','References','Board','Still','Motion']){
    const rail=renderedNodes(tree,n=>n.props['aria-label']==='Production stages')[0];
    renderedButton(rail,label).props.onClick(); tree=await client.settle();
    tree = await showSteps(client);
    assert.match(renderedText(sidebar(tree)),/Next ·\s+Film notes/);
    /* Still and Motion before any Shot exists lead with the same card (2026-11-18): one next step, with its press, from every stage. */
    if(PLANNING_TABS.includes(label)||label==='Still'||label==='Motion'){assert.equal(next(tree),undefined,label);assert.equal(card(tree).props.program.current.label,'Film notes',label);}
    else{assert.match(renderedText(next(tree)),/Next ·\s+Film notes/,label);assert.equal(card(tree),undefined,label);}
  }
  noWrites(client.calls);
  assert.equal(client.calls.filter(call=>call.url.endsWith('/planning')).length,1,'one workspace table reading survives navigation');
});

test('a Film with a fully read historical bible never automatically writes legacy directions',async context=>{
  const project=film();project.bible={version:1,entries:projectBibleSections(projectBibleSource(project)).map(section=>({sectionSha256:section.sha256,title:section.title,digest:PROJECT_BIBLE_EMPTY_DIGEST,dropped:[],passId:'old-pass',readAt:'2026-09-29T00:00:00.000Z'}))};
  const client=await mount(context,project,{rows:table()});await client.settle();noWrites(client.calls);
});

test('mounted Film dock, sidebar and next bar share current server stages and rewind on stale notes',async context=>{
  const state={rows:table()};const client=await mount(context,film(),state);let tree=await client.settle();
  tree = await showSteps(client);
  assert.deepEqual(dock(tree).props.planningTable.stages,state.rows);
  accept(state.rows,'film-notes');dock(tree).props.onPlanningChanged();tree=await client.settle();
  assert.match(renderedText(sidebar(tree)),/Film look and style/);assert.equal(card(tree).props.program.current.label,'Film look and style');
  assert.equal(dock(tree).props.planningTable.stages[0].keys[0].acceptedId,'accepted-film-notes-');
  const rail=renderedNodes(tree,node=>node.props['aria-label']==='Production stages')[0];
  renderedButton(rail,'Brief').props.onClick();tree=await client.settle();
  tree = await showSteps(client);
  renderedButton(sidebar(tree),'Open Look').props.onClick();tree=await client.settle();
  assert.equal(renderedNodes(tree,node=>node.props['data-stage']==='look').length,1);
  noWrites(client.calls);
  tree = await showSteps(client);
  state.rows[0].keys[0]={...state.rows[0].keys[0],stale:true,status:'stale'};dock(tree).props.onPlanningChanged();tree=await client.settle();
  assert.match(renderedText(sidebar(tree)),/Next ·\s+Film notes/);assert.equal(card(tree).props.program.current.label,'Film notes');
  noWrites(client.calls);
});

test('the real Film planning dock shares its parent subscription without a second table read',async context=>{
  const client=await mount(context,film(),{rows:table()},true);const tree=await client.settle();
  assert.ok(renderedNodes(tree,n=>n.props['aria-label']==='Director planning').length);
  assert.equal(client.calls.filter(call=>call.url.endsWith('/planning')).length,1);
  noWrites(client.calls);
});

test('Film guidance follows accepted current keyed artifacts and server build approval, preserving history',()=>{
  const project=film(), rows=table();names.forEach(name=>accept(rows,name));
  const current=extra=>directorProgram(project,[],{planningStages:rows,...extra});
  assert.equal(current().current.id,'approve');
  rows[0].keys[0]={...rows[0].keys[0],status:'draft',draftIds:['new-proposal']};
  assert.equal(current().current.id,'approve','a newer proposal does not revoke a still-current accepted version');
  rows[0].keys.push(key({key:'historical',orphaned:true,status:'failed'}));
  assert.equal(current().current.id,'approve','orphaned historical keys are readable but not current requirements');
  rows.find(row=>row.stage==='film-shots').keys.push(key({key:'scene-two',status:'ready'}));
  assert.equal(current().current.id,'shots','every currently offered scene needs accepted shots');
  accept(rows,'film-shots');
  project.storyboardBoard={panels:[{id:'p1'}],approvedAt:'2026-09-30T00:00:00.000Z'};
  assert.equal(current({planningBuild:{approved:false,builtPanelIds:['p1'],plan:{shots:[]}}}).current.id,'approve','an old approvedAt flag is not current approval');
  assert.equal(current({planningBuild:{approved:true,builtPanelIds:[],plan:{shots:[]}}}).current.id,'approve','approval alone is not Build');
  assert.equal(current({planningBuild:{approved:true,builtPanelIds:['p1'],plan:{shots:[]}}}).steps.find(step=>step.id==='approve').done,true);
  rows[0].applicable=false;
  assert.equal(current().current.id,'brief','inactive source-mode history cannot finish current Film notes');
});

test('Film table errors and missing inputs never claim a completed stage; song mode retains legacy guidance',()=>{
  const project=film(),rows=table();
  const reading=directorProgram(project,[],{});assert.equal(reading.current.id,'brief');
  assert.equal(directorProgram(project,[],{planningError:'Read failed'}).current.done,false);
  accept(rows,'film-notes');rows[0].keys[0].inputsError='Current words unavailable';
  assert.equal(directorProgram(project,[],{planningStages:rows}).current.id,'brief');
  assert.equal(directorProgram({...project,song:{durationSeconds:12}},[],{planningStages:rows}).current.label,'Direction');
});

test('Film clock validity and a missing second stage name come from current owners',()=>{
  const rows=table(),project=film();accept(rows,'film-notes');accept(rows,'film-look');
  const withoutStyle=rows.filter(row=>row.stage!=='film-design-style');
  assert.match(directorProgram(project,[],{planningStages:withoutStyle}).current.ask,/Film style lock/);
  assert.equal(directorProgram({...project,targetDurationSeconds:null},[],{}).steps[0].done,true,'target length is optional');
  for(const patch of [{fps:0},{fps:undefined},{fps:24.5},{targetDurationSeconds:1},{targetDurationSeconds:NaN}]){
    const current=directorProgram({...project,...patch},[],{}).current;
    assert.equal(current.id,'song');assert.equal(current.done,false);
  }
});

test('current approved Film board stays built after exact production refinements, while missing-panel and approval guards remain',()=>{
  const rows=table();names.forEach(name=>accept(rows,name));const project=film();
  const panels=Array.from({length:4},(_,index)=>({id:`p${index+1}`,order:index,sceneNumber:index<2?1:2,beat:`Beat ${index+1}`,sketchPrompt:`Original board words ${index+1}.`,camera:'static',motion:'move',seed:index+1,subjectArrows:[],art:null,createdAt:'',updatedAt:''}));
  project.storyboardBoard={version:1,id:'board',title:'Board',panels,createdAt:'',updatedAt:''};
  project.shots=panels.map((panel,index)=>({...mkShot({id:`shot${index+1}`,index:index+1,prompt:`Reviewed production words ${index+1}.`,durationSeconds:3}),storyboardPanelId:panel.id,motionPrompt:'move',castMemberIds:[],stillDirection:artistDirection([],`Reviewed production words ${index+1}.`)}));
  const build={approved:true,builtPanelIds:panels.map(panel=>panel.id),plan:{shots:panels.map(panel=>({panelId:panel.id,prompt:panel.sketchPrompt,motionPrompt:'move',durationSeconds:3,castMemberIds:[]}))}};
  const before=structuredClone(project),read=reading=>directorProgram(project,[],{planningStages:rows,planningBuild:reading});
  const program=read(build),step=program.steps.find(step=>step.id==='approve');
  assert.equal(step.done,true,'a completed current approval/build does not require restoring original Board prompts');
  assert.notEqual(program.current?.id,'approve','production proceeds to its current media review rather than repeating Build');
  assert.doesNotMatch([...step.say,step.ask].join(' '),/refresh|reset|restor/i);
  assert.deepEqual(project,before,'progress reading must preserve accepted production words, directions, sources and history');
  assert.equal(read({...build,approved:false}).steps.find(step=>step.id==='approve').done,false,'stale or missing authoritative approval still requires review');
  assert.equal(read({...build,builtPanelIds:build.builtPanelIds.slice(0,3)}).steps.find(step=>step.id==='approve').done,false,'a genuinely unbuilt current panel cannot be marked built');
  project.storyboardBoard={...project.storyboardBoard,panels:[]};
  assert.equal(read(build).steps.find(step=>step.id==='approve').done,false,'an empty board does not complete Build');
});

test('a delayed Film table response cannot replace a newer source scope',async context=>{
  context.mock.timers.enable({apis:['setInterval']});
  let release; const pending=new Promise(resolve=>{release=resolve;});let calls=0;
  context.mock.method(globalThis,'fetch',async()=>{calls++;return calls===1?pending:Response.json({stages:[{stage:'new-current',order:1,keys:[]}]});});
  const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true});context.after(()=>runtime.dispose());
  const {usePlanningTable}=await runtime.load('@/components/director/use-planning-table');
  let latest;function Probe({revision}){latest=usePlanningTable('film',true,revision);return null;}
  runtime.render(Probe,{revision:'old'});await runtime.flushEffects();
  runtime.render(Probe,{revision:'new'});await runtime.flushEffects();runtime.render(Probe,{revision:'new'});
  assert.equal(latest.stages[0].stage,'new-current');
  release(Response.json({stages:[{stage:'old-stale',order:1,keys:[]}]}));await runtime.flushEffects();runtime.render(Probe,{revision:'new'});
  assert.equal(latest.stages[0].stage,'new-current');
});

test('same-project source refresh preserves mounted rows while withholding current guidance',async context=>{
  let release;const pending=new Promise(resolve=>{release=resolve;});let calls=0;
  context.mock.method(globalThis,'fetch',async()=>++calls===1?Response.json({stages:[{stage:'film-notes',order:1,keys:[]}]}):pending);
  const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true});context.after(()=>runtime.dispose());
  const {usePlanningTable}=await runtime.load('@/components/director/use-planning-table');let latest;
  function Probe({revision}){latest=usePlanningTable('film',true,revision);return null;}
  runtime.render(Probe,{revision:'first'});await runtime.flushEffects();runtime.render(Probe,{revision:'first'});
  const priorRows=latest.stages;assert.equal(latest.current,true);
  runtime.render(Probe,{revision:'edited'});await runtime.flushEffects();runtime.render(Probe,{revision:'edited'});
  assert.equal(latest.stages,priorRows,'read refresh does not unmount a stage or erase an edit/acceptance notice');
  assert.equal(latest.current,false,'old rows cannot finish the changed source scope');
  release(Response.json({stages:[{stage:'film-notes',order:1,keys:[]}]}));await runtime.flushEffects();runtime.render(Probe,{revision:'edited'});
  assert.equal(latest.current,true);
});
