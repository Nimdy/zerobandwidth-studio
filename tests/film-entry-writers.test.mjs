import test from 'node:test';
import assert from 'node:assert/strict';
import {componentRuntime,clickRendered,renderedButton,renderedNodes,renderedText} from './component-runtime.mjs';
import {mkProject} from './helpers.mjs';
import {emptyStoryboardStyleContract} from '../lib/projects/storyboard-style-contract.ts';
const component=(tree,name)=>renderedNodes(tree,n=>n.props.component===name);
const board=()=>({version:1,id:'board',title:'Kept board',panels:[],casting:[],concepts:[],styleContract:{...emptyStoryboardStyleContract(),world:'An existing room'},updatedAt:'2026-09-30T00:00:00.000Z'});
const film=()=>mkProject([],{kind:'visual',song:null,brief:'Two friends wait.',treatment:'# Hall\r\nExact source.  ',storyboardBoard:board()});
async function workspace(t,project){
 const runtime=await componentRuntime({clientModules:['@/components/project-brief','@/components/storyboard/storyboard-board','@/components/storyboard/storyboard-generate-panel']});t.after(()=>runtime.dispose());
 const {ArtistWorkspace}=await runtime.load('@/components/artist-workspace');
 const draw=()=>runtime.render(ArtistWorkspace,{initialProject:project,characters:[],locations:[],ltxWorkflowPackages:{}});
 const stage=async name=>{await clickRendered(renderedButton(renderedNodes(draw(),n=>n.props['aria-label']==='Production stages')[0],name));return draw();};
 return{draw,stage};
}
test('Director Film uses Film planners while Advanced retains the actual legacy entries and history',async t=>{
 t.mock.method(globalThis,'fetch',()=>assert.fail('Navigation must not mutate or fetch without committed effects'));
 const project=film();project.storyboardBoard.directions={version:1,chosenOptionId:'old-choice',options:[]};const original=structuredClone(project);
 const {draw,stage}=await workspace(t,project);
 let tree=await stage('Brief');assert.equal(component(tree,'@/components/project-bible-read:ProjectBibleRead').length,0);assert.ok(renderedButton(tree,'Edit treatment'));
 tree=await stage('Look');assert.equal(component(tree,'@/components/storyboard/direction-options:DirectionOptions').length,0);assert.equal(component(tree,'@/components/storyboard/storyboard-style-contract-editor:StoryboardStyleContractEditor').length,0);
 assert.equal(component(tree,'@/components/director/director-proposals:DirectorProposals').length,0);assert.equal(component(tree,'@/components/director/planning-card:PlanningCard').length,1);
 tree=await stage('Board');assert.doesNotMatch(renderedText(tree),/Start the board|Write 9 panels/);
 /* Director Film's Board is the film's timeline (2026-11-18): the board's sketch pass, animatic, sheet and build live inside it; no hand board, no Add panel. */
 assert.equal(component(tree,'@/components/timeline/film-timeline:FilmTimeline').length,1,'the timeline is the stage');assert.equal(component(tree,'@/components/timeline/film-timeline:FilmTimeline')[0].props.project.storyboardBoard,project.storyboardBoard);
 assert.equal(renderedNodes(tree,n=>n.props['aria-label']==='Board title').length,0,'the hand board is not mounted');assert.equal(renderedNodes(tree,n=>n.type==='button'&&renderedText(n).trim()==='Add panel').length,0);
 assert.equal(component(tree,'@/components/storyboard/storyboard-style-bakeoff:StoryboardStyleBakeoff').length,0);
 const dock=component(tree,'@/components/director/planning-card:PlanningCard')[0];assert.equal(dock.props.proposals,null);
 tree=await stage('References');assert.equal(component(tree,'@/components/storyboard/cast-design:CastDesign')[0].props.allowProposals,false);
 await clickRendered(renderedButton(draw(),'Advanced'));
 tree=await stage('Brief');assert.equal(component(tree,'@/components/project-bible-read:ProjectBibleRead').length,1);
 tree=await stage('Look');assert.equal(component(tree,'@/components/storyboard/direction-options:DirectionOptions').length,1);assert.equal(component(tree,'@/components/storyboard/storyboard-style-contract-editor:StoryboardStyleContractEditor').length,1);
 tree=await stage('Board');assert.ok(renderedButton(tree,'Write 9 panels'));assert.equal(component(tree,'@/components/storyboard/storyboard-style-bakeoff:StoryboardStyleBakeoff').length,1);
 for(const name of ['StoryboardSketchPass','StoryboardAnimatic','StoryboardSheetEditor','StoryboardBuildPanel'])assert.equal(renderedNodes(tree,n=>String(n.props.component).endsWith(':'+name)).length,1,name+' remains in Advanced');
 assert.ok(renderedButton(tree,'Add panel'),'a hand board keeps its manual panel owner in Advanced');assert.equal(component(tree,'@/components/timeline/film-timeline:FilmTimeline').length,1,"Advanced shows the film's own board too, the hand board beside it in a fold (owner, 2026-12-05)");
 tree=await stage('References');assert.equal(component(tree,'@/components/storyboard/cast-design:CastDesign')[0].props.allowProposals,true);
 assert.equal(component(tree,'@/components/advanced/shot-overview:ShotOverview')[0].props.emptyNote,true,'References says when there are no shots');
 tree=await stage('Still');assert.equal(component(tree,'@/components/advanced/shot-overview:ShotOverview')[0].props.emptyNote,false,"a film's Still says it once, in its own empty card (owner, 2026-12-05)");
 tree=await stage('Edit');assert.equal(renderedNodes(tree,n=>n.props?.['data-film-no-shots']==='edit').length,1,'a film with no shots has nothing to cut: one card');assert.equal(component(tree,'@/components/editor/edit-sequence-editor:EditSequenceEditor').length,0,'no empty cut, player or trim tools');assert.equal(component(tree,'@/components/export-panel:ExportPanel').length,0);assert.equal(component(tree,'@/components/advanced/shot-overview:ShotOverview')[0].props.emptyNote,false,'and the shot strip does not say it again');
 assert.deepEqual(project,original,'visibility never changes accepted histories or source');
});
test('song Director keeps the board writer and dispatches the same scoped generate request',async t=>{
 const project={...film(),song:{durationSeconds:12}},calls=[];
 t.mock.method(globalThis,'fetch',async(url,options={})=>{calls.push({url,method:options.method??'GET',body:options.body?JSON.parse(options.body):null});if(options.method==='POST')return Response.json({panels:[],notes:[]});return Response.json({board:project.storyboardBoard});});
 const {stage}=await workspace(t,project);let tree=await stage('Brief');assert.equal(component(tree,'@/components/project-bible-read:ProjectBibleRead').length,1);
 tree=await stage('Look');assert.equal(component(tree,'@/components/storyboard/storyboard-style-contract-editor:StoryboardStyleContractEditor').length,1);
 tree=await stage('Board');await clickRendered(renderedButton(tree,'Write 9 panels'));
 assert.deepEqual(calls,[{url:'/api/projects/p/storyboard-board/generate',method:'POST',body:{concept:'Two friends wait.',sceneCount:3,panelsPerScene:3}},{url:'/api/projects/p/storyboard-board',method:'GET',body:null}]);
});
test('Film keeps the exact treatment writer while hiding its legacy reading entry',async t=>{
 const project=film(),calls=[];t.mock.method(globalThis,'fetch',async(url,options)=>{calls.push({url,method:options.method,body:JSON.parse(options.body)});return Response.json({project:{...project,...calls.at(-1).body}});});
 const {draw,stage}=await workspace(t,project);let tree=await stage('Brief');await clickRendered(renderedButton(tree,'Edit treatment'));tree=draw();
 const raw='  # Hall\r\n'+('exact words 🛰️  \r\n'.repeat(400));
 renderedNodes(tree,n=>n.props['aria-label']==='Treatment')[0].props.onChange({target:{value:raw}});tree=draw();
 assert.doesNotMatch(renderedText(tree),/card, worlds and casting still read the first/);
 await clickRendered(renderedButton(tree,'Save treatment'));assert.deepEqual(calls,[{url:'/api/projects/p',method:'PATCH',body:{treatment:raw}}]);
});
test('hiding the old cast proposal preserves existing card inspection and explicit drawing',async t=>{
 const runtime=await componentRuntime({clientModules:['@/components/storyboard/cast-design','@/components/storyboard/direction-status','@/components/run-live-status']});t.after(()=>runtime.dispose());
 const {CastDesign}=await runtime.load('@/components/storyboard/cast-design'),project=film();
 project.storyboardBoard.casting=[{id:'card',kind:'character',status:'proposed',name:'Friend',role:'friend',subject:'a person',description:'Saved description',picture:'Saved picture',officialId:null,proofConceptId:null,candidateConceptIds:[]}];
 const calls=[],planning={drawing:[],actions:{drawCandidates:async(id,options)=>{calls.push({kind:'draw',id,options});return{total:3,failures:[]};},proposeCasting:async()=>{calls.push({kind:'propose'});return{people:1,places:0};}}};
 const draw=allowProposals=>runtime.render(CastDesign,{project,planning,allowProposals});
 let tree=draw(false);assert.equal(renderedNodes(tree,n=>n.type==='button'&&/Propose (the cast|again)/.test(renderedText(n))).length,0);
 assert.equal(renderedNodes(tree,n=>n.props['aria-label']==='Friend card').length,1);assert.ok(renderedButton(tree,'Edit the words'));
 await clickRendered(renderedButton(tree,'Draw three · GPU'));assert.deepEqual(calls,[{kind:'draw',id:'card',options:{redraw:false}}]);
 tree=draw(true);await clickRendered(renderedButton(tree,'Propose again (official cards stay)'));assert.equal(calls.at(-1).kind,'propose');
});


