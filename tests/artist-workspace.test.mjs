import assert from "node:assert/strict";
import { test } from "node:test";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

async function workspace(t, project, options = {}) {
  const runtime = await componentRuntime({ clientModules: ["@/components/artist-workspace"], ...options });
  t.after(() => runtime.dispose());
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const draw = (initialProject = project) => runtime.render(ProjectWorkspace, { initialProject, ltxWorkflowPackages: {} });
  return { runtime, draw };
}

test("project opens one artist workspace with the seven creative stages and no competing face", async t => {
  const { draw } = await workspace(t, mkProject([], { name: "A handmade world" }));
  let tree = draw();
  const rail = renderedNodes(tree, n => n.props["aria-label"] === "Production stages")[0];
  assert.ok(rail, "the mounted project route exposes the production sequence");
  assert.deepEqual(renderedNodes(rail, n => n.type === "button").map(n => renderedText(n).trim()), ["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"]);
  assert.doesNotMatch(renderedText(tree), /Which face of the project|Every tab and every dial/);
  await renderedButton(rail, "Board").props.onClick();
  tree = draw();
  assert.equal(renderedNodes(tree, n => n.props["data-stage"] === "board").length, 1);
  assert.equal(renderedNodes(tree, n => n.props["data-stage"] === "brief").length, 0);
});

