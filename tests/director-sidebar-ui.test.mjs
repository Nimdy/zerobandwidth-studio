/**
 * THE DIRECTOR SIDEBAR (#152), mounted inside the real artist workspace: one
 * Director on every stage, a next step that opens its stage, the persisted
 * conversation, and following that moves only after a step is finished.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

const REF = (filename) => ({ filename, subfolder: "x", type: "output" });

test('Sequence editing keeps terminal planning activity in history while active unknown and unreadable activity stays in front',async context=>{
 const runtime=await componentRuntime({memoizeHooks:true,clientModules:['@/components/director/director-sidebar','@/components/director/director-live-panel','@/components/director/use-planning-execution']});
 context.after(()=>runtime.dispose());
 const {DirectorSidebar}=await runtime.load('@/components/director/director-sidebar');
 const project={...mkProject([]),kind:'visual',song:null,targetDurationSeconds:60,brief:'Existing film'},program={done:0,total:0,steps:[],current:null};
 const job=status=>({id:`planner-${status}`,projectId:project.id,stage:'film-shots',key:'',status,artifactId:null,attempts:1,createdAt:'2026-10-22T20:00:00Z',updatedAt:'2026-10-22T20:02:17Z',heartbeatAt:null});
 const draw=(jobs,error=null,editingSequence=true)=>runtime.render(DirectorSidebar,{project,program,characters:[],staleSketchPanelIds:[],planning:{},stage:'edit',selectedShot:null,collapsed:false,
  editingSequence,planningTable:{stages:jobs===null?null:[{stage:'film-shots',kind:'film.shots',keys:[{key:'',status:'ready',draftIds:[],jobs}]}],error,build:null,refresh:async()=>{}},onCollapsedChange(){},onNavigate(){},onClearSelection(){},onProjectUpdated(){}});
 const history=tree=>renderedNodes(tree,node=>node.type==='details'&&renderedText(node).trim().startsWith('Earlier planning activity'))[0];
 for(const status of ['done','failed','cancelled']) {
  const tree=draw([job(status)]),earlier=history(tree);
  assert.ok(earlier,`${status} is preserved as earlier planning activity`);assert.notEqual(earlier.props.open,true);
  assert.equal(renderedNodes(earlier,node=>node.props['aria-label']==='Planner activity').length,1);
  assert.equal(renderedNodes(tree,node=>node.props['aria-label']==='Planner activity').length,1,'there is one retained activity reader');
 }
 for(const status of ['queued','running']) {
  const tree=draw([job('done'),job(status)]);assert.equal(history(tree),undefined);
  assert.ok(renderedButton(tree,'Stop pass'),'actual queued/running cancellation stays in front');
 }
 assert.equal(history(draw([job('unknown')])),undefined,'unrecognized status is not silently classified as finished');
 assert.equal(history(draw(null)),undefined,'unread status remains in front');
 const failure=draw([job('done')],'The planning table cannot be read.');assert.equal(history(failure),undefined);
 assert.ok(renderedNodes(failure,node=>node.props.role==='alert'&&renderedText(node).includes('planning table'))[0]);
 assert.equal(history(draw([job('done')],null,false)),undefined,'other creative stages retain their existing planning presentation');
});
const builtBoard = () => ({
  version: 1, id: "b", title: "Board", createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z", approvedAt: "2026-09-02T00:00:00.000Z",
  styleContract: { version: 1, world: "a paper city", staging: "", light: "", filmLook: "", tags: "Paper cut", styleTags: "" }, styleConfirmedCandidate: "Paper cut",
  panels: [{ id: "p1", order: 0, sceneNumber: 1, beat: "beat", sketchPrompt: "a frame", seed: 1, camera: "static", subjectArrows: [],
    art: { ref: REF("p1.png"), width: 1184, height: 880, sourceSha256: "s", runId: "r" }, artRunId: null, lastRunId: null, renderError: null,
    createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z" }],
});

/** The sidebar reads the transcript and proposals; any write fails the test. */
function transcriptOnly(url, init = {}) {
  assert.equal(init.method ?? "GET", "GET", "the sidebar reads; it never writes a creative field");
  if (String(url).endsWith("/active-work")) return Response.json({ shots: [] });
  if (String(url).endsWith("/director/proposals")) return Response.json({ proposals: [] });
  if (String(url).endsWith("/api/brain/status")) return Response.json({ online: false });
  if (String(url).endsWith("/storyboard-board")) return Response.json({ board: null, staleSketchPanelIds: [], staleStillShotIds: [] });
  if (String(url).endsWith("/director")) return Response.json({ messages: [{ id: "m1", ts: "2026-09-14T10:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Saved from yesterday." }] });
  throw new Error(`unexpected request ${url}`);
}