test('Board sheet duration names the existing timing source for Film, song and narration',async t=>{
 t.mock.method(globalThis,'fetch',()=>assert.fail('Rendering the sheet must not write'));
 const runtime=await componentRuntime({clientModules:['@/components/storyboard/storyboard-board','@/components/storyboard/storyboard-sheet-editor']});t.after(()=>runtime.dispose());
 const {StoryboardBoard}=await runtime.load('@/components/storyboard/storyboard-board');
 const cases=[
  {song:null,voiceover:null,targetDurationSeconds:11,want:/under the target length by 0:11/},
  {song:{durationSeconds:17},voiceover:null,targetDurationSeconds:11,want:/under the song by 0:17/},
  {song:null,voiceover:{durationSeconds:13},targetDurationSeconds:11,want:/under the narration by 0:13/},
  {song:{durationSeconds:0},voiceover:{durationSeconds:13},targetDurationSeconds:11,want:/under the narration by 0:13/},
  {song:{durationSeconds:17},voiceover:{durationSeconds:13},targetDurationSeconds:11,want:/under the song by 0:17/},
  {song:null,voiceover:null,targetDurationSeconds:null,want:null},
 ];
 for(const {want,...timing} of cases){const project={...film(),...timing};const tree=runtime.render(StoryboardBoard,{project,onProjectChanged:()=>{},showPlanningWriters:false});const text=renderedText(tree).replace(/\s+/g,' ');if(want)assert.match(text,want);else assert.doesNotMatch(text,/under the (song|narration|target length) by/);}
});