test('Director and Advanced keep the same Editor selection reader and Review in Editor navigates without an edit',async t=>{
 const sequence={version:1,id:'workspace-sequence',name:'Current cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]};
 const editor={version:1,revision:7,cursor:'current-entry',history:[{id:'current-entry',parentId:null,label:'Start',createdAt:'2026-10-22T22:00:00Z',sequence}],redoIds:[],versions:[],exports:[],requests:[]};
 const project=mkProject([mkShot()],{editor}),before=structuredClone(project),{draw}=await workspace(t,project,{memoizeHooks:true});
 await clickRendered(renderedButton(draw(),'Edit'));
 const leaf=name=>renderedNodes(draw(),node=>node.props.component===name)[0];
 const current=()=>leaf('@/components/editor/edit-sequence-editor:EditSequenceEditor');
 const side=()=>leaf('@/components/director/director-sidebar:DirectorSidebar') ?? renderedNodes({type:'slot',props:{children:current()?.props.directorCompanion}},node=>node.props.getEditorContext&&node.props.program)[0];
 const selected={version:1,sequenceId:sequence.id,revision:7,entryId:editor.cursor,expected:'a'.repeat(64),frame:17,selectedInstanceId:null,sourceSelection:null};
 const register=current().props.onContextReader;register(()=>selected);
 assert.equal(side().props.editingSequence,true);assert.deepEqual(side().props.getEditorContext(),selected);
 await clickRendered(renderedButton(draw(),'Advanced'));
 assert.equal(current().props.project.editor,editor,'both surfaces receive the same canonical sequence history');
 await clickRendered(renderedButton(draw(),'Director'));
 assert.deepEqual(side().props.getEditorContext(),selected,'returning to Director retains the selected view reader');
 await clickRendered(renderedButton(draw(),'Board'));
 assert.equal(side().props.getEditorContext(),null,'a different stage cannot pretend an Editor selection is active');
 side().props.onReviewInEditor(selected);
 assert.equal(renderedNodes(draw(),node=>node.props['data-stage']==='edit').length,1);
 assert.deepEqual(current().props.reviewTarget.context,selected);
 assert.deepEqual(project,before,'navigation does not alter sequence, media or acceptance');
});

test('the active sequence header uses the shared cut duration in Director and Advanced while Shot timeline retains its own duration',async t=>{
 const ref={filename:'kept-take.mp4',subfolder:'tests',type:'output'},source={ref,clipRunId:'kept-run',sha256:'a'.repeat(64),byteLength:100,frameCount:800,fpsNumerator:24,fpsDenominator:1};
 const shot={...mkShot({id:'kept-shot',clip:ref,clipRunId:source.clipRunId,durationSeconds:31.625}),clipEdit:{version:1,source,inFrame:0,outFrame:759,holdFrames:0,outputFps:24}};
 const sequence={version:1,id:'header-sequence',name:'Current assembly',fps:24,width:1920,height:1080,sources:[{...source,id:'imported',label:'Kept take',kind:'video',shotId:shot.id,hasAudio:false}],
  tracks:[{id:'v1',kind:'video',label:'V1 main',order:0,muted:false,solo:false,locked:false,gain:1}],
  instances:[{id:'instance',sourceId:'imported',trackId:'v1',startFrame:0,inFrame:0,outFrame:765,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1}]};
 const editor={version:1,revision:30,cursor:'current',history:[{id:'current',parentId:null,label:'Saved cut',createdAt:'2026-10-22T22:00:00Z',sequence}],redoIds:[],versions:[],exports:[],requests:[]};
 const project=mkProject([shot],{timelineEditMode:{version:1,fps:24},editor}),before=structuredClone(project),{draw}=await workspace(t,project,{memoizeHooks:true});
 const header=()=>renderedNodes(draw(),node=>node.type==='header')[0];
 await clickRendered(renderedButton(draw(),'Edit'));
 assert.match(renderedText(header()).replace(/\s+/g,' '),/31\.875s sequence/);
 assert.doesNotMatch(renderedText(header()),/31\.625/);
 await clickRendered(renderedButton(draw(),'Advanced'));
 assert.match(renderedText(header()).replace(/\s+/g,' '),/31\.875s sequence/);
 await clickRendered(renderedButton(draw(),'Shot timeline'));
 assert.match(renderedText(header()).replace(/\s+/g,' '),/31\.625s cut/);
 await clickRendered(renderedButton(draw(),'Sequence editor'));
 assert.match(renderedText(header()).replace(/\s+/g,' '),/31\.875s sequence/);
 assert.deepEqual(project,before,'view metadata does not convert either cut or alter sources');
});

test("dashboard offers the same resume stage as the project and searches actual project words", async t => {
  const projects = [mkProject([], { id: "paper", name: "Paper city", brief: "Hand-cut rooftops" }), mkProject([], { id: "photo", name: "Morning", brief: "Photographs of the dunes" })];
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { ProjectDashboard } = await runtime.load("@/components/project-dashboard");
  const draw = () => runtime.render(ProjectDashboard, { initialProjects: projects, characters: [], staleSketchPanelIdsByProject: {} });
  let tree = draw();
  const search = renderedNodes(tree, n => n.props["aria-label"] === "Find a project")[0];
  assert.ok(search, "the studio can find a project by its name or brief");
  search.props.onChange({ target: { value: "dunes" } });
  tree = draw();
  assert.match(renderedText(tree), /Morning/);
  assert.doesNotMatch(renderedText(tree), /Paper city/);
  const card = renderedNodes(tree, n => n.type === "a" && n.props.href === "/projects/photo")[0];
  /* A brief alone is still the Brief step (2026-11-16): both the card and the workspace say Brief. */
  assert.match(renderedText(card), /Continue\s+Brief/);
  const project = await workspace(t, projects[1]);
  assert.equal(renderedNodes(project.draw(), n => n.props["data-stage"] === "brief").length, 1);
});

test("each creative stage mounts its existing writer once and propagates saved state", async t => {
  const project = mkProject([mkShot()], { brief: "A paper city" });
  project.storyboardBoard = { version: 1, id: "board", panels: [], styleContract: null };
  const { draw } = await workspace(t, project);
  const leaf = (tree, name) => renderedNodes(tree, n => n.props.component === name);
  async function stage(label) { await renderedButton(draw(), label).props.onClick(); return draw(); }
  let tree = await stage("Look");
  const [look] = leaf(tree, "@/components/storyboard/storyboard-style-contract-editor:StoryboardStyleContractEditor");
  assert.ok(look);
  const saved = { ...project.storyboardBoard, styleContract: { version: 3, world: "Paper towers" } };
  look.props.onSaved(saved);
  tree = await stage("Board");
  const [board] = leaf(tree, "@/components/storyboard/storyboard-board:StoryboardBoard");
  assert.equal(board.props.showStyleEditor, false, "the board cannot mount a competing manual look editor");
  assert.deepEqual(board.props.project.storyboardBoard, saved);
  assert.equal(leaf(tree, "@/components/storyboard/storyboard-style-contract-editor:StoryboardStyleContractEditor").length, 0);
  board.props.onBoardChanged({ ...saved, title: "New board title" });
  tree = await stage("Still");
  const [editor] = leaf(tree, "@/components/shot-creative-editor:ShotCreativeEditor");
  assert.equal(editor.props.project.storyboardBoard.title, "New board title");
  const queues = leaf(tree, "@/components/project-render-queue:ProjectRenderQueue");
  assert.equal(queues.length, 1); assert.equal(queues[0].props.only, "keyframes");
  tree = await stage("Brief");
  assert.equal(leaf(tree, "@/components/project-brief:ProjectBrief").length, 1);
  /* Since 2026-11-16 the Brief step's sound is one card (length, song, voiceover); its rows are held in tests/project-sound-card.test.mjs. */
  const sound = leaf(tree, "@/components/project-sound-card:ProjectSoundCard");
  assert.equal(sound.length, 1); assert.equal(sound[0].props.project.id, project.id);
  assert.equal(renderedNodes(tree, n => n.type === "button" && renderedText(n).trim() === "Plan with Director").length, 0, "planning lives in the Director sidebar now (#156)");
  assert.equal(leaf(tree, "@/components/director/director-sidebar:DirectorSidebar").length, 1);
});

test("on References every action the planning card settles moves the roster's planning stamp, so accepted places are read again when no board moved", async t => {
  const project = mkProject([], { brief: "A paper city" });
  project.storyboardBoard = { version: 1, id: "board", panels: [], casting: [], styleContract: null, updatedAt: "t1" };
  const { draw } = await workspace(t, project);
  await renderedButton(draw(), "References").props.onClick();
  const leaf = (name) => renderedNodes(draw(), n => n.props.component === name);
  const [card] = leaf("@/components/director/planning-card:PlanningCard");
  assert.equal(card?.props.focus, "references", "the Director's planning card is on References");
  const [roster] = leaf("@/components/references/project-roster:ProjectRoster");
  assert.equal(typeof roster.props.planningStamp, "number");
  const stamp = roster.props.planningStamp;
  card.props.onPlanningChanged();
  card.props.onPlanningChanged();
  const [after] = leaf("@/components/references/project-roster:ProjectRoster");
  assert.equal(after.props.planningStamp, stamp + 2, "each settled action moves it");
  assert.equal(after.props.project.storyboardBoard.updatedAt, "t1", "and the board did not");
});

test("opening the Look and adding a shot use their existing scoped writers without rendering", async t => {
  const project = mkProject([], { brief: "A quiet place" });
  const board = { version: 1, id: "new-board", panels: [] };
  const created = mkShot({ id: "created" });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    calls.push({ url, method: options.method, body: JSON.parse(options.body) });
    if (url.endsWith("/storyboard-board")) return Response.json({ board });
    assert.ok(url.endsWith("/shots")); return Response.json({ shot: created });
  });
  const { draw } = await workspace(t, project);
  /* A brief-only piece opens on Brief since 2026-11-16; the artist opens Look. */
  await renderedButton(draw(), "Look").props.onClick();
  await clickRendered(renderedButton(draw(), "Start the project look"));
  const look = renderedNodes(draw(), n => n.props.component === "@/components/storyboard/storyboard-style-contract-editor:StoryboardStyleContractEditor")[0];
  assert.equal(look.props.board.id, board.id);
  await clickRendered(renderedButton(draw(), "Add shot"));
  const editor = renderedNodes(draw(), n => n.props.component === "@/components/shot-creative-editor:ShotCreativeEditor")[0];
  assert.equal(editor.props.shot.id, created.id);
  assert.deepEqual(calls.map(c => c.method), ["POST", "POST"]);
  assert.deepEqual(calls.map(c => c.body), [{ title: "Storyboard" }, {}]);
  assert.equal(calls.some(c => /render/.test(c.url)), false);
});