async function workspace(context, project) {
  const client = await mountedArtistWorkspace(context, { handle: transcriptOnly, clientModules: ["@/components/director/director-sidebar", "@/components/director/director-step-card"] });
  return { runtime: client.runtime, requests: client.requests, draw: () => client.draw(project) };
}

const sidebar = tree => renderedNodes(tree, n => n.type === "aside" && n.props["aria-label"] === "Director")[0];
const stageOf = tree => renderedNodes(tree, n => n.props["data-stage"])[0]?.props["data-stage"];
async function openSteps(tree) {
  const button = renderedButton(sidebar(tree), "Steps");
  assert.ok(button, "Steps opens from the compact header without occupying the transcript");
  await button.props.onClick();
}

test("one Director sidebar on every stage replaces the Ask Director drawer and carries the saved conversation", async context => {
  // No Shots: Still and Motion show their empty states, so the stage content stays out of the way.
  const { runtime, draw, requests } = await workspace(context, { ...mkProject([]), castPolicy: "none", targetDurationSeconds: 60 });
  let tree = draw(); await runtime.flushEffects(); tree = draw();
  assert.equal(renderedNodes(tree, n => n.type === "button" && /^(Ask|Close) Director$/.test(renderedText(n))).length, 0, "no second Director surface in the header");
  for (const label of ["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"]) {
    const rail = renderedNodes(tree, n => n.props["aria-label"] === "Production stages")[0];
    await renderedButton(rail, label).props.onClick();
    tree = draw();
    assert.ok(sidebar(tree), `the Director is present on ${label}`);
  }
  await runtime.flushEffects(); tree = draw();
  assert.match(renderedText(sidebar(tree)), /Saved from yesterday\./, "the conversation is the persisted transcript");
  assert.ok(requests.some(r => r.url.endsWith("/director")), "the transcript is read from the server");
});