test("the Director's planning is a dock holding the proposals on Brief, References and Board, and the stage itself on Look", async t => {
  const project = mkProject([], { brief: "A paper city" });
  project.storyboardBoard = { version: 1, id: "board", panels: [], casting: [], styleContract: null, updatedAt: "t1" };
  const { draw } = await workspace(t, project);
  const leaf = (name) => renderedNodes(draw(), n => n.props.component === name);
  for (const [label, docked] of [["Brief", true], ["Look", false], ["References", true], ["Board", true]]) {
    await renderedButton(draw(), label).props.onClick();
    const [card] = leaf("@/components/director/planning-card:PlanningCard");
    assert.equal(card?.props.docked, docked, `${label}: ${docked ? "docked" : "open, as the stage"}`);
    const outside = leaf("@/components/director/director-proposals:DirectorProposals");
    if (docked) {
      assert.equal(outside.length, 0, `${label}: no proposals above the stage's own work`);
      assert.equal(card.props.proposals?.props.stage, label.toLowerCase(), `${label}: the proposals for this stage are inside the dock`);
      assert.ok(card.props.proposals.props.planning, "with the shared planning actions");
    } else {
      assert.equal(outside.length, 1, "Look keeps its proposals above the pitches");
      assert.equal(card.props.proposals, null);
    }
  }
});