test("steps open on request while the sidebar hides to a rail and restores its conversation", async context => {
  const { runtime, draw } = await workspace(context, { ...mkProject([]), castPolicy: "none", targetDurationSeconds: 60, brief: "a paper city" });
  let tree = draw(); await runtime.flushEffects();
  await renderedButton(draw(), "Brief").props.onClick();
  tree = draw();
  assert.equal(stageOf(tree), "brief");
  assert.equal(renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Next step").length, 0, "step controls do not displace the transcript");
  await openSteps(tree);
  await runtime.flushEffects(); tree = draw();
  const next = renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Next step")[0];
  assert.match(renderedText(next), /Next ·\s+Direction/);
  const tabs = renderedNodes(tree, n => n.props["aria-label"] === "Production stages")[0];
  const status = label => renderedNodes(tabs, n => n.type === "button" && renderedText(n).trim() === label)[0].props["data-status"];
  assert.deepEqual([status("Brief"), status("Look"), status("Board")], ["done", "next", undefined], "the tabs read the same program as the sidebar");
  await renderedButton(next, "Open Look").props.onClick();
  tree = draw();
  assert.equal(stageOf(tree), "look", "the Director's next step navigates the workspace");

  await renderedButton(sidebar(tree), "Hide").props.onClick();
  tree = draw();
  assert.doesNotMatch(renderedText(sidebar(tree)), /Next ·/, "hidden leaves only the rail");
  const rail = renderedNodes(sidebar(tree), n => n.type === "button")[0];
  assert.match(renderedText(rail), /Director/);
  await rail.props.onClick();
  tree = draw();
  assert.ok(renderedButton(sidebar(tree), "Steps"));
  assert.equal(renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Next step").length, 0, "returning to chat keeps the steps closed");
});

test("following is explicit and only moves stages while the steps view is open", async context => {
  const empty = { ...mkProject([]), castPolicy: "none", targetDurationSeconds: 60 };
  const { runtime, draw } = await workspace(context, empty);
  let tree = draw(); await runtime.flushEffects(); tree = draw();
  assert.equal(stageOf(tree), "brief");
  await openSteps(tree);
  tree = draw(); await runtime.flushEffects(); tree = draw();
  await renderedButton(sidebar(tree), "Follow").props.onClick();
  tree = draw(); await runtime.flushEffects(); tree = draw();
  const [brief] = renderedNodes(tree, n => n.props.component === "@/components/project-brief:ProjectBrief");
  brief.props.onUpdated({ ...empty, brief: "a paper city" });
  tree = draw(); await runtime.flushEffects(); tree = draw();
  assert.equal(stageOf(tree), "look", "the finished step's stage hands over to the next step's stage");
  assert.match(renderedText(sidebar(tree)), /Moved to Look for Direction\./, "the move is said, not silent");
});

test("passive completion never navigates away from the artist's conversation or draft", async context => {
  const empty = { ...mkProject([]), castPolicy: "none", targetDurationSeconds: 60 };
  const { runtime, draw } = await workspace(context, empty);
  let tree = draw(); await runtime.flushEffects(); tree = draw();
  const [brief] = renderedNodes(tree, n => n.props.component === "@/components/project-brief:ProjectBrief");
  brief.props.onUpdated({ ...empty, brief: "a paper city" });
  tree = draw(); await runtime.flushEffects(); tree = draw();
  assert.equal(stageOf(tree), "brief", "background completion leaves the artist on their selected stage");
  assert.doesNotMatch(renderedText(sidebar(tree)), /Moved to Look/);
  assert.equal(renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Next step").length, 0);
});

test("following never leaves Still when a step finishes there", async context => {
  const building = { ...mkProject([mkShot({ id: "s1", index: 0, sceneNumber: 1, storyboardPanelId: "p1" })]), castPolicy: "none", targetDurationSeconds: 60, brief: "x", storyboardBoard: builtBoard() };
  const still = await workspace(context, building);
  let tree = still.draw(); await still.runtime.flushEffects();
  await renderedButton(still.draw(), "Still").props.onClick();
  tree = still.draw(); await still.runtime.flushEffects(); tree = still.draw();
  await openSteps(tree);
  tree = still.draw(); await still.runtime.flushEffects(); tree = still.draw();
  await renderedButton(sidebar(tree), "Follow").props.onClick();
  tree = still.draw(); await still.runtime.flushEffects(); tree = still.draw();
  assert.match(renderedText(sidebar(tree)), /Next ·\s+Stills/, "the step being finished is the still step, on Still");
  const [editor] = renderedNodes(tree, n => n.props.component === "@/components/shot-creative-editor:ShotCreativeEditor");
  editor.props.onShotUpdated({ ...building.shots[0], keyframe: REF("k.png") });
  tree = still.draw(); await still.runtime.flushEffects(); tree = still.draw();
  assert.equal(stageOf(tree), "still", "an editor that can hold unsaved work is never left on the Director's initiative");
});


test('the Film Look tab explains real stale attention while retaining the existing next status',async context=>{
 const project={...mkProject([]),kind:'visual',song:null,brief:'A source story.',targetDurationSeconds:60,storyboardBoard:null};
 const row=(stage,kind,stale=false)=>({stage,kind,applicable:true,keys:[{key:'',acceptedId:`accepted-${kind}`,status:stale?'stale':'accepted',stale,inputsError:null,orphaned:false,jobs:[]}]});
 const stages=[row('film-notes','film.notes'),row('film-look','film.look',true),row('film-design-style','film.design.style',true)];
 const client=await mountedArtistWorkspace(context,{handle:(url,init={})=>String(url).endsWith('/planning')?Response.json({projectId:project.id,stages}):transcriptOnly(url,init)});
 let tree;
 for(let count=0;count<60;count++){tree=client.draw(project);await client.runtime.flushEffects();tree=client.draw(project);if(renderedNodes(tree,node=>node.type==='button'&&renderedText(node).startsWith('Look')&&node.props['data-status']==='next').length)break;await new Promise(resolve=>setImmediate(resolve));}
 const tabs=renderedNodes(tree,node=>node.props['aria-label']==='Production stages')[0];
 const look=renderedNodes(tabs,node=>node.type==='button'&&renderedText(node).startsWith('Look'))[0];
 assert.equal(look.props['data-status'],'next','stale Look remains incomplete');
 const {directorProgram}=await import("@/lib/director/program");
 const actualSay=directorProgram(project,[],{planningStages:stages}).current.say.join(" ");
 assert.ok(look.props.title.includes(actualSay),"the tab title carries the existing canonical current-state explanation");
 assert.match(renderedText(look),/Needs attention/);
 const brief=renderedNodes(tabs,node=>node.type==='button'&&renderedText(node).trim()==='Brief')[0];assert.equal(brief.props['data-status'],'done');assert.doesNotMatch(renderedText(brief),/Needs attention/);
 assert.ok(client.requests.every(row=>(row.options.method??'GET')==='GET'),'status rendering does not change any artist record');
});


test('the Edit companion keeps its draft and reading position mounted while hidden observation pauses and reopening fresh-reads',async context=>{
 context.mock.timers.enable({apis:['setInterval']});
 let reads=0,writes=0,collapsed=false,blockResume=false,releaseResume;
 const resumed=new Promise(resolve=>{releaseResume=resolve;});
 const current=()=>({messages:[],question:null,summary:'An existing saved cut.',state:{artifacts:[],proofAuthorizations:[],proofs:[],planningStages:[],error:null}});
 context.after(()=>releaseResume(Response.json(current())));
 context.mock.method(globalThis,'fetch',async(url,init={})=>{
  if((init.method??'GET')!=='GET')writes++;
  assert.equal(init.method??'GET','GET');
  if(String(url).endsWith('/director/proposals'))return Response.json({proposals:[]});
  assert.ok(String(url).endsWith('/director'));reads++;
  return blockResume?resumed:Response.json(current());
 });
 const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/director/director-sidebar','@/components/director/use-director-conversation']});
 context.after(()=>runtime.dispose());
 const {DirectorSidebar}=await runtime.load('@/components/director/director-sidebar');
 const project={...mkProject([]),id:'companion-draft-project',kind:'visual',song:null},program={done:2,total:2,steps:[],current:null};
 const draw=()=>runtime.render(DirectorSidebar,{project,program,characters:[],staleSketchPanelIds:[],planning:{},stage:'edit',selectedShot:null,collapsed,
  editingSequence:true,onCollapsedChange:value=>{collapsed=value;},onNavigate(){},onClearSelection(){},onProjectUpdated(){}});
 for(let tick=0;tick<4;tick++){draw();await runtime.flushEffects();}
 const textarea=()=>renderedNodes(draw(),node=>node.type==='textarea')[0];
 textarea().props.onChange({target:{value:'Trim this selected clip after the gesture.'}});
 const history=()=>renderedNodes(draw(),node=>node.props['aria-label']==='Director conversation history')[0];
 const pane={scrollTop:260,scrollHeight:1000,clientHeight:200,clientWidth:320,scrollTo(value){this.scrollTop=value.top;}};
 history().props.ref.current=pane;history().props.onScroll({currentTarget:pane});
 const before=reads;
 await renderedButton(draw(),'Hide').props.onClick();
 assert.equal(collapsed,true);assert.equal(renderedNodes(draw(),node=>node.type==='textarea').length,1,'one kept conversation, with no expanded-modal copy');
 await runtime.flushEffects();
 pane.scrollTop=0;history().props.onScroll({currentTarget:pane});
 assert.equal(textarea().props.value,'Trim this selected clip after the gesture.');
 assert.ok(renderedNodes(draw(),node=>node.props.style?.display==='none')[0],'the kept conversation is visually collapsed');
 context.mock.timers.tick(15_000);await runtime.flushEffects();draw();
 assert.equal(reads,before,'a hidden kept companion does not periodically reread the full transcript');
 blockResume=true;
 await renderedNodes(draw(),node=>node.type==='button'&&node.props['aria-label']==='Expand Director')[0].props.onClick();
 draw();await runtime.flushEffects();
 assert.equal(textarea().props.value,'Trim this selected clip after the gesture.');assert.equal(reads,before+1,'reopening asks the same store for one fresh activation read');
 assert.ok(renderedNodes(draw(),node=>node.props.role==='status'&&node.props['aria-label']==='Director conversation refresh')[0],'cached material has an honest refresh status until the current read finishes');
 assert.equal(renderedButton(draw(),'Send').props.disabled,true,'a cached review cannot be submitted as current during the measured refresh');
 await textarea().props.onKeyDown({key:'Enter',shiftKey:false,preventDefault(){}});await runtime.flushEffects();
 assert.equal(writes,0,'Enter uses the same current-reading gate as the disabled Send control');
 releaseResume(Response.json(current()));await runtime.flushEffects();draw();
 assert.equal(renderedNodes(draw(),node=>node.props['aria-label']==='Director conversation refresh').length,0);
 assert.equal(renderedButton(draw(),'Send').props.disabled,false,'the retained unsent draft becomes sendable after the fresh observation');
 assert.equal(pane.scrollTop,260,'reopening the actual kept sidebar restores its visible reading position after hidden layout clamps it');
 assert.equal(renderedNodes(draw(),node=>node.type==='button'&&renderedText(node).trim()==='Steps').length,0);
 assert.equal(renderedNodes(draw(),node=>node.type==='button'&&renderedText(node).trim()==='Expand').length,0,'Edit has one companion, not a second modal conversation');
});

/*
 * ONE COUNT (owner's film, 2026-11-19): the Director's header said "1 of 9 steps done" over a next-step card saying
 * "Step 1 of 7". A Film's header now says the card's own step, read from the one `filmCardStep`. Break-tested on the
 * Spark: with the header counting the Director program's nine steps again, this test fails.
 */
test("a Film's Director header says the next-step card's own step, never a second count", async context => {
  const runtime = await componentRuntime({ memoizeHooks: true, clientModules: ["@/components/director/director-sidebar", "@/components/director/director-live-panel",
    "@/components/director/use-planning-execution", "@/components/director/use-director-conversation", "@/components/director/use-location-angles"] });
  context.after(() => runtime.dispose());
  const { DirectorSidebar } = await runtime.load("@/components/director/director-sidebar");
  const { directorProgram } = await import("@/lib/director/program");
  const { filmCardStep, filmStepWords } = await import("@/lib/director/film-next-step");
  const project = { ...mkProject([]), kind: "visual", song: null, targetDurationSeconds: 180, treatment: "She walks one road through the year." };
  const key = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
    findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
  const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
  const stages = [row("film-notes", [key({ status: "accepted", acceptedId: "n", acceptedVersion: 1 })]), row("film-look", [key({})])];
  const program = directorProgram(project, [], { planningStages: stages });
  const table = { current: true, stages, error: null, build: null, refresh: async () => {} };
  const draw = (collapsed) => runtime.render(DirectorSidebar, { project, program, characters: [], staleSketchPanelIds: [], planning: {}, stage: "board", selectedShot: null, collapsed,
    planningTable: table, onCollapsedChange() {}, onNavigate() {}, onClearSelection() {}, onProjectUpdated() {} });
  const card = filmCardStep({ project, snapshot: null, stages, program, tab: "board" });
  assert.equal(filmStepWords(card), "Step 2 of 7 · Look", "the card's step");
  assert.notEqual(program.total, 7, "the Director's own walk has more steps than the workspace's seven");
  const tree = draw(false);
  const walk = renderedNodes(tree, node => node.props?.["data-director-walk"] === "")[0];
  assert.equal(renderedText(walk), "Step 2 of 7 · Look", "the header says the card's step");
  assert.doesNotMatch(renderedText(sidebar(tree)), new RegExp(`of ${program.total} steps`), "and no second count");
  const folded = renderedNodes(draw(true), node => node.type === "button" && /Expand Director/.test(node.props["aria-label"] ?? ""))[0];
  assert.match(renderedText(folded), /2\/7/, "folded, the same step");
});

/*
 * THE GLASS BOX READS THE HEADER'S OWN STEP (wave 2, FR6). The Operations Glass Box cannot compute the card's step from
 * its read-only overview, so the header publishes the step it shows, and withdraws it when it goes.
 */
test("the Director header publishes the very step it shows for the Glass Box, and withdraws it when it goes", async context => {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/director-sidebar", "@/components/director/director-live-panel",
    "@/components/director/use-planning-execution", "@/components/director/use-director-conversation", "@/components/director/use-location-angles", "@/components/director/use-film-card-step"] });
  context.after(() => runtime.dispose());
  context.mock.method(globalThis, "fetch", async () => new Response("offline", { status: 503 }));
  const { DirectorSidebar } = await runtime.load("@/components/director/director-sidebar");
  const { useFilmCardStep } = await runtime.load("@/components/director/use-film-card-step");
  const { directorProgram } = await import("@/lib/director/program");
  const project = { ...mkProject([]), id: "published-film", kind: "visual", song: null, targetDurationSeconds: 180, treatment: "She walks one road through the year." };
  const key = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
    findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
  const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
  const stages = [row("film-notes", [key({ status: "accepted", acceptedId: "n", acceptedVersion: 1 })]), row("film-look", [key({})])];
  const program = directorProgram(project, [], { planningStages: stages });
  const table = { current: true, stages, error: null, build: null, refresh: async () => {} };
  const props = { project, program, characters: [], staleSketchPanelIds: [], planning: {}, stage: "board", selectedShot: null, collapsed: false,
    planningTable: table, onCollapsedChange() {}, onNavigate() {}, onClearSelection() {}, onProjectUpdated() {} };
  function Probe() { return { type: "span", props: { "data-published": "", children: useFilmCardStep(project.id)?.words ?? "none" } }; }
  const both = () => runtime.render(() => [{ type: DirectorSidebar, props, key: "sidebar" }, { type: Probe, props: {}, key: "probe" }], {});
  both(); await runtime.flushEffects();
  const tree = both();
  const walk = renderedText(renderedNodes(tree, node => node.props?.["data-director-walk"] === "")[0]);
  const published = renderedText(renderedNodes(tree, node => node.props?.["data-published"] === "")[0]);
  assert.equal(walk, "Step 2 of 7 · Look");
  assert.equal(published, walk, "the Glass Box reads exactly the header's step");
  runtime.render(Probe, {}); await runtime.flushEffects();
  assert.equal(renderedText(runtime.render(Probe, {})), "none", "withdrawn when the panel goes");
});