test('the Edit companion starts collapsed, shares one slot across modes, and preserves selection while resized',async t=>{
 const sequence={version:1,id:'companion-cut',name:'Companion cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]};
 const editor={version:1,revision:4,cursor:'saved',history:[{id:'saved',parentId:null,label:'Saved',createdAt:'2026-10-22T22:00:00Z',sequence}],redoIds:[],versions:[],exports:[]};
 const project=mkProject([mkShot()],{editor}),{draw}=await workspace(t,project,{memoizeHooks:true});
 await clickRendered(renderedButton(draw(),'Edit'));
 const editorNode=()=>renderedNodes(draw(),node=>node.props.component==='@/components/editor/edit-sequence-editor:EditSequenceEditor')[0];
 const slot=()=>({type:'slot',props:{children:editorNode().props.directorCompanion}});
 const side=()=>renderedNodes(slot(),node=>!!node.props.getEditorContext&&!!node.props.program)[0];
 assert.equal(editorNode().props.directorCollapsed,true,'Edit gives the film the foreground until the artist opens Director');
 assert.equal(side().props.collapsed,true);
 assert.equal(renderedNodes(draw(),node=>node.props.component==='@/components/director/director-sidebar:DirectorSidebar').length,0,'there is no global duplicate beside the Editor slot');
 assert.equal(renderedNodes(draw(),node=>node.props['aria-label']==='Shots in film order'||node.props['aria-label']==='Production rail').length,0);
 side().props.onCollapsedChange(false);
 const separator=()=>renderedNodes(slot(),node=>node.props.role==='separator')[0];
 assert.equal(separator().props['aria-valuemin'],300);assert.equal(separator().props['aria-valuemax'],420);
 separator().props.onKeyDown({key:'Home',preventDefault(){}});assert.equal(separator().props['aria-valuenow'],300);
 separator().props.onKeyDown({key:'End',preventDefault(){}});assert.equal(separator().props['aria-valuenow'],420);
 const selected={version:1,sequenceId:sequence.id,revision:4,entryId:'saved',expected:'a'.repeat(64),frame:12,selectedInstanceId:null,sourceSelection:null};
 editorNode().props.onContextReader(()=>selected);
 await clickRendered(renderedButton(draw(),'Advanced'));
 assert.equal(editorNode().props.directorCollapsed,false);assert.deepEqual(side().props.getEditorContext(),selected);
 assert.equal(renderedNodes(draw(),node=>node.props['aria-label']==='Production rail').length,0,'Advanced edits use the same full-width sequence workspace');
 side().props.onCollapsedChange(true);assert.equal(editorNode().props.directorCollapsed,true);
 side().props.onCollapsedChange(false);assert.deepEqual(side().props.getEditorContext(),selected);
});
