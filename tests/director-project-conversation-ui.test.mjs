import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { filmStyleFixture } from "./film-design-fixture.mjs";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { planEditSequence } from "@/lib/projects/edit-sequence";

test("current production openings appear in the shared conversation after text planning, survive refresh, and never start a render", async context => {
  const makeSnapshot=projectId=>{const current=snapshot(projectId);return {...current,question:null,state:{...current.state,production:{
    shots:Array.from({length:7},(_,i)=>({id:`${projectId}-shot-${i+1}`,index:i+1,label:`${projectId} opening ${i+1}`,still:ref(`${projectId}-still-${i+1}.png`),stillRunId:`${projectId}-run-${i+1}`,clip:null,clipRunId:null})),
    stillCount:7,clipCount:0,nextStep:'Which openings need changes before animation? Animation needs a separate bounded authorization.'}}};};
  const view=await mounted(context,{two:true,makeSnapshot});
  await view.until(()=>flat(view.section('Operations conversation')).includes('Review the opening images'));
  for(const label of ['Sidebar conversation','Operations conversation']) {
    const section=view.section(label),card=renderedNodes(section,n=>n.props['aria-label']==='Current production review')[0];
    assert.ok(card,'both surfaces show the same current output review');
    const images=renderedNodes(card,n=>n.type==='img');
    assert.equal(images.length,7);
    for(const [index,image] of images.entries()) {
      const url=new URL(image.props.src,'http://sandbox');
      assert.equal(url.searchParams.get('filename'),`project-one-still-${index+1}.png`);
      assert.equal(url.searchParams.get('w'),'320','a third of the sidebar shows a thumbnail, never the 1920 px still (P0 #9: 133 MB)');
      assert.equal(image.props.loading,'lazy','a review folded away or in the hidden Director is not fetched until it is shown');
    }
    const links=renderedNodes(card,n=>n.type==='a');
    assert.equal(links.length,7,'each opening can be inspected directly without manual editor navigation');
    for(const [index,link] of links.entries()) {
      const url=new URL(link.props.href,'http://sandbox');
      assert.equal(url.pathname,'/api/comfy/view');
      assert.equal(url.searchParams.get('filename'),`project-one-still-${index+1}.png`);
      assert.equal(url.searchParams.get('w'),null,'Open at full resolution opens the original file');
      assert.equal(link.props.target,'_blank');
    }
    assert.match(flat(card),/7\s*\/\s*7 opening images · 0 image approvals/);
    assert.match(flat(card),/0\s*\/\s*7 clips · 0 clip approvals/);
    assert.match(flat(card),/Which openings need changes/);
    assert.match(flat(card),/does not accept them or authorize a render/);
  }
  const current=view.state.snapshots.get('project-one');current.state.production.shots[0].still=ref('new-selected.png');current.state.production.shots[0].stillRunId='new-selected-run';
  await clickRendered(renderedButton(view.section(),'Refresh conversation'));
  await view.until(()=>renderedNodes(view.section(),n=>n.type==='img'&&String(n.props.src).includes('new-selected.png')).length===1);
  view.state.projectId='project-two';
  await view.until(()=>flat(view.section()).includes('project-two opening 1'));
  assert.equal(flat(view.section()).includes('project-one opening 1'),false,'navigation cannot retain another project media review');
  assert.equal(view.state.requests.some(r=>r.method==='POST'),false,'reading, refresh and navigation cannot admit jobs or record approvals');
});

test("current clip playback preserves exact media and separates receipt approval from a current reshoot verdict", async context => {
  const makeSnapshot=projectId=>{const current=snapshot(projectId),shotId=`${projectId}-shot-3`;return {...current,question:null,state:{...current.state,
    production:{shots:[{id:shotId,index:3,label:'Current motion take',still:ref('kept-opening.png'),stillRunId:'kept-opening-run',
      clip:ref('rejected-take.mp4'),clipRunId:'rejected-motion-run'}],stillCount:1,clipCount:1,nextStep:'Review this exact take before animation continues.'},
    retrieval:{shots:[{shotId,still:{receiptBound:true,verdict:{actor:'human',verdict:'approved'}},
      clip:{receiptBound:true,verdict:{actor:'human',verdict:'approved'}},manualReview:{status:'current',verdict:'reshoot'}}]}}};};
  const view=await mounted(context,{makeSnapshot});
  await view.until(()=>flat(view.section()).includes('Current motion take'));
  const card=renderedNodes(view.section(),n=>n.props['aria-label']==='Current production review')[0];
  assert.match(flat(card),/1 image approvals/);
  assert.match(flat(card),/1\s*\/\s*1 clips · 0 clip approvals/,'a current reshoot overrides an older approved receipt');
  assert.match(flat(card),/Opening: approved/,'rejecting motion does not reject its opening');
  const disclosure=renderedNodes(card,n=>n.type==='details'&&flat(n).includes('Play clip'))[0];
  assert.ok(disclosure);assert.match(flat(disclosure),/Play clip · rejected/);
  const video=renderedNodes(disclosure,n=>n.type==='video')[0];
  assert.equal(new URL(video.props.src,'http://sandbox').searchParams.get('filename'),'rejected-take.mp4');
  assert.equal(video.props.controls,true);assert.equal(video.props.preload,'metadata');
  assert.equal(view.state.requests.some(r=>r.method==='POST'),false,'displaying playable evidence cannot approve or render media');
});

test("simulated filmmaker entries and clip reviews do not impersonate the owner's visual verdict", async context => {
  const makeSnapshot=projectId=>{const current=snapshot(projectId),shotId=`${projectId}-shot-1`;return {...current,question:null,
    messages:[...current.messages,turn('simulated-entry','As the simulated filmmaker, keep Shot 1 clip.',{role:'user',conversation:{kind:'reply',source:'agent'}})],
    state:{...current.state,production:{shots:[{id:shotId,index:1,label:'Agent reviewed take',still:ref('owner-opening.png'),stillRunId:'opening-run',
      clip:ref('agent-clip.mp4'),clipRunId:'agent-run'}],stillCount:1,clipCount:1,nextStep:'Review this take before continuing.'},
      retrieval:{projectId,shots:[{shotId,still:{receiptBound:true,verdict:{actor:'human',verdict:'approved'}},
        clip:{ref:ref('agent-clip.mp4'),runId:'agent-run',sha256:'d'.repeat(64),receiptBound:true,verdict:{eventId:'agent-verdict-event',actor:'agent',verdict:'approved'}},
        manualReview:{status:'current',verdict:'keep'}}]}}};};
  const view=await mounted(context,{makeSnapshot});
  await view.until(()=>flat(view.section()).includes('Agent reviewed take'));
  const bubble=messageNode(view.section(),'simulated-entry');
  assert.match(flat(bubble),/^Simulated filmmaker /);
  assert.doesNotMatch(flat(bubble),/^You /);
  const card=renderedNodes(view.section(),n=>n.props['aria-label']==='Current production review')[0];
  assert.match(flat(card),/0 clip approvals/);
  assert.match(flat(card),/agent.*approved|simulated filmmaker.*approved/i);
  assert.match(flat(card),/owner review pending|artist review pending/i);
  assert.equal(view.state.requests.some(r=>r.method==='POST'),false);
});

const ZERO = "2026-10-14T10:00:00.000Z";
const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
/** A thumbnail of the picture its lightbox opens at full size: the same file, with `w` on the thumbnail only. */
const fullAndThumbnail = (image, width) => {
  const shown = new URL(image.props.src, "http://sandbox").searchParams, full = new URL(image.props["data-zoom-src"], "http://sandbox").searchParams;
  return shown.get("filename") === full.get("filename") && shown.get("w") === String(width) && full.get("w") === null;
};
/** The link a picture sits in opens that picture's original file. */
const opensOriginal = (tree, image) => {
  const link = renderedNodes(tree, node => node.type === "a" && renderedNodes(node, child => child === image).length > 0)[0];
  const opened = link && new URL(link.props.href, "http://sandbox").searchParams;
  return !!opened && opened.get("filename") === new URL(image.props.src, "http://sandbox").searchParams.get("filename") && opened.get("w") === null;
};
const binding = projectId => ({ messageId: `question-${projectId}`, projectId, stage: "film-look", key: "", artifactId: `artifact-${projectId}`,
  artifactVersion: 2, contentSha: "a".repeat(64), inputsSha: "b".repeat(64) });
const turn = (id, text, extra = {}) => ({ id, ts: ZERO, role: "assistant", shotId: null, shotLabel: null, text, ...extra });
function snapshot(projectId = "project-one", blocked = false) {
  const bound = binding(projectId);
  return { messages: [turn(`old-${projectId}`, "Earlier source recommendation.", { conversation: { kind: "reply", source: "advisor", historical: true } }),
    turn(`finished-${projectId}`, "The actual 35B Planner finished three proposals.", { conversation: { kind: "milestone", source: "planner", jobId: `job-${projectId}` } })],
    question: { binding: bound, status: "draft", blocked, allowedCommands: blocked ? ["request-correction"] : ["choose-pitch", "request-correction", "authorize-proofs"],
      options: ["A", "B", "C"].map(value => ({ value, label: `${value} · ${value === "C" ? "Mechanical Suspense" : `Direction ${value}`}`,
        detail: `Recorded ${value} physical direction.\n\nVisual rule: retain the actual ${value} actor responsibility and source events.`, blockers: blocked ? ["Zero's identity record must be corrected before this proposal can be accepted."] : [] })) },
    summary: "Film Notes version 2 is accepted. Three pitches are proposals; no direction is accepted.",
    state: { planningStages: [], artifacts: [{ id: bound.artifactId, version: 2, kind: "film.look", key: "", status: "draft", stale: false,
      content: { version: 1, chosen: null, pitches: ["A", "B", "C"].map((letter, index) => ({ letter, keyFrames: Array.from({ length: [6, 4, 3][index] }, () => ({ words: `Recorded ${letter} frame.` })) })) }, findings: [] }], proofAuthorizations: [], preference: { letter: "C", title: "Mechanical Suspense", jobId: "recorded-job", note: "The artist's expressed preference." }, error: null,
      proofs: Array.from({ length: 6 }, (_, frameIndex) => ({ conceptId: `${projectId}-proof-${frameIndex}`, letter: "A", frameIndex,
        art: { ref: ref(`proof-${frameIndex}.png`), width: 1920, height: 1088, runId: `run-${frameIndex}`, sourceSha256: "c".repeat(64), settledAt: ZERO },
        runId: `run-${frameIndex}`, status: "completed", error: null, current: false })) } };
}
function styleSnapshot(projectId = "project-one") {
  const current = snapshot(projectId), bound = { ...binding(projectId), stage: "film-design-style", artifactId: `${projectId}-style-v2`, messageId: `${projectId}-style-question-v2` };
  const content = filmStyleFixture();
  content.world = "A concrete corridor opens onto visibly running machinery.";
  content.lightLaw = "Ceiling lamps light the steel door and recessed controls.";
  content.grade = "Deep shadows preserve the texture of cold metal.";
  content.pieceRules.castSizeFloor = "waist-up"; content.pieceRules.maxPeoplePerShot = 2;
  const old = { id: `${projectId}-style-v1`, kind: "film.design.style", key: "", version: 1, status: "draft", stale: false,
    content: { ...content, grade: "Earlier blocked grade." }, findings: [{ severity: "block", code: "S6", path: "style", message: "Earlier palette needs correction." }] };
  const style = { id: bound.artifactId, kind: "film.design.style", key: "", version: 2, status: "draft", stale: false, content, findings: [] };
  return { ...current, summary: "Film Notes version 2 is accepted. Pitch C is accepted. Film style lock version 2 is a proposal awaiting review.",
    question: { binding: bound, status: "draft", blocked: false, options: [{ value: "accept", label: "Accept Film style lock", detail: "Accept the exact recorded style.", blockers: [] }],
      allowedCommands: ["accept-planning", "request-correction"], title: "Film style lock · version 2 · your review",
      reviewSummary: [{ label: "World", value: content.world }, { label: "Light", value: content.lightLaw }, { label: "Grade", value: content.grade },
        { label: "Framing rule to review", value: "Minimum cast framing: waist-up. This is a Planner proposal, not an accepted restriction." },
        { label: "Piece rules", value: JSON.stringify(content.pieceRules, null, 2) }],
      nextStep: "Next: the Planner proposes the Film cast for your review. No images or video are generated by style acceptance." },
    state: { ...current.state, preference: null,
      artifacts: [{ ...current.state.artifacts[0], status: "accepted", content: { ...current.state.artifacts[0].content, chosen: "C" } }, old, style],
      proofs: [...current.state.proofs, ...current.state.proofs.map((proof, index) => ({ ...proof, conceptId: `${projectId}-C-${index}`, letter: "C", current: true,
        art: { ...proof.art, ref: ref(`current-C-${index}.png`) } }))],
      proofAuthorizations: [{ authorizationId: "completed-C-work", artifactId: current.question.binding.artifactId, letters: ["C"], status: "completed", maxNewRuns: 3, usedRuns: 3, completedImages: 6, reusedImages: 3 }] } };
}
function locationSnapshot(projectId = "project-one", blocked = false) {
  const current = styleSnapshot(projectId), bound = { ...binding(projectId), stage: "film-design-place", key: "corridor", artifactId: `${projectId}-place-v1`,
    artifactVersion: 1, messageId: `${projectId}-place-question-v1` };
  const paragraph = "A sealed steel door divides the concrete corridor from the machinery chamber. A recessed control stands beside the lock.";
  const candidates = [
    { id: "vault-corridor", name: "Vault Corridor", description: "Stored concrete corridor with a steel doorway.", image: ref("vault-corridor.png"),
      sourceSha: "d".repeat(64), imageSha256: "e".repeat(64), byteLength: 1234, reason: "Library metadata matches corridor and steel doorway." },
    { id: "chamber-annex", name: "Chamber Annex", description: "Stored industrial chamber with machinery.", image: ref("chamber-annex.png"),
      sourceSha: "f".repeat(64), imageSha256: "1".repeat(64), byteLength: 2345, reason: "Library metadata matches industrial machinery." },
  ];
  const findings = blocked ? [{ severity: "block", code: "S6", path: "place.paragraph", message: "The door and control geography still needs correction." }] : [];
  const place = { id: bound.artifactId, kind: "film.design.place", key: "corridor", version: 1, status: "draft", stale: false,
    content: { version: 1, placeId: "corridor", name: "Corridor and doorway", paragraph }, findings };
  return { ...current, summary: "Film Notes version 2 is accepted. Film location version 1 is a draft awaiting a library choice and artistic review.",
    question: { binding: bound, status: "draft", blocked, title: "Film location · Corridor and doorway · version 1 · your review",
      options: [{ value: "accept", label: "Accept Film location", detail: paragraph, blockers: blocked ? [findings[0].message] : [] }],
      allowedCommands: blocked ? ["request-correction", "select-location"] : ["accept-planning", "request-correction", "select-location", "create-location"],
      reviewSummary: [{ label: "Location", value: paragraph }],
      locationChoice: { placeId: "corridor", name: "Corridor and doorway", paragraph, selected: null, candidates,
        worlds: [{ id: "vault-world", name: "The Vault", sourceSha: "2".repeat(64) }] },
      nextStep: "Review the chosen location before accepting this draft. No image work is authorized." },
    state: { ...current.state, artifacts: [...current.state.artifacts, place] } };
}
function browser(context) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource"), streams = [], timers = new Map(); let next = 0;
  class Events {
    constructor(url) { this.url = url; this.closed = false; streams.push(this); }
    close() { this.closed = true; }
    send(rows) { this.onmessage?.({ data: JSON.stringify({ receipts: rows }) }); }
  }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", (run, ms) => { const id = ++next; timers.set(id, { run, ms }); return id; });
  context.mock.method(globalThis, "clearInterval", id => timers.delete(id));
  return { streams, timers };
}
async function mounted(context, { two = false, blocked = false, post, get, beforeSend, makeSnapshot = snapshot, chatProps = {}, projectFields = {} } = {}) {
  const env = browser(context), state = { projectId: "project-one", snapshots: new Map([["project-one", makeSnapshot("project-one", blocked)], ["project-two", makeSnapshot("project-two")]]),
    requests: [], changed: [], fail: false, two };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox"), projectId = parsed.pathname.split("/")[3];
    const request = { path: parsed.pathname, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null }; state.requests.push(request);
    if (request.path.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (request.path.endsWith("/director")) {
      if (request.method === "POST") return post ? post(request, state) : assert.fail("Only an explicit artist answer may write");
      if (state.fail) throw new TypeError("Conversation connection lost");
      const custom = get?.(request, state);
      if (custom !== undefined) return custom;
      return Response.json(state.snapshots.get(projectId));
    }
    assert.equal(request.path, `/api/projects/${projectId}`);
    assert.equal(request.method, "GET"); return Response.json({ project: { ...mkProject([]), id: projectId, kind: "visual", song: null, ...projectFields } });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true,
    clientModules: ["@/components/director/pitch-look-board", "@/components/director/use-director-conversation", "@/components/director/asset-review", "@/components/director/character-reference-review"] });
  context.after(() => runtime.dispose());
  const { DirectorChat, ProjectDirectorConversation } = await runtime.load("@/components/director-chat");
  const project = () => ({ ...mkProject([]), id: state.projectId, kind: "visual", song: null, ...projectFields });
  function Harness() { return { type: "main", props: { children: [
    { type: "section", props: { "aria-label": "Sidebar conversation", children: { type: DirectorChat, props: { project: project(), selectedShot: null,
      onClearSelection() {}, onProjectUpdated(next) { state.changed.push(next.id); }, onBeforeSend: beforeSend, ...chatProps } } } },
    state.two ? { type: "section", props: { "aria-label": "Operations conversation", children: { type: ProjectDirectorConversation, props: { projectId: state.projectId } } } } : null,
  ] } }; }
  let currentTree;
  const draw = () => currentTree = runtime.render(Harness, {});
  async function until(check) {
    for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); const tree = draw(); if (check(tree)) return tree; await new Promise(resolve => setImmediate(resolve)); }
    assert.fail(`Observable conversation state did not settle: ${flat(draw())}`);
  }
  const section = (label = "Sidebar conversation") => renderedNodes(draw(), node => node.props["aria-label"] === label)[0];
  await until(tree => flat(tree).includes("Film Notes version 2 is accepted"));
  return { ...env, runtime, state, draw, until, section, currentTree: () => currentTree };
}
function composer(tree) { return renderedNodes(tree, node => node.type === "textarea" && /Tell the Director/.test(node.props.placeholder ?? ""))[0]; }
function response(request, state, detail = "The exact answer was recorded.", status = 200) {
  const projectId = request.path.split("/")[3], current = state.snapshots.get(projectId);
  const userMessage = turn(`user-${request.body.requestId}`, request.body.text, { role: "user", conversation: { kind: "reply", source: "artist" } });
  const assistantMessage = turn(`answer-${request.body.requestId}`, detail, { conversation: { kind: "reply", source: "system" } });
  const next = { ...current, messages: [...current.messages, userMessage, assistantMessage] }; state.snapshots.set(projectId, next);
  return Response.json({ userMessage, assistantMessage, conversation: next, project: { ...mkProject([]), id: projectId, kind: "visual", song: null },
    ...(status !== 200 ? { error: detail } : {}) }, { status });
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
const messageNode = (tree, id) => renderedNodes(tree, node => node.props["data-director-message-id"] === id)[0];

test('a lost edit acknowledgement recovers the actual workspace and Editor from one current GET without resubmitting',async context=>{
 const env=browser(context),originalWindow=globalThis.window;
 let runtime=null;
 globalThis.window={location:{search:'?stage=edit'},history:{state:null,replaceState(){}},addEventListener(){},removeEventListener(){}};
 context.after(()=>{runtime?.dispose();if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;});
 const hash='a'.repeat(64),source={id:'reconnect-source',label:'Kept source',kind:'video',shotId:null,hasAudio:false,ref:ref('reconnect.mp4'),clipRunId:'kept-run',sha256:hash,byteLength:100,frameCount:96,fpsNumerator:24,fpsDenominator:1};
 const sequence={version:1,id:'reconnect-sequence',name:'Kept cut',fps:24,width:1920,height:1080,sources:[source],tracks:[{id:'v1',kind:'video',label:'V1 main',order:0,muted:false,solo:false,locked:false,gain:1}],
  instances:[{id:'kept-instance',sourceId:source.id,trackId:'v1',startFrame:0,inFrame:0,outFrame:96,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1}]};
 const editor={version:1,revision:30,cursor:'entry-thirty',history:[{id:'entry-thirty',parentId:null,label:'Original cut',createdAt:ZERO,sequence}],redoIds:[],versions:[],exports:[],requests:[]};
 let canonical={...mkProject([]),id:'reconnect-workspace',kind:'visual',song:null,brief:'Existing cut',updatedAt:ZERO,editor};
 const original=structuredClone(canonical),command={kind:'update',instanceId:'kept-instance',patch:{fadeOutFrames:12}};
 const review={version:1,messageId:'reconnect-edit-review',sourceSha256:hash,projectId:canonical.id,requestId:'reconnect-proposal',userMessageId:'proposal-user',requestText:'Fade out the selected clip over twelve frames.',expected:hash,sequence,
  commands:[command],proposedSequenceSha256:'b'.repeat(64),before:{frames:96,instances:1},after:{frames:96,instances:1},changes:['Fade out the selected clip over twelve frames.']};
 let current={messages:[turn(review.messageId,'Review the proposed fade.',{conversation:{kind:'reply',source:'director',editSequenceReview:review}})],question:null,summary:'Current sequence is available.',state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null}};
 const requests=[];let recoveryBlocked=true;const heldReads=[];
 context.mock.method(globalThis,'fetch',async(url,init={})=>{
  const path=new URL(String(url),'http://sandbox').pathname,method=init.method??'GET',body=init.body?JSON.parse(init.body):null;requests.push({path,method,body});
  const base=`/api/projects/${canonical.id}`;
  if(path===`${base}/director/proposals`)return Response.json({proposals:[]});
  if(path===`${base}/active-work`)return Response.json({shots:[]});
  if(path===`${base}/planning`)return Response.json({projectId:canonical.id,stages:[]});
  if(path===`${base}/storyboard-board`)return Response.json({board:null,staleSketchPanelIds:[],staleStillShotIds:[]});
  if(path===`${base}/edit-sequence`){assert.equal(method,'GET');const active=currentEditSequence(canonical.editor);return Response.json({editor:canonical.editor,sequence:active,plan:planEditSequence(active),expected:hash,sources:[]});}
  if(path===base)return Response.json({project:canonical});
  assert.equal(path,`${base}/director`);
  if(method==='GET'){
   if(canonical.editor.revision>30&&recoveryBlocked)return new Promise(resolve=>heldReads.push(resolve));
   return Response.json({...current,project:canonical});
  }
  assert.equal(method,'POST');assert.equal(body.command.kind,'apply-edit-sequence-review');
  canonical={...canonical,updatedAt:'2026-10-14T10:01:00.000Z',editor:changeProjectEditor(canonical.editor,{action:'commands',commands:[command]},{id:'entry-thirty-one',requestId:body.requestId,payloadSha256:hash,createdAt:ZERO})};
  const user=turn('recovered-edit-user',body.text,{role:'user'}),answer=turn('recovered-edit-answer','The exact fade is saved.',{conversation:{kind:'reply',source:'system',editSequenceApplied:{messageId:review.messageId,sourceSha256:hash,sequenceSha256:review.proposedSequenceSha256,replayed:false}}});
  current={...current,messages:[...current.messages,user,answer],state:{...current.state,execution:{requestId:body.requestId,requestLedgerId:'saved-request',attempt:1,phase:'complete',startedAt:ZERO,updatedAt:ZERO,
   userMessageId:user.id,assistantMessageId:answer.id,roomPassId:null,model:null,answerPieces:0,answerChars:0,answerPreview:'',error:null,retryable:false,input:body}}};
  throw new TypeError('The acknowledgement was lost after the exact edit committed.');
 });
 runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:['@/components/director/director-sidebar','@/components/editor/edit-sequence-editor']});
 const {ProjectWorkspace}=await runtime.load('@/components/project-workspace');
 const draw=()=>runtime.render(ProjectWorkspace,{initialProject:original,ltxWorkflowPackages:{}});
 async function until(check){for(let tick=0;tick<100;tick++){draw();await runtime.flushEffects();if(check(draw()))return;await new Promise(resolve=>setImmediate(resolve));}assert.fail(`Reconnect did not settle: ${flat(draw())}`);}
 const editorNode=()=>renderedNodes(draw(),node=>node.props['aria-label']==='Sequence editor')[0];
 const revision=()=>editorNode()?.props['data-sequence-revision'];
 await until(()=>revision()===30&&env.streams.length>0);
 await clickRendered(renderedButton(draw(),'Apply proposed edit'));
 await until(()=>flat(draw()).includes('acknowledgement was lost'));
 assert.equal(canonical.editor.revision,31);assert.equal(revision(),30);
 recoveryBlocked=false;
 for(const stream of env.streams)stream.send([{id:'committed-edit-event',ts:ZERO,projectId:canonical.id}]);
 for(const resolve of heldReads)resolve(Response.json({...current,project:canonical}));
 await until(()=>!!messageNode(draw(),'recovered-edit-answer')&&revision()===31);
 await clickRendered(renderedButton(draw(),'Advanced'));await until(()=>/Revision 31/.test(flat(editorNode())));
 assert.equal(renderedNodes(draw(),node=>node.props['data-director-message-id']==='recovered-edit-answer').length,1,'Advanced retains the same one canonical companion and recovered message');
 assert.equal(requests.filter(row=>row.method==='POST').length,1,'the completed GET projection must not reapply the accepted command');
 assert.equal(canonical.editor.history.length,2);assert.equal(currentEditSequence(canonical.editor).instances[0].fadeOutFrames,12);assert.deepEqual(canonical.shots,original.shots);
});

test('late conversation project acknowledgements cannot replace a newer manual Editor revision or same-revision project update',async context=>{
 const editor=revision=>({version:1,revision,cursor:`entry-${revision}`,history:[],redoIds:[],versions:[],exports:[],requests:[]});
 const fields={editor:editor(31),updatedAt:'2026-10-14T10:01:00.000Z'},updates=[];
 let gate=deferred();
 const view=await mounted(context,{projectFields:fields,chatProps:{onProjectUpdated:project=>updates.push(project)},post:()=>gate.promise});
 const cases=[{revision:31,updatedAt:'2026-10-14T10:01:00.000Z'},{revision:32,updatedAt:'2026-10-14T10:01:00.000Z'},{revision:32,updatedAt:'2026-10-14T10:03:00.000Z'}];
 for(const [index,reply]of cases.entries()) {
  gate=deferred();composer(view.section()).props.onChange({target:{value:'Read the current project.'}});
  const sending=clickRendered(renderedButton(view.section(),'Send'));
  await view.until(()=>view.state.requests.filter(row=>row.method==='POST').length===index+1);
  fields.editor=editor(32);fields.updatedAt='2026-10-14T10:02:00.000Z';view.draw();
  const before=view.state.snapshots.get('project-one'),userMessage=turn(`manual-race-user-${index}`,'Read the current project.',{role:'user'}),assistantMessage=turn(`manual-race-answer-${index}`,'A recorded project reading.');
  const conversation={...before,messages:[...before.messages,userMessage,assistantMessage]};view.state.snapshots.set('project-one',conversation);
  gate.resolve(Response.json({userMessage,assistantMessage,conversation,project:{...mkProject([]),id:'project-one',kind:'visual',song:null,editor:editor(reply.revision),updatedAt:reply.updatedAt}}));
  await sending;await view.until(tree=>!!messageNode(tree,assistantMessage.id));
  assert.equal(updates.length,index<2?0:1,index===0?'older sequence revision must not replace a manual edit':index===1?'older same-revision project date must not replace manual changes':'a genuinely current project observation still propagates');
 }
 assert.equal(updates[0].editor.revision,32);assert.equal(updates[0].updatedAt,cases[2].updatedAt);
 const current=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...current,project:{...mkProject([]),id:'project-one',editor:editor(30),updatedAt:'2026-10-14T10:00:00.000Z'},messages:[...current.messages,turn('older-get-reading','A delayed earlier reading arrived.')]});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(tree=>!!messageNode(tree,'older-get-reading'));
 assert.equal(updates.length,1,'a stale GET project cannot overwrite the newer manual Editor or acknowledged observation');
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,3);
});

test('the editing Director sends its fresh sequence selection, displays the current cut and keeps earlier production records collapsed across refresh',async context=>{
 const hash='a'.repeat(64),source={id:'imported-take',label:'Shot 2 exact take',kind:'video',shotId:'shot-two',hasAudio:true,ref:ref('shot-two.mp4'),clipRunId:'shot-two-run',sha256:hash,byteLength:100,frameCount:96,fpsNumerator:24,fpsDenominator:1};
 const track={id:'v1',kind:'video',label:'V1 main',order:0,muted:false,solo:false,locked:false,gain:1};
 const sequence={version:1,id:'current-sequence',name:'Selected cut',fps:24,width:1920,height:1080,sources:[source],tracks:[track],instances:[{id:'selected-instance',sourceId:source.id,trackId:track.id,startFrame:0,inFrame:0,outFrame:96,holdFrames:0,fadeInFrames:0,fadeOutFrames:0,gain:1,opacity:1}]};
 const editor={version:1,revision:30,cursor:'entry-thirty',history:[{id:'entry-thirty',parentId:null,label:'Current assembly',createdAt:ZERO,sequence}],redoIds:[],versions:[],exports:[],requests:[]};
 const selected={version:1,sequenceId:sequence.id,revision:30,entryId:editor.cursor,expected:hash,frame:17,selectedInstanceId:'selected-instance',sourceSelection:`source:${source.id}`},returns=[];
 let samples=0;
 const makeSnapshot=projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,
  turn('old-shot-cut','Earlier Shot cut review.',{conversation:{kind:'reply',source:'system',cutReview:{messageId:'old-shot-cut',sourceSha256:'c'.repeat(64)}}})],state:{...current.state,
  assets:{binding:{projectId,sourceSha:'d'.repeat(64)},phaseId:'old-assets',historicalSource:true,cards:[],castNeeds:[],authorizations:[],carryForwardArtifactId:null,error:'Earlier asset-source mismatch.',nextStep:'Earlier assets are recorded.'},
  characterReferences:{projectId,characters:[],historicalSource:true,error:'Earlier asset-source mismatch.'},
  qualityReview:{requestId:'old-quality',projectId,scope:'movie',status:'completed',phase:'complete',stale:true,report:null,error:null},qualityReviewError:'Earlier quality metadata is unavailable.',
  production:{shots:[{id:'shot-two',index:2,label:'Shot 2',still:ref('shot-two-still.png'),stillRunId:'shot-two-still-run',clip:null,clipRunId:null}],stillCount:1,clipCount:0,nextStep:'A provisional current-sequence export is available; artist review and release approval remain pending.'}}};};
 const view=await mounted(context,{makeSnapshot,projectFields:{editor},chatProps:{editingSequence:true,selectedShot:mkShot({label:'Earlier Arrival Shot'}),getEditorContext:()=>{samples++;return {...selected};},onReviewInEditor:value=>returns.push(value)},post(request,state){
  const current=state.snapshots.get('project-one'),userMessage=turn('cut-reader-user',request.body.text,{role:'user',ts:'2026-10-14T10:01:00Z'});
  const currentEditReview={version:1,projectId:'project-one',expected:hash,revision:30,entryId:editor.cursor,sequence,sequenceSha256:hash,context:request.body.editorContext,exportCount:1,releaseApproval:'not-recorded',
   currentExport:{id:'current-export',entryId:editor.cursor,sequenceSha256:hash,ref:ref('current-cut.mp4'),sha256:'b'.repeat(64),byteLength:999,createdAt:ZERO}};
  const assistantMessage=turn('cut-reader-answer','Review the saved current cut.',{ts:'2026-10-14T10:02:00Z',conversation:{kind:'reply',source:'system',currentEditReview,reading:{mode:'records',modelInvoked:false,sources:[],timings:{},validation:[]}}});
  const conversation={...current,messages:[...current.messages,userMessage,assistantMessage]};state.snapshots.set('project-one',conversation);
  return Response.json({userMessage,assistantMessage,conversation,project:{...mkProject([]),id:'project-one',kind:'visual',song:null,editor}});
 }});
 const focused=[],scrolls=[],pane={scrollTop:0,scrollHeight:1800,clientHeight:240,getBoundingClientRect:()=>({top:100}),
  scrollTo(value){this.scrollTop=value.top;scrolls.push(value);},querySelectorAll(selector){
   const attribute=selector==='[data-director-edit-result]'?'data-director-edit-result':'data-director-message-id';
   return renderedNodes(view.currentTree(),node=>!!node.props[attribute]).map(node=>({dataset:{directorEditResult:node.props['data-director-edit-result'],directorMessageId:node.props['data-director-message-id']},
    getBoundingClientRect:()=>({top:100+(attribute==='data-director-edit-result'?500:200)-pane.scrollTop}),focus(options){focused.push({id:node.props[attribute],options});}}));
  }};
 historyPane(view.section()).props.ref.current=pane;
 const editorInput=renderedNodes(view.section(),node=>node.type==='textarea')[0];
 assert.equal(editorInput.props.placeholder,'Ask the Director about this sequence or the selected clip…');
 assert.doesNotMatch(editorInput.props.placeholder,/Earlier Arrival Shot/);
 selected.frame=31;editorInput.props.onChange({target:{value:'Show me the current cut.'}});
 await clickRendered(renderedButton(view.section(),'Send'));await view.until(tree=>!!messageNode(tree,'cut-reader-answer'));
 await view.until(()=>focused.some(row=>row.id==='cut-reader-answer'));
 assert.equal(scrolls.at(-1).top,492,'a new structured reply replaces the submitted-user anchor with the actual cut card');
 const sent=view.state.requests.find(row=>row.method==='POST').body;
 assert.equal(sent.text,'Show me the current cut.');assert.equal(sent.shotId,null);assert.deepEqual(sent.editorContext,selected);assert.equal(samples,1,'the view reader is sampled at Send, not at mount');
 assert.equal(sent.cutReview,undefined,'an incidental old Shot review cannot capture an Editor cut request');
 const fullReply=renderedNodes(messageNode(view.section(),'cut-reader-answer'),node=>node.type==='details'&&flat(node).startsWith('Full Director reply'))[0];
 assert.ok(fullReply,'the structured current-cut card leads and repeated reply prose stays available on request');assert.notEqual(fullReply.props.open,true);
 assert.match(flat(fullReply),/Review the saved current cut/);
 const card=renderedNodes(view.section(),node=>node.props['aria-label']==='Current sequence cut review')[0];
 const ordered=renderedNodes(messageNode(view.section(),'cut-reader-answer'),node=>node.props['aria-label']==='Current sequence cut review'||node.type==='summary'&&flat(node)==='Full Director reply');
 assert.equal(ordered[0].props['aria-label'],'Current sequence cut review','the creative card leads before the preserved full reply');
 const front={...card,props:{...card.props,children:card.props.children.filter(node=>node?.type!=='details')}};
 assert.match(flat(front),/Revision 30.*4\.000 seconds.*Provisional export available.*artist approval pending/);
 assert.doesNotMatch(flat(front),/96 frames|immutable sources|Program frame|source frames|SHA-256/,'technical counts and source ranges remain in the exact disclosure');
 assert.match(flat(card),/Revision 30.*4\.000 seconds/);assert.match(flat(card),/Program frame 31.*Shot 2 exact take on V1 main/);
 assert.equal(new URL(renderedNodes(card,node=>node.type==='a'&&flat(node)==='Open current provisional export')[0].props.href,'http://sandbox').searchParams.get('filename'),'current-cut.mp4');
 await clickRendered(renderedButton(card,'Review in Editor'));assert.deepEqual(returns,[selected]);
 const history=renderedNodes(view.section(),node=>node.type==='details'&&flat(node).startsWith('Earlier production and technical records'))[0];
 assert.ok(history);assert.notEqual(history.props.open,true);
 assert.ok(renderedNodes(history,node=>node.props['aria-label']==='Earlier asset phase')[0]);
 assert.ok(renderedNodes(history,node=>node.props['aria-label']==='Earlier character reference history')[0]);
 const folded=renderedNodes(history,node=>node.props['aria-label']==='Current production review')[0];assert.ok(folded);
 const foldedImages=renderedNodes(folded,node=>node.type==='img');assert.ok(foldedImages.length>0);
 for(const image of foldedImages) {
  assert.equal(image.props.loading,'lazy','the closed record on the Edit page fetches none of its stills until it is opened');
  assert.equal(new URL(image.props.src,'http://sandbox').searchParams.get('w'),'320');
 }
 assert.ok(renderedNodes(history,node=>node.props.component==='@/components/director/quality-review:DirectorQualityReviewCard')[0]);
 const compose=renderedNodes(view.section(),node=>node.props['aria-label']==='Director message composer')[0];
 assert.match(flat(card),/Artist review and release approval remain pending/);assert.doesNotMatch(flat(compose),/Earlier assets|Earlier quality|asset-source mismatch/);
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(tree=>!!messageNode(tree,'cut-reader-answer'));
 assert.equal(renderedNodes(view.section(),node=>node.props['aria-label']==='Current sequence cut review').length,1);
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1,'refresh retains the read-only card without another request or edit');
 assert.equal(focused.filter(row=>row.id==='cut-reader-answer').length,1,'refresh does not refocus a previously revealed reply');
 assert.deepEqual(view.state.snapshots.get('project-one').state.assets,makeSnapshot('project-one').state.assets);
 let current=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...current,state:{...current.state,assets:{...current.state.assets,authorizations:[{authorizationId:'still-active-assets',status:'running',completedImages:0,reusedImages:0,usedRuns:0,maxNewRuns:1}]}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(tree=>renderedNodes(tree,node=>node.type==='button'&&flat(node)==='Stop asset images').length===1);
 const collapsed=renderedNodes(view.section(),node=>node.type==='details'&&flat(node).startsWith('Earlier production and technical records'))[0];
 assert.equal(renderedNodes(collapsed,node=>node.type==='button'&&flat(node)==='Stop asset images').length,0,'active cancellation stays outside collapsed history');
 current=view.state.snapshots.get('project-one');
 const error='Current asset source is unreadable.';
 view.state.snapshots.set('project-one',{...current,state:{...current.state,assets:{...current.state.assets,historicalSource:undefined,authorizations:[],error,nextStep:error}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(tree=>renderedNodes(tree,node=>node.props.role==='alert'&&flat(node)===error).length===1);
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1,'read-only display changes grant no edit or generation authority');
});

test('natural edit confirmation binds the displayed immutable review and an applied review cannot capture another Yes',async context=>{
 const hash='a'.repeat(64),sequence={version:1,id:'sequence-one',name:'Frozen cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]};
 const review={version:1,messageId:'edit-review-one',sourceSha256:hash,projectId:'project-one',requestId:'proposal-request',userMessageId:'edit-request',requestText:'Rename this cut',expected:'exact-base',sequence,
  commands:[{kind:'rename',name:'Reviewed cut'}],proposedSequenceSha256:'b'.repeat(64),before:{frames:0,instances:0},after:{frames:0,instances:0},changes:['Rename Frozen cut to Reviewed cut.']};
 let legacyCalls=0;
 const view=await mounted(context,{beforeSend:async()=>{legacyCalls++;return false;},makeSnapshot:projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,turn(review.messageId,'Review these exact edits.',{conversation:{kind:'reply',source:'director',editSequenceReview:{...review,projectId}}})]};},
  post(request,state){const current=state.snapshots.get('project-one');state.snapshots.set('project-one',{...current,messages:[...current.messages,turn('edit-applied','The exact edit is applied.',{conversation:{kind:'reply',source:'system',editSequenceApplied:{messageId:review.messageId,sourceSha256:hash,sequenceSha256:review.proposedSequenceSha256,replayed:false}}})]});return response(request,state);}});
 composer(view.section()).props.onChange({target:{value:'Yes'}});
 await clickRendered(renderedButton(view.section(),'Send'));
 await view.until(()=>view.state.requests.filter(row=>row.method==='POST').length===1&&flat(view.section()).includes('exact answer was recorded'));
 const first=view.state.requests.find(row=>row.method==='POST').body;
 assert.equal(first.text,'Yes');assert.deepEqual(first.editSequenceReview,{messageId:review.messageId,sourceSha256:hash});assert.equal(legacyCalls,0,'the sequence review uses its own source binding without a legacy Shot save');
 composer(view.section()).props.onChange({target:{value:'Yes'}});
 await clickRendered(renderedButton(view.section(),'Send'));
 await view.until(()=>view.state.requests.filter(row=>row.method==='POST').length===2);
 const second=view.state.requests.filter(row=>row.method==='POST')[1].body;
 assert.equal(second.editSequenceReview,undefined,'a completed proposal cannot capture future confirmations');
});

test('valid saved edit reviews use their exact proposal and applied bindings despite legacy positive validation text',async context=>{
 const hash='a'.repeat(64),sequence={version:1,id:'sequence-one',name:'Frozen cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]};
 const review={version:1,messageId:'badged-edit-review',sourceSha256:hash,projectId:'project-one',requestId:'proposal-request',userMessageId:'edit-request',requestText:'Rename this cut',expected:'exact-base',sequence,
  commands:[{kind:'rename',name:'Reviewed cut'}],proposedSequenceSha256:'b'.repeat(64),before:{frames:0,instances:0},after:{frames:0,instances:0},changes:['Rename Frozen cut to Reviewed cut.']};
 const view=await mounted(context,{makeSnapshot:projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,
  turn(review.messageId,'Review these exact edits.',{conversation:{kind:'reply',source:'director',editSequenceReview:{...review,projectId},reading:{mode:'creative',modelInvoked:true,status:'completed',sources:[],timings:{},
   validation:['Closed command parser and shared sequence plan validated; proposal only.']}}})]};}});
 const badge=()=>flat(messageNode(view.section(),review.messageId));
 assert.match(badge(),/Edit proposal · review required/);
 assert.doesNotMatch(badge(),/Suggestion withheld|Creative suggestion · not accepted|Edit applied/);
 const applied=sourceSha256=>turn(`applied-${sourceSha256}`, 'The exact edit is applied.',{conversation:{kind:'reply',source:'system',editSequenceApplied:{messageId:review.messageId,sourceSha256,sequenceSha256:review.proposedSequenceSha256,replayed:false}}});
 let current=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...current,messages:[...current.messages,applied('c'.repeat(64))]});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(tree=>!!messageNode(tree,`applied-${'c'.repeat(64)}`));
 assert.match(badge(),/Edit proposal · review required/,'another source binding cannot mark this proposal applied');
 assert.doesNotMatch(badge(),/Edit applied/);
 current=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...current,messages:[...current.messages,applied(hash)]});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(()=>/Edit applied/.test(badge()));
 assert.doesNotMatch(badge(),/Suggestion withheld|Creative suggestion · not accepted|Edit proposal · review required/);
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,0,'badge refreshes cannot confirm or apply an edit');
});

const historyPane = tree => renderedNodes(tree, node => node.props["aria-label"] === "Director conversation history")[0];
function assertCurrentTurn(tree, id, text) {
  const bubble = messageNode(tree, id);
  assert.ok(bubble, `the canonical or pending turn ${id} remains mounted`);
  assert.ok(flat(bubble).includes(text), `the exact outgoing text remains readable: ${text}`);
  assert.doesNotMatch(flat(bubble), /History · earlier project state/);
  const history = renderedNodes(tree, node => node.type === "details" && renderedText(node.props.children?.[0]).startsWith("History and full records"))[0];
  assert.equal(messageNode(history, id), undefined, "the outgoing turn is not hidden in collapsed history");
  const lane = renderedNodes(historyPane(tree), node => node.props["data-director-message-id"] === id
    || node.props["aria-label"] === "Current Director question").map(node => node.props["data-director-message-id"] ?? node.props["aria-label"]);
  assert.deepEqual(lane, [id], "pending and saved turns occupy the same transcript lane, and the question is never in it");
  assert.equal(renderedNodes(tree, node => node.props["data-director-message-id"] === id).length, 1);
}

test("sidebar and Operations read one canonical conversation, recover milestones by ID and display six recorded proofs without placeholder panels", async context => {
  const view = await mounted(context, { two: true });
  await view.until(() => flat(view.section("Operations conversation")).includes("Film Notes version 2 is accepted"));
  assert.equal(view.state.requests.filter(row => row.path.endsWith("/director")).length, 1, "both views share the initial read");
  assert.equal(view.streams.length, 1, "one project stream owner");
  assert.equal(new URL(view.streams[0].url, "http://sandbox").searchParams.get("projectId"), "project-one");
  assert.equal([...view.timers.values()].filter(timer => timer.ms === 5_000).length, 1, "one fallback conversation timer");
  for (const label of ["Sidebar conversation", "Operations conversation"]) {
    const tree = view.section(label);
    assert.equal(renderedNodes(tree, node => node.type === "img").length, 6);
    assert.match(flat(tree), /History and full records/);
    assert.match(flat(tree), /Mechanical Suspense.*preference, not an accepted pitch/);
    assert.match(flat(tree), /earlier proposal/);
    const record = renderedNodes(tree, node => node.type === "details" && renderedText(node.props.children?.[0]).startsWith("History and full records"))[0];
    assert.ok(record, "the earlier advice and complete state remain accessible in one record disclosure");
    assert.notEqual(record.props.open, true, "historical material is collapsed on arrival");
    const images = renderedNodes(tree, node => node.type === "img");
    assert.ok(images.length > 0 && images.every(node => node.props["data-zoom"] && fullAndThumbnail(node, 320)), "all six real pictures open in the existing full-image lightbox, shown as 320 px thumbnails");
    assert.ok(images.every(node => opensOriginal(tree, node)), "and each one's link opens the original");
    const earlierProofs = renderedNodes(tree, node => node.type === "details"
      && renderedText(node.props.children?.[0]).startsWith("Earlier concept proofs"))[0];
    assert.ok(earlierProofs, "the six older proofs remain accessible in the existing conversation");
    assert.notEqual(earlierProofs.props.open, true, "older proof material is collapsed on arrival");
    assert.equal(renderedNodes(earlierProofs, node => node.type === "img").length, 6);
    assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Concept proof budget").length, 0, "GPU budgeting opens only from its explicit action");
    assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Director message composer").length, 1);
    const order = renderedNodes(tree, node => node.props["aria-label"] === "Recorded concept proof images"
      || node.props["aria-label"] === "Current Director question" || node.type === "button" && flat(node) === "Refresh conversation")
      .map(node => node.props["aria-label"] ?? flat(node));
    assert.deepEqual(order, ["Recorded concept proof images", "Current Director question", "Refresh conversation"], "what answers the question comes before the panel's own records");
    assert.equal(renderedNodes(tree, node => node.type === "div" && node.props.className?.includes("aspect-video")).length, 0);
  }
  const question = () => renderedNodes(view.section(), node => node.props["aria-label"] === "Current Director question")[0];
  const firstOption = () => renderedNodes(question(), node => node.type === "article")[0];
  assert.doesNotMatch(flat(firstOption()), /Visual rule:/, "the current card begins with a short actual teaser");
  await clickRendered(renderedButton(firstOption(), "Details"));
  assert.match(flat(firstOption()), /Visual rule: retain the actual A actor responsibility and source events/, "opening details reveals the complete recorded direction");
  assert.equal(view.state.requests.filter(request => request.method === "POST").length, 0, "expanding a direction does not choose or execute it");
  const historyPane = () => renderedNodes(view.section(), node => node.props["aria-label"] === "Director conversation history")[0];
  assert.ok(historyPane(), "the actual conversation scroll pane is mounted");
  const scrolls = [], pane = { scrollHeight: 1000, scrollTop: 800, clientHeight: 200, scrollTo(value) { scrolls.push(value); } };
  historyPane().props.ref.current = pane;
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(() => view.state.requests.filter(row => row.path.endsWith("/director")).length >= 2);
  assert.equal(scrolls.length, 0, "a polling projection with the same last message never changes the reading position");
  pane.scrollTop = 100; historyPane().props.onScroll({ currentTarget: pane });
  const current = view.state.snapshots.get("project-one");
  view.state.snapshots.set("project-one", { ...current, messages: [...current.messages, turn("new-result", "A real completed job milestone.", { ts: "2026-10-14T10:01:00.000Z", conversation: { kind: "milestone", source: "planner" } })] });
  const rows = [{ id: "receipt-update", ts: ZERO, projectId: "project-one" }];
  view.streams[0].send(rows); view.streams[0].send(rows);
  await view.until(tree => (flat(tree).match(/A real completed job milestone/g) ?? []).length === 2);
  assert.equal(scrolls.length, 0, "a new milestone does not pull an artist away from earlier proof or history review");
  pane.scrollTop = 800; historyPane().props.onScroll({ currentTarget: pane });
  const updated = view.state.snapshots.get("project-one");
  view.state.snapshots.set("project-one", { ...updated, messages: [...updated.messages, turn("next-result", "Another real milestone.", { ts: "2026-10-14T10:02:00.000Z" })] });
  view.streams[0].send([{ id: "next-update", ts: "2026-10-14T10:02:00.000Z", projectId: "project-one" }]);
  await view.until(tree => (flat(tree).match(/Another real milestone/g) ?? []).length === 2);
  assert.deepEqual(scrolls, [{ top: 1000 }], "new messages follow only when the artist is already near the bottom");
  assert.ok(view.state.requests.every(request => request.method === "GET"));
  view.runtime.dispose(); assert.ok(view.streams.every(stream => stream.closed)); assert.equal(view.timers.size, 0);
});

test("a bounded proof answer stays in the same visible transcript lane from pending to its canonical acknowledgement", async context => {
  const gate = deferred();
  let outgoing;
  const view = await mounted(context, { two: true, post(request, state) { outgoing = { request, state }; return gate.promise; } });
  context.after(() => { view.runtime.dispose(); gate.resolve(Response.json({})); });
  const scrolls = [], anchors = [];
  const pane = { scrollHeight: 1800, scrollTop: 60, clientHeight: 240,
    getBoundingClientRect: () => ({ top: 100 }),
    scrollTo(value) { this.scrollTop = value.top; scrolls.push(value); },
    querySelectorAll() {
      const sidebar = renderedNodes(view.currentTree(), node => node.props["aria-label"] === "Sidebar conversation")[0];
      return renderedNodes(sidebar, node => !!node.props["data-director-message-id"]).map(node => ({
        dataset: { directorMessageId: node.props["data-director-message-id"] },
        getBoundingClientRect() { anchors.push(this.dataset.directorMessageId); return { top: 100 + 320 - pane.scrollTop }; },
      }));
    } };
  historyPane(view.section()).props.ref.current = pane;
  historyPane(view.section()).props.onScroll({ currentTarget: pane });
  await clickRendered(renderedButton(view.section(), "Draw more pictures"));
  for (const letter of ["A", "B"]) renderedNodes(view.section(), node => node.props["aria-label"] === `Develop pitch ${letter}`)[0].props.onChange();
  renderedNodes(view.section(), node => node.props["aria-label"] === "Maximum new proof images")[0].props.onChange({ target: { value: "3" } });
  await clickRendered(renderedButton(view.section(), "Authorize proofs · GPU"));
  await view.until(() => !!outgoing);
  const requestId = outgoing.request.body.requestId, pendingId = `pending-${requestId}`;
  const text = "Authorize C concept proofs, with at most 3 new images.";
  await view.until(() => !!messageNode(view.section("Operations conversation"), pendingId));
  for (const label of ["Sidebar conversation", "Operations conversation"]) {
    assertCurrentTurn(view.section(label), pendingId, text);
    assert.equal(composer(view.section(label)).props.value, "");
    const panel = renderedNodes(view.section(label), node => node.props["aria-label"] === "Director message composer")[0];
    assert.equal(renderedNodes(panel, node => node.type === "button").at(-1).props.disabled, true, "Send is disabled while awaiting its real reply");
  }
  assert.deepEqual(anchors, [pendingId], "an explicit outgoing action reveals its own turn even after history browsing");
  assert.deepEqual(scrolls, [{ top: 308 }], "the outgoing bubble is anchored, rather than the end of the review cards");

  const current = outgoing.state.snapshots.get("project-one");
  outgoing.state.snapshots.set("project-one", { ...current, state: { ...current.state,
    proofAuthorizations: [{ authorizationId: "new-proof-budget", status: "running", letters: ["C"], maxNewRuns: 3,
      usedRuns: 1, completedImages: 3, reusedImages: 3, activeRunIds: ["exact-proof-run"] }] } });
  gate.resolve(response(outgoing.request, outgoing.state, "Your bounded C proof authorization is recorded."));
  await view.until(() => !!messageNode(view.section(), `user-${requestId}`));
  for (const label of ["Sidebar conversation", "Operations conversation"]) {
    const tree = view.section(label);
    assertCurrentTurn(tree, `user-${requestId}`, text);
    assert.equal(messageNode(tree, pendingId), undefined, "acknowledgement replaces, rather than duplicates, the pending copy");
    assert.ok(messageNode(tree, `answer-${requestId}`));
    assert.doesNotMatch(flat(tree), /Waiting for the Director reply|model is thinking|Planner is thinking/i);
    const activity = renderedNodes(tree, node => node.props["aria-label"] === "Director proof activity")[0];
    assert.ok(activity, "ongoing work is grounded in the recorded authorization after the fast reply");
    assert.match(flat(activity), /Rendering/);
    assert.match(flat(activity), /1 of 3 new-image budget committed.*3 proofs completed.*3 reused/);
    assert.ok(renderedButton(activity, "Stop proof work"));
  }
  await view.until(() => anchors.includes(`user-${requestId}`));
  assert.deepEqual(anchors, [pendingId, `user-${requestId}`]);
  const afterAckScrolls = [...scrolls];
  pane.scrollTop = 80; historyPane(view.section()).props.onScroll({ currentTarget: pane });
  const progress = view.state.snapshots.get("project-one");
  view.state.snapshots.set("project-one", { ...progress,
    messages: [...progress.messages, turn("proof-progress-only", "The next recorded proof completed.", { ts: "2026-10-14T10:01:00.000Z", conversation: { kind: "milestone", source: "system" } })],
    state: { ...progress.state, proofAuthorizations: [{ ...progress.state.proofAuthorizations[0], status: "completed", usedRuns: 3, completedImages: 6, reusedImages: 3, activeRunIds: [] }] } });
  view.streams[0].send([{ id: "proof-update-after-send", ts: ZERO, projectId: "project-one" }]);
  await view.until(() => flat(view.section()).includes("6 proofs completed"));
  assert.deepEqual(scrolls, afterAckScrolls, "proof completion must not pull the artist away from the outgoing turn or history");
  const terminal = renderedNodes(view.section(), node => node.props["aria-label"] === "Director proof activity")[0];
  assert.match(flat(terminal), /3 of 3 new-image budget committed.*6 proofs completed.*3 reused/);
  assert.equal(renderedNodes(terminal, node => node.type === "button" && flat(node) === "Stop proof work").length, 0);
  assert.equal(view.state.requests.filter(request => request.method === "POST").length, 1);
});

test("an older GET resolving after acknowledgement cannot hide its canonical turn or roll back the current question", async context => {
  const oldRead = deferred(), freshRead = deferred();
  let armed = false, readCount = 0, oldSnapshot;
  const text = "Keep the newly recorded answer visible.";
  const view = await mounted(context, {
    get(request, state) {
      if (!armed || !request.path.includes("project-one")) return undefined;
      if (++readCount === 1) { oldSnapshot = structuredClone(state.snapshots.get("project-one")); return oldRead.promise; }
      if (readCount === 2) return freshRead.promise;
    },
    post(request, state) {
      const current = state.snapshots.get("project-one");
      state.snapshots.set("project-one", { ...current, question: { ...current.question,
        binding: { ...current.question.binding, messageId: "new-current-question", artifactId: "new-current-artifact", artifactVersion: 3 },
        options: current.question.options.map(option => option.value === "C" ? { ...option, label: "C · Current after acknowledgement" } : option) } });
      return response(request, state, "The new canonical answer remains current.");
    },
  });
  context.after(() => { view.runtime.dispose(); oldRead.resolve(Response.json(oldSnapshot ?? snapshot())); freshRead.resolve(Response.json(view.state.snapshots.get("project-one"))); });
  armed = true;
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(() => readCount === 1);
  composer(view.section()).props.onChange({ target: { value: text } });
  const sending = clickRendered(renderedButton(view.section(), "Send"));
  await view.until(() => view.state.requests.some(request => request.method === "POST") && flat(view.section()).includes("Current after acknowledgement"));
  const requestId = view.state.requests.find(request => request.method === "POST").body.requestId;
  assertCurrentTurn(view.section(), `user-${requestId}`, text);
  oldRead.resolve(Response.json(oldSnapshot));
  await view.until(() => readCount === 2);
  assertCurrentTurn(view.section(), `user-${requestId}`, text);
  assert.ok(messageNode(view.section(), `answer-${requestId}`));
  assert.match(flat(view.section()), /Current after acknowledgement/);
  assert.equal(renderedButton(view.section(), "Choose C").props.disabled, false);
  assert.equal(view.state.requests.filter(request => request.method === "POST").length, 1);
  freshRead.resolve(Response.json(view.state.snapshots.get("project-one")));
  await sending;
  await view.until(() => !!messageNode(view.section(), `answer-${requestId}`));
  assertCurrentTurn(view.section(), `user-${requestId}`, text);
});

test("a GET that observes the stored user during an in-flight reply cannot duplicate its pending bubble", async context => {
  const gate = deferred();
  let outgoing, exposeStoredUser = false, reads = 0;
  const text = "One outgoing turn while the reply is pending.";
  const view = await mounted(context, {
    post(request, state) { outgoing = { request, state }; return gate.promise; },
    get(request, state) {
      if (!exposeStoredUser) return undefined;
      reads++;
      const current = state.snapshots.get("project-one"), user = turn(`user-${outgoing.request.body.requestId}`, text,
        { role: "user", conversation: { kind: "reply", source: "artist" } });
      return Response.json({ ...current, messages: [...current.messages, user] });
    },
  });
  context.after(() => { view.runtime.dispose(); gate.resolve(Response.json({})); });
  composer(view.section()).props.onChange({ target: { value: text } });
  const sending = clickRendered(renderedButton(view.section(), "Send"));
  await view.until(() => !!outgoing);
  const requestId = outgoing.request.body.requestId;
  exposeStoredUser = true;
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(() => reads > 0);
  assertCurrentTurn(view.section(), `pending-${requestId}`, text);
  assert.equal(messageNode(view.section(), `user-${requestId}`), undefined, "the pending and already stored copies are never both displayed");
  exposeStoredUser = false;
  gate.resolve(response(outgoing.request, outgoing.state));
  await sending;
  await view.until(() => !!messageNode(view.section(), `user-${requestId}`));
  assertCurrentTurn(view.section(), `user-${requestId}`, text);
  assert.equal(messageNode(view.section(), `pending-${requestId}`), undefined);
  assert.equal(view.state.requests.filter(request => request.method === "POST").length, 1);
});

test("Film location recommendations reuse the exact library source through the current conversation without acceptance or GPU work", async context => {
  const view = await mounted(context, { makeSnapshot: locationSnapshot, post: (request, state) => response(request, state) });
  const choice = locationSnapshot().question.locationChoice;
  const review = renderedNodes(view.section(), node => node.props["aria-label"] === "Film location choice")[0];
  assert.ok(review, "the library choice is available in the current conversation");
  assert.match(flat(review), /Recommended from the library.*Vault Corridor/);
  assert.match(flat(review), /metadata.*geography.*not.*qualified/i);
  const image = renderedNodes(review, node => node.type === "img" && node.props.alt === "Vault Corridor · library image")[0];
  assert.ok(image?.props.src.includes("vault-corridor.png"));
  assert.ok(fullAndThumbnail(image, 320), "an 80 px library picture is a thumbnail; the lightbox and its link open the original");
  assert.ok(opensOriginal(review, image));
  const alternatives = renderedNodes(review, node => node.type === "details" && flat(node.props.children?.[0]).startsWith("Other library matches"))[0];
  assert.ok(alternatives); assert.notEqual(alternatives.props.open, true, "additional metadata matches are collapsed");
  const proposed = renderedNodes(review, node => node.type === "details" && flat(node.props.children?.[0]).startsWith("New location description and parent"))[0];
  assert.ok(flat(proposed).includes(choice.paragraph), "the exact proposed location paragraph remains inspectable");
  assert.notEqual(proposed.props.open, true);
  assert.equal(view.state.requests.filter(row => row.method === "POST").length, 0, "opening the recommendation is read-only");
  await clickRendered(renderedButton(alternatives, "Reuse Chamber Annex"));
  await view.until(tree => flat(tree).includes("The exact answer was recorded."));
  const writes = view.state.requests.filter(row => row.method === "POST");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, "/api/projects/project-one/director");
  assert.deepEqual(writes[0].body.command, { kind: "select-location", binding: locationSnapshot().question.binding,
    locationId: choice.candidates[1].id, sourceSha: choice.candidates[1].sourceSha });
  assert.equal(writes[0].body.replyToMessageId, locationSnapshot().question.binding.messageId);
  assert.ok(writes[0].body.requestId);
  assert.doesNotMatch(flat(review), /identity-qualified|geography qualified/i);
});

test("the chamber decision identifies its location and explains reference choice before acceptance, keeping the accepted corridor distinct", async context => {
  function chamberSnapshot(projectId) {
    const current = locationSnapshot(projectId), old = current.state.artifacts.at(-1);
    const bound = { ...current.question.binding, key: "sealed-steel-door-chamber", artifactId: `${projectId}-chamber-v2`, artifactVersion: 2,
      messageId: `${projectId}-chamber-question-v2` };
    return { ...current, question: { ...current.question, binding: bound, title: "Film places · version 2 · your review",
      allowedCommands: ["request-correction", "select-location", "create-location"],
      locationChoice: { ...current.question.locationChoice, placeId: bound.key, name: bound.key } },
      state: { ...current.state, planningStages: [{ stage: "film-design-place", applicable: true, kind: "film.design.place",
        keys: [{ key: "forgotten-industrial-corridor", status: "accepted", acceptedId: old.id, stale: false, orphaned: false, jobs: [] }] }],
        artifacts: [...current.state.artifacts.slice(0, -1),
        { ...old, key: "forgotten-industrial-corridor", status: "accepted" },
        { ...old, id: bound.artifactId, key: bound.key, version: 2 }] } };
  }
  const view = await mounted(context, { makeSnapshot: chamberSnapshot, post(request, state) {
    const current = state.snapshots.get("project-one");
    if (request.body.command.kind === "select-location") {
      const bound = { ...current.question.binding, artifactId: "project-one-chamber-v3", artifactVersion: 3, messageId: "project-one-chamber-question-v3" };
      state.snapshots.set("project-one", { ...current, question: { ...current.question, binding: bound,
        allowedCommands: ["accept-planning", "request-correction", "select-location", "create-location"],
        locationChoice: { ...current.question.locationChoice, selected: current.question.locationChoice.candidates[0] } } });
    }
    return response(request, state);
  } });
  const review = () => renderedNodes(view.section(), node => node.props["aria-label"] === "Current Director question")[0];
  assert.match(flat(review()), /^Sealed steel door chamber/);
  assert.match(flat(review()), /Already accepted: Forgotten industrial corridor/);
  assert.equal(renderedNodes(review(), node => node.type === "button" && flat(node) === "Accept and continue").length, 0);
  await clickRendered(renderedButton(review(), "Reuse Vault Corridor"));
  await view.until(() => flat(review()).includes("Selected location"));
  await clickRendered(renderedNodes(view.section(), node => node.type === "button" && /^Yes, /.test(flat(node)))[0]);
  await view.until(() => view.state.requests.filter(row => row.method === "POST").length === 2);
  const writes = view.state.requests.filter(row => row.method === "POST");
  assert.equal(writes[0].body.command.kind, "select-location");
  assert.deepEqual(writes[1].body.command, { kind: "accept-planning", binding: view.state.snapshots.get("project-one").question.binding,
    continueTextPlanning: true });
  assert.equal(writes[1].body.command.binding.artifactVersion, 3);
  assert.ok(view.state.requests.every(row => !/render|concept/.test(row.path)), "reference choice and acceptance add no image request");
});

test("a blocked Film location draft permits versioned reuse while creation and stale location actions remain unavailable", async context => {
  const view = await mounted(context, { makeSnapshot: locationSnapshot, blocked: true, post: (request, state) => response(request, state) });
  assert.notEqual(renderedButton(view.section(), "Reuse Vault Corridor").props.disabled, true);
  assert.equal(renderedButton(view.section(), "Create new location · no image").props.disabled, true);
  assert.match(flat(view.section()), /new, unaccepted draft.*findings still need review/i);
  assert.match(flat(view.section()), /The door and control geography still needs correction/);
  await clickRendered(renderedButton(view.section(), "Reuse Vault Corridor"));
  await view.until(tree => flat(tree).includes("The exact answer was recorded."));
  assert.match(flat(view.section()), /The door and control geography still needs correction/, "reuse cannot hide or clear the current findings");
  const writes = view.state.requests.filter(row => row.method === "POST");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].body.command, { kind: "select-location", binding: locationSnapshot().question.binding,
    locationId: "vault-corridor", sourceSha: "d".repeat(64) });
  view.state.fail = true;
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(tree => flat(tree).includes("Conversation connection lost"));
  assert.equal(renderedButton(view.section(), "Reuse Vault Corridor").props.disabled, true);
  assert.equal(renderedButton(view.section(), "Create new location · no image").props.disabled, true);
  assert.equal(view.state.requests.filter(row => row.method === "POST").length, 1);
});

test("creating a Film location carries explicit parent provenance and shows its blank image awaiting artistic review", async context => {
  const view = await mounted(context, { makeSnapshot: locationSnapshot, post(request, state) {
    const current = state.snapshots.get("project-one"), old = current.state.artifacts.at(-1);
    const selected = { id: "new-corridor", name: "Corridor and doorway", description: current.question.locationChoice.paragraph, image: null,
      sourceSha: "3".repeat(64), imageSha256: null, byteLength: null, reason: "Created from this proposed Film location." };
    const bound = { ...current.question.binding, artifactId: "project-one-place-v2", artifactVersion: 2, messageId: "project-one-place-question-v2" };
    state.snapshots.set("project-one", { ...current, question: { ...current.question, binding: bound,
      locationChoice: { ...current.question.locationChoice, selected } },
      state: { ...current.state, artifacts: [...current.state.artifacts, { ...old, id: bound.artifactId, version: 2,
        content: { ...old.content, locationId: selected.id } }] } });
    return response(request, state, "The new location is saved as an unaccepted draft.");
  } });
  const parent = renderedNodes(view.section(), node => node.type === "select" && node.props["aria-label"] === "Parent world for new location")[0];
  assert.ok(parent); assert.equal(parent.props.value, "", "a parent world is optional rather than silently selected");
  parent.props.onChange({ target: { value: "vault-world" } }); view.draw();
  await clickRendered(renderedButton(view.section(), "Create new location · no image"));
  await view.until(tree => flat(tree).includes("Selected location") && flat(tree).includes("awaits image generation and artistic review"));
  const writes = view.state.requests.filter(row => row.method === "POST");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, "/api/projects/project-one/director");
  assert.deepEqual(writes[0].body.command, { kind: "create-location", binding: locationSnapshot().question.binding,
    parentId: "vault-world", parentSourceSha: "2".repeat(64) });
  assert.equal(writes[0].body.replyToMessageId, locationSnapshot().question.binding.messageId);
  const review = renderedNodes(view.section(), node => node.props["aria-label"] === "Film location choice")[0];
  assert.equal(renderedNodes(review, node => node.type === "img" && node.props.alt === "Corridor and doorway · library image").length, 0,
    "a blank location has no misleading image placeholder");
  assert.match(flat(review), /Selected location.*Corridor and doorway/);
  assert.equal(view.state.snapshots.get("project-one").state.artifacts.at(-1).status, "draft");
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(tree => flat(tree).includes("awaits image generation and artistic review"));
  assert.equal(view.state.requests.filter(row => row.method === "POST").length, 1, "refresh cannot create or render again");
});

test("a change to a Film's style is one sentence and one button beside the composer, its rules and proof history a press away", async context => {
  const view = await mounted(context, { makeSnapshot: styleSnapshot, post: response });
  const tree = view.section(), panel = renderedNodes(tree, node => node.props["aria-label"] === "Director message composer")[0];
  const question = renderedNodes(panel, node => node.props["aria-label"] === "Current Director question")[0];
  assert.ok(question, "the exact current style question is visible beside its response controls");
  assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Current Director question").length, 1);
  assert.equal(renderedNodes(historyPane(tree), node => node.props["aria-label"] === "Current Director question").length, 0, "the current design decision is not buried above proof history");
  assert.match(flat(question), /Film style lock.*version 2.*your review/i);
  assert.match(flat(question), /waist-up/); assert.match(flat(question), /not an accepted restriction/i);
  const details = renderedNodes(question, node => node.type === "details"
    && renderedText(node.props.children?.[0]).startsWith("Review proposed design and rules"))[0];
  assert.ok(details, "the complete actual proposal remains inspectable"); assert.notEqual(details.props.open, true);
  for (const field of ["world", "lightLaw", "grade"]) assert.ok(flat(details).includes(styleSnapshot().state.artifacts.at(-1).content[field]));
  assert.match(flat(renderedNodes(panel, node => node.props["data-director-now"])[0]), /^Your turn The change to your visual style is ready Use this style/, "one sentence and one button; its rules wait under the details");
  assert.doesNotMatch(flat(question), /Earlier palette needs correction|Earlier blocked grade/);
  const history = renderedNodes(tree, node => node.type === "details"
    && renderedText(node.props.children?.[0]).startsWith("Earlier concept proofs")
    && renderedNodes(node, child => child.props["aria-label"] === "Recorded concept proof images").length > 0)[0];
  assert.ok(history); assert.notEqual(history.props.open, true);
  assert.equal(renderedNodes(history, node => node.type === "img").length, 12, "all current and older proof references remain preserved in the disclosure");
  assert.ok(renderedNodes(history, node => node.type === "img").every(node => fullAndThumbnail(node, 320) && opensOriginal(history, node)), "current and earlier proofs are 320 px thumbnails that open the original");
  assert.ok(renderedButton(question, "Ask for this change"));
  assert.equal(view.state.requests.filter(request => request.method === "POST").length, 0, "reading the completed Planner draft cannot accept or continue it");
  assert.equal(view.state.snapshots.get("project-one").state.artifacts.at(-1).status, "draft");
  await clickRendered(renderedButton(panel, "Use this style"));
  const writes = view.state.requests.filter(request => request.method === "POST"), bound = styleSnapshot().question.binding;
  assert.equal(writes.length, 1); assert.equal(writes[0].path, "/api/projects/project-one/director");
  assert.deepEqual(writes[0].body.command, { kind: "accept-planning", binding: bound, continueTextPlanning: true });
  assert.equal(writes[0].body.replyToMessageId, bound.messageId);
  assert.equal(typeof writes[0].body.requestId, "string");
});

test("Film style corrections and typed answers use the same exact current question while stale or held acceptance remains unavailable", async context => {
  const view = await mounted(context, { makeSnapshot: styleSnapshot, post: response });
  const question = () => renderedNodes(view.section(), node => node.props["aria-label"] === "Current Director question")[0];
  const note = "Please revise the waist-up floor so a full-body entrance remains possible.";
  const edit = renderedNodes(question(), node => node.type === "textarea" && node.props.placeholder === "Say it in your own words…")[0];
  assert.ok(edit); edit.props.onChange({ target: { value: note } });
  await clickRendered(renderedButton(question(), "Ask for this change"));
  await view.until(() => view.state.requests.some(request => request.method === "POST"));
  const bound = styleSnapshot().question.binding;
  let writes = view.state.requests.filter(request => request.method === "POST");
  assert.deepEqual(writes[0].body.command, { kind: "request-correction", binding: bound, note });
  assert.equal(writes[0].body.replyToMessageId, bound.messageId);
  composer(view.section()).props.onChange({ target: { value: "accept film style" } });
  await clickRendered(renderedButton(view.section(), "Send"));
  writes = view.state.requests.filter(request => request.method === "POST");
  assert.equal(writes.length, 2); assert.equal(writes[1].body.text, "accept film style");
  assert.equal(writes[1].body.replyToMessageId, bound.messageId); assert.equal(writes[1].body.command, undefined);
  assert.ok(writes.every(request => request.path === "/api/projects/project-one/director"));
  view.state.fail = true;
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(() => flat(view.section()).includes("Conversation connection lost"));
  assert.equal(renderedButton(question(), "Accept and continue").props.disabled, true);
});

test("a Film typed choice always persists through canonical POST and a recorded CAST refusal remains a grounded answer", async context => {
  let intercepted = 0;
  const view = await mounted(context, { blocked: true, beforeSend() { intercepted++; return true; }, post: (request, state) => response(request, state, "Zero's invalid identity ID must be corrected; no pitch was accepted.", 409) });
  const choices = renderedNodes(view.section(), node => node.type === "button" && /^Choose [ABC]$/.test(flat(node)));
  assert.equal(choices.length, 3); assert.ok(choices.every(node => node.props.disabled), "all choices remain visibly held by the recorded CAST gate");
  assert.match(flat(view.section()), /A character record needs correction/);
  assert.match(flat(view.section()), /These directions need a correction/);
  assert.doesNotMatch(flat(view.section()), /Which look would you like/);
  assert.ok(renderedButton(view.section(), "Change something"));
  composer(view.section()).props.onChange({ target: { value: "Let's use C." } });
  await clickRendered(renderedButton(view.section(), "Send"));
  await view.until(tree => flat(tree).includes("no pitch was accepted"));
  const writes = view.state.requests.filter(request => request.method === "POST");
  assert.equal(intercepted, 0, "Film turns cannot be swallowed by legacy typed-yes handling");
  assert.equal(writes.length, 1); assert.equal(writes[0].path, "/api/projects/project-one/director");
  assert.equal(writes[0].body.text, "Let's use C."); assert.equal(writes[0].body.replyToMessageId, binding("project-one").messageId);
  assert.equal(typeof writes[0].body.requestId, "string");
  assert.equal(renderedNodes(view.section(), node => node.type === "button" && flat(node) === "Try again").length, 0, "a refusal is recorded, not retried as a transport failure");
});

test("choice, correction and explicit bounded proof authorization carry the displayed immutable binding through the existing project handler", async context => {
  const view = await mounted(context, { post: response });
  await clickRendered(renderedButton(view.section(), "Choose C"));
  let writes = view.state.requests.filter(request => request.method === "POST");
  assert.deepEqual(writes[0].body.command, { kind: "choose-pitch", binding: binding("project-one"), choice: "C", continueTextPlanning: true });
  await clickRendered(renderedButton(view.section(), "Change something"));
  const correction = renderedNodes(view.section(), node => node.type === "textarea" && node.props.placeholder === "Say it in your own words…")[0];
  correction.props.onChange({ target: { value: "I like B, but make the control interaction stronger." } });
  await clickRendered(renderedButton(view.section(), "Ask the Director"));
  await clickRendered(renderedButton(view.section(), "Draw more pictures"));
  const proofCount = () => renderedNodes(view.section(), node => node.props["aria-label"] === "Planned concept proof frames")[0];
  assert.match(flat(proofCount()), /^13 planned frames/, "the visible plan counts actual recorded frames, not a hardcoded six per pitch");
  const direction = letter => renderedNodes(view.section(), node => node.props["aria-label"] === `Develop pitch ${letter}`)[0];
  assert.ok(["A", "B", "C"].every(letter => direction(letter).props.checked));
  const budget = renderedNodes(view.section(), node => node.props["aria-label"] === "Maximum new proof images")[0];
  assert.equal(budget.props.value, 18);
  direction("A").props.onChange(); direction("B").props.onChange();
  assert.equal(direction("A").props.checked, false); assert.equal(direction("B").props.checked, false); assert.equal(direction("C").props.checked, true);
  assert.match(flat(proofCount()), /^3 planned frames/, "selecting C changes the actual set before authorization");
  budget.props.onChange({ target: { value: "2" } });
  await clickRendered(renderedButton(view.section(), "Authorize proofs · GPU"));
  writes = view.state.requests.filter(request => request.method === "POST");
  assert.deepEqual(writes[1].body.command, { kind: "request-correction", binding: binding("project-one"), note: "I like B, but make the control interaction stronger." });
  assert.deepEqual(writes[2].body.command, { kind: "authorize-proofs", binding: binding("project-one"), letters: ["C"], maxNewRuns: 2 });
  assert.equal(writes[2].body.text, "Authorize C concept proofs, with at most 2 new images.");
  assert.match(flat(view.section()), /approved character identity images are not bound/);
  assert.ok(writes.every(request => request.path === "/api/projects/project-one/director"), "the browser never runs a proof submission loop");
});

test("a failed read disables stale creative decisions while exact proof cancellation and retry retain their canonical identities", async context => {
  let failPost = true;
  const view = await mounted(context, { post(request, state) { if (failPost) { failPost = false; throw new TypeError("Send connection lost"); } return response(request, state); } });
  const current = view.state.snapshots.get("project-one");
  for (const [status, label] of [["waiting-planner", "Waiting for the Planner"], ["admitting", "Starting the next proof"]]) {
    view.state.snapshots.set("project-one", { ...current, state: { ...current.state, proofAuthorizations: [{ authorizationId: "authorized-proof-work", maxNewRuns: 12, usedRuns: 2, status,
      ...(status === "admitting" ? { completedImages: 7, reusedImages: 6 } : {}) }] } });
    await clickRendered(renderedButton(view.section(), "Refresh conversation"));
    await view.until(tree => flat(tree).includes(label));
    assert.notEqual(renderedButton(view.section(), "Cancel proof work").props.disabled, true, `cancellation is available while ${status}`);
    const activity = renderedNodes(view.section(), node => node.props["aria-label"] === "Director proof activity")[0];
    assert.ok(activity, "the same real proof activity remains available beside the composer");
    assert.notEqual(renderedButton(activity, "Stop proof work").props.disabled, true);
    const reviewOrder = renderedNodes(view.section(), node => ["Proof authorization", "Recorded concept proof images", "Current Director question"].includes(node.props["aria-label"]))
      .map(node => node.props["aria-label"]);
    assert.deepEqual(reviewOrder, ["Proof authorization", "Recorded concept proof images", "Current Director question"], "proof progress cannot displace the decision below it");
    assert.doesNotMatch(flat(view.section()), /waiting-planner|admitting/);
    assert.match(flat(view.section()), /New-image budget committed: 2 of 12/);
    assert.doesNotMatch(flat(view.section()), /2.*images used/);
    if (status === "admitting") assert.match(flat(view.section()), /7 proofs completed · 6 existing images reused/);
  }
  view.state.fail = true;
  await clickRendered(renderedButton(view.section(), "Refresh conversation"));
  await view.until(tree => flat(tree).includes("Conversation connection lost"));
  assert.equal(renderedButton(view.section(), "Choose C").props.disabled, true);
  assert.notEqual(renderedButton(view.section(), "Cancel proof work").props.disabled, true);
  assert.notEqual(renderedButton(view.section(), "Stop proof work").props.disabled, true, "a read outage cannot hide the exact active proof Stop");
  await clickRendered(renderedButton(view.section(), "Stop proof work"));
  await view.until(tree => flat(tree).includes("Send connection lost"));
  const attempted = view.state.requests.find(request => request.method === "POST");
  assertCurrentTurn(view.section(), `pending-${attempted.body.requestId}`, attempted.body.text);
  view.state.fail = false;
  await clickRendered(renderedButton(view.section(), "Try again"));
  const writes = view.state.requests.filter(request => request.method === "POST");
  assert.equal(writes.length, 2); assert.deepEqual(writes[0].body, writes[1].body, "retry uses the same requestId and exact authorization");
  assert.deepEqual(writes[1].body.command, { kind: "cancel-proofs", authorizationId: "authorized-proof-work" });
  await view.until(() => !!messageNode(view.section(), `user-${attempted.body.requestId}`));
  assertCurrentTurn(view.section(), `user-${attempted.body.requestId}`, attempted.body.text);
  assert.equal(messageNode(view.section(), `pending-${attempted.body.requestId}`), undefined);
});

test("navigation fences a delayed command result and clears the former project's question and proof material", async context => {
  let release; const pending = new Promise(resolve => { release = resolve; });
  const view = await mounted(context, { post: () => pending });
  context.after(() => { view.runtime.dispose(); release(Response.json({})); });
  await clickRendered(renderedButton(view.section(), "Choose C"));
  const oldRequestId = view.state.requests.find(request => request.method === "POST").body.requestId;
  view.state.projectId = "project-two"; const tree = view.draw();
  assert.doesNotMatch(flat(tree), /question-project-one|Earlier source recommendation|Pitch A · proof/);
  assert.equal(messageNode(tree, `pending-${oldRequestId}`), undefined, "the former project's outgoing bubble cannot leak into the new project");
  await view.until(() => view.streams.length === 2 && flat(view.section()).includes("Film Notes version 2 is accepted"));
  release(Response.json({ userMessage: turn("late-user", "Old answer.", { role: "user" }), assistantMessage: turn("late-reply", "OLD PROJECT RESULT"),
    conversation: view.state.snapshots.get("project-one"), project: { ...mkProject([]), id: "project-one", kind: "visual", song: null } }));
  await view.runtime.flushEffects(); view.draw(); await view.runtime.flushEffects();
  assert.doesNotMatch(flat(view.draw()), /OLD PROJECT RESULT|Old answer/);
  assert.equal(messageNode(view.draw(), "late-user"), undefined);
  assert.equal(messageNode(view.draw(), "late-reply"), undefined);
  assert.deepEqual(view.state.changed, []); assert.equal(view.streams[0].closed, true);
});

test("Film production stages stay visible beside one compact Director conversation with its own fixed composer", async context => {
  const project = { ...mkProject([]), kind: "visual", song: null, id: "project-one", castPolicy: "none", targetDurationSeconds: 30 };
  const client = await mountedArtistWorkspace(context, { clientModules: ["@/components/director/director-sidebar", "@/components/director/director-step-card"],
    handle(url, init = {}) {
      assert.equal(init.method ?? "GET", "GET", "layout cannot admit planning or proof work");
      if (String(url).endsWith("/planning")) return Response.json({ stages: [] });
      if (String(url).endsWith("/director/proposals")) return Response.json({ proposals: [] });
      if (String(url).endsWith("/director")) return Response.json(snapshot("project-one"));
      if (String(url).endsWith("/active-work")) return Response.json({ shots: [] });
      if (String(url).endsWith("/storyboard-board")) return Response.json({ board: null, staleSketchPanelIds: [] });
      assert.fail(`Unexpected layout endpoint: ${url}`);
    } });
  let tree = client.draw(project); await client.runtime.flushEffects(); tree = client.draw(project); await client.runtime.flushEffects();
  assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Director").length, 1);
  assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Production stages").length, 1);
  const grid = renderedNodes(tree, node => node.type === "div" && node.props.className?.startsWith("grid items-start gap-4"))[0];
  assert.ok(grid, "the actual stage/sidebar layout is mounted");
  const children = [grid.props.children].flat(Infinity).filter(Boolean);
  const stagePane = children.find(node => renderedNodes(node, child => child.props["aria-label"] === "Production stages").length > 0);
  const sidebar = children.find(node => renderedNodes(node, child => child.props["aria-label"] === "Director").length > 0);
  assert.ok(stagePane && sidebar && stagePane !== sidebar, "the editor and Director occupy sibling panes");
  assert.equal(renderedNodes(stagePane, node => node.props["aria-label"] === "Director").length, 0);
  assert.equal(renderedNodes(sidebar, node => node.props["aria-label"] === "Director message composer").length, 1);
  assert.equal(renderedNodes(sidebar, node => node.props["aria-label"] === "Director conversation history").length, 1);
  assert.equal(renderedNodes(tree, node => node.type === "button" && /Open advanced editors|Return to Director/.test(flat(node))).length, 0);
});

test("a named motion task updates the actual workspace Shot, while later evidence questions preserve that focus", async context => {
  const packages = await readLtxShotWorkflowPackages();
  const shots = [1, 3, 4, 5].map(index => ({ ...mkShot({ id: `focus-shot-${index}`, index, label: `Opening ${index}`,
    keyframe: ref(`focus-opening-${index}.png`) }), motionPrompt: `Saved motion for opening ${index}.`, ltxPackageId: "ltx25-i2v-two-stage" }));
  const project = mkProject(shots, { id: "focus-project", kind: "visual", song: null, castPolicy: "none", targetDurationSeconds: 30 });
  let current = { ...snapshot(project.id), messages: [], question: null, summary: "Current opening images are ready for review." };
  const posts = [];
  const client = await mountedArtistWorkspace(context, { search: `?stage=motion&shot=${shots[1].id}`,
    clientModules: ["@/components/director/director-sidebar", "@/components/director/use-director-conversation"],
    handle(url, init = {}) {
      const pathname = String(url).split("?")[0], method = init.method ?? "GET";
      if (pathname.endsWith("/director") && method === "POST") {
        const body = JSON.parse(init.body); posts.push(body);
        const userMessage = turn(`focus-user-${posts.length}`, body.text, { role: "user", shotId: body.shotId });
        const assistantMessage = turn(`focus-answer-${posts.length}`, posts.length === 1 ? "Shot 1 bounded motion proposal is ready; no Run was authorized." : "The requested opening evidence is unchanged.",
          { shotId: body.shotId, conversation: { kind: "reply", source: "system", ...(posts.length === 1 ? {
            motionTestProposal: { shotId: shots[0].id, proposalSha: "f".repeat(64) } } : {}) } });
        current = { ...current, messages: [...current.messages, userMessage, assistantMessage] };
        return Response.json({ project, userMessage, assistantMessage, conversation: current });
      }
      assert.equal(method, "GET", "only the explicit Director conversation may write");
      if (pathname.endsWith("/director")) return Response.json(current);
      if (pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
      if (pathname.endsWith("/planning")) return Response.json({ stages: [] });
      if (pathname.endsWith("/active-work")) return Response.json({ shots: [] });
      if (pathname.endsWith("/storyboard-board")) return Response.json({ board: null, staleSketchPanelIds: [] });
      if (pathname.endsWith("/storyboard-board/build")) return Response.json({ approved: false, builtPanelIds: [], plan: null });
      if (pathname.endsWith("/keyframe/render")) return Response.json({ latestAttempt: null, run: null });
      if (pathname === `/api/projects/${project.id}`) return Response.json({ project });
      assert.fail(`Unexpected focus endpoint: ${url}`);
    } });
  const draw = () => client.draw(project, { ltxWorkflowPackages: packages });
  const compose = () => renderedNodes(draw(), node => node.props["aria-label"] === "Director message composer")[0];
  async function until(check) {
    for (let tick = 0; tick < 100; tick++) {
      draw(); await client.runtime.flushEffects();
      if (check(draw())) return;
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail(`Workspace focus did not settle: ${flat(draw())}`);
  }
  function assertFocus(index) {
    const main = renderedNodes(draw(), node => node.props["data-stage"] === "motion")[0];
    assert.ok(flat(main).includes(`Opening ${index}`), "the actual Motion card has the selected Shot label");
    assert.ok(renderedNodes(main, node => node.type === "img" && String(node.props.src).includes(`focus-opening-${index}.png`)).length,
      "the actual Motion card uses the selected opening image");
    assert.ok(flat(compose()).includes(`@Shot ${index} · Opening ${index}`));
  }
  async function send(text) {
    const expected = posts.length + 1;
    renderedNodes(compose(), node => node.type === "textarea")[0].props.onChange({ target: { value: text } });
    await clickRendered(renderedButton(compose(), "Send"));
    await until(tree => posts.length === expected && !!messageNode(tree, `focus-answer-${expected}`));
  }
  await until(() => flat(compose()).includes("@Shot 3") && flat(draw()).includes(current.summary));
  assertFocus(3);
  await send("Prepare a bounded motion test for Shot 1. Do not render yet.");
  await until(() => flat(compose()).includes("@Shot 1"));
  assert.equal(posts[0].shotId, shots[0].id);
  assertFocus(1);
  assert.equal(new URLSearchParams(client.location.search).get("shot"), shots[0].id);
  assert.equal(new URLSearchParams(client.location.search).get("stage"), "motion");
  assert.equal(client.runtime.navigation.some(row => row.method === "replace"), false, "the workspace selection owner updates state and URL without a remount");
  for (const question of ["Which openings need review? Please show the current evidence for Shot 3, Shot 4 and Shot 5.",
    "Show me which current images for Shot 3, Shot 4 and Shot 5 still need visual review.", "What happens next?"]) {
    await send(question);
    assert.equal(posts.at(-1).shotId, shots[0].id, "read-only mentions cannot change the next request's focused Shot");
    assert.deepEqual(posts.at(-1).motionTest, { messageId: "focus-answer-1", proposalSha: "f".repeat(64), shotId: shots[0].id });
    assertFocus(1);
    assert.equal(new URLSearchParams(client.location.search).get("shot"), shots[0].id);
  }
  assert.equal(client.requests.filter(row => row.options.method === "POST").length, posts.length);
});


test('the actual selected-asset handoff remains visible beside the composer without a new decision or write',async context=>{
 const nextStep='Your selected images are saved. Confirm Kael and Vire forms and story roles, then prepare the unaccepted cast draft.';
 const makeSnapshot=projectId=>{const current=snapshot(projectId);return {...current,question:null,state:{...current.state,assets:{binding:null,phaseId:'saved-phase',cards:[],castNeeds:[],authorizations:[],carryForwardArtifactId:null,error:null,nextStep}}};};
 const view=await mounted(context,{makeSnapshot}),tree=view.section();
 const pinned=renderedNodes(tree,node=>node.props['aria-label']==='Next asset step');
 assert.equal(pinned.length,1);assert.equal(flat(pinned[0]),nextStep);
 const compose=renderedNodes(tree,node=>node.props['aria-label']==='Director message composer')[0];
 assert.equal(renderedNodes(compose,node=>node.props['aria-label']==='Next asset step').length,1);
 const history=renderedNodes(tree,node=>node.type==='details'&&flat(node).startsWith('History and full records'))[0];
 assert.equal(renderedNodes(history,node=>node.props['aria-label']==='Next asset step').length,0);
 assert.equal(renderedNodes(tree,node=>node.props['aria-label']==='Current Director question').length,0);
 await clickRendered(renderedButton(tree,'Refresh conversation'));
 await view.until(()=>view.state.requests.filter(row=>row.path.endsWith('/director')).length>=2);
 assert.equal(flat(renderedNodes(view.section(),node=>node.props['aria-label']==='Next asset step')[0]),nextStep);
 const current=view.state.snapshots.get('project-one'),question={...snapshot().question,title:'Film cast identity links · version 2 · your review',
  reviewSummary:[{label:'Kael: a light-being',value:'Kael: a light-being → Kael; reviewed form: a shifting light form'}],nextStep:'All A/B/C creative words are unchanged. Review these exact identity links.'};
 view.state.snapshots.set('project-one',{...current,question});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(tree=>flat(tree).includes(question.title));
 const review=renderedNodes(view.section(),node=>node.props['aria-label']==='Current Director question')[0];
 assert.ok(flat(review).includes(question.reviewSummary[0].value));assert.ok(flat(review).includes(question.nextStep));
 const oldError='Original asset phase was bound to the prior direction.';
 const afterReview=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...afterReview,question:null,state:{...afterReview.state,assets:{...afterReview.state.assets,error:oldError,
  nextStep:'Your selected images and reviewed cast links are saved. Film style is a separate proposal and review.',completedHandoff:{artifactId:'accepted-linked-look',version:3}}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(tree=>renderedNodes(tree,node=>node.props['aria-label']==='Completed asset handoff').length===1);
 const completed=renderedNodes(view.section(),node=>node.props['aria-label']==='Completed asset handoff')[0];
 assert.equal(renderedNodes(completed,node=>node.props.role==='alert').length,0,'the historical phase error is not a current blocker');
 const records=renderedNodes(completed,node=>node.type==='details'&&flat(node).startsWith('Asset phase history'))[0];
 assert.ok(flat(records).includes(oldError),'the original error remains readable in history');
 assert.equal(renderedNodes(completed,node=>node.type==='button').length,0,'completed asset history cannot repeat old role/adoption actions');
 assert.equal(view.state.requests.some(row=>row.method!=='GET'),false,'display/reconnect cannot save forms or make a planning decision');
});


test('earlier asset sources display preserved history while exact active Stop and current-source errors remain available',async context=>{
 const oldError='The asset story or project changed. Reload its current review.';
 const card={cardId:'earlier-card',cardSha:'c'.repeat(64),kind:'character',name:'Earlier Mira',role:'Recorded story role',description:'Exact original design',picture:'Exact original picture',officialId:'official-mira',
  selectedConceptId:'selected-image',reviewed:true,castLinked:false,sourceArtifactSha256:'d'.repeat(64),candidates:[{conceptId:'selected-image',index:0,runId:'original-image-run',status:'completed',ref:ref('original-image.png'),sourceSha:'e'.repeat(64),artSha256:'d'.repeat(64),byteLength:99,error:null}]};
 const makeSnapshot=projectId=>{const current=snapshot(projectId);return {...current,question:null,state:{...current.state,
  assets:{binding:{projectId,sourceSha:'a'.repeat(64)},phaseId:'earlier-phase',historicalSource:true,cards:[card],castNeeds:[{index:0,needs:'Mira',why:'Recorded need',embodiment:'human'}],
   authorizations:[{authorizationId:'exact-active-grant',status:'admitting',completedImages:0,reusedImages:0,usedRuns:1,maxNewRuns:1,error:null}],carryForwardArtifactId:null,error:oldError,
   nextStep:'Earlier asset-phase history remains available; current footage can be edited.'},
  characterReferences:{projectId,characters:[],error:oldError,historicalSource:true}}};};
 const view=await mounted(context,{makeSnapshot,post:response});
 const original=structuredClone(view.state.snapshots.get('project-one').state.assets);
 let tree=view.section(),earlier=renderedNodes(tree,node=>node.props['aria-label']==='Earlier asset phase')[0];
 assert.ok(earlier);assert.match(flat(earlier),/earlier project source/);
 assert.equal(renderedNodes(earlier,node=>node.props.role==='alert').length,0);
 assert.doesNotMatch(flat(earlier),/identity links are accepted|Confirm form and story role|Prepare updated cast draft|Authorize .*asset images/);
 const history=renderedNodes(earlier,node=>node.type==='details'&&flat(node).startsWith('Asset phase history'))[0];
 assert.ok(history);assert.notEqual(history.props.open,true);assert.ok(flat(history).includes(oldError));
 assert.ok(flat(history).includes(card.picture));assert.ok(flat(history).includes(card.sourceArtifactSha256));
 const candidate=renderedNodes(history,node=>node.type==='img'&&node.props.alt==='Earlier Mira candidate 1')[0];assert.ok(candidate);
 assert.equal(new URL(candidate.props.src,'http://sandbox').searchParams.get('w'),'320','a 112 px candidate tile is a thumbnail');
 assert.ok(opensOriginal(history,candidate),'Inspect opens the original candidate image');
 assert.equal(renderedNodes(history,node=>node.type==='button').length,0,'historical cards cannot repeat pick, role or adoption actions');
 assert.ok(renderedButton(earlier,'Stop asset images'),'active Stop remains outside collapsed history');
 const references=renderedNodes(tree,node=>node.props['aria-label']==='Earlier character reference history')[0];
 assert.ok(references);assert.equal(renderedNodes(references,node=>node.props.role==='alert').length,0);
 const referenceHistory=renderedNodes(references,node=>node.type==='details')[0];
 assert.ok(flat(referenceHistory).includes(oldError));assert.notEqual(referenceHistory.props.open,true);
 assert.deepEqual(view.state.snapshots.get('project-one').state.assets,original,'display does not fabricate cast links or completedHandoff');
 assert.equal(view.state.requests.some(row=>row.method!=='GET'),false);
 await clickRendered(renderedButton(earlier,'Stop asset images'));
 await view.until(tree=>flat(tree).includes('The exact answer was recorded.'));
 const writes=view.state.requests.filter(row=>row.method==='POST');
 assert.deepEqual(writes[0].body.command,{kind:'cancel-asset-candidates',authorizationId:'exact-active-grant'});
 assert.equal(writes[0].path,'/api/projects/project-one/director');
 for(const status of ['authorized','ready','running','stopping']) {
  const current=view.state.snapshots.get('project-one');
  view.state.snapshots.set('project-one',{...current,state:{...current.state,assets:{...current.state.assets,authorizations:[{...original.authorizations[0],status}]}}});
  await clickRendered(renderedButton(view.section(),'Refresh conversation'));
  await view.until(tree=>flat(tree).includes(`${status} · 0 images complete`));
  earlier=renderedNodes(view.section(),node=>node.props['aria-label']==='Earlier asset phase')[0];
  assert.notEqual(renderedButton(earlier,'Stop asset images').props.disabled,true,`${status} keeps the exact cancellation visible`);
 }
 const current=view.state.snapshots.get('project-one'),currentError='The current candidate image bytes are unavailable.';
 view.state.snapshots.set('project-one',{...current,state:{...current.state,assets:{...current.state.assets,historicalSource:undefined,error:currentError,authorizations:[]},
  characterReferences:{projectId:'project-one',characters:[],error:currentError}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(tree=>renderedNodes(tree,node=>node.props.role==='alert'&&flat(node)===currentError).length===2);
 tree=view.section();assert.equal(renderedNodes(tree,node=>node.props['aria-label']==='Earlier asset phase').length,0);
 assert.ok(renderedButton(tree,'Confirm form and story role'),'current role review retains its existing visible, refused control');
 assert.equal(renderedButton(tree,'Confirm form and story role').props.disabled,true);
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1,'refresh and error presentation add no new command');
});

test('composer navigation focuses existing pending roles and cast-draft review without changing values, following history or sending a command',async context=>{
 const makeSnapshot=projectId=>{
  const current=snapshot(projectId),cards=['Kael','Vire'].map((name,index)=>({cardId:`asset-${index}`,cardSha:'c'.repeat(64),kind:'character',name,role:'Recorded story role',description:'Exact source design',picture:'Exact source picture',officialId:`official-${index}`,
   selectedConceptId:`selected-${index}`,reviewed:true,castLinked:false,sourceArtifactSha256:'d'.repeat(64),candidates:[{conceptId:`selected-${index}`,index:0,runId:`asset-run-${index}`,status:'completed',ref:ref(`asset-${index}.png`),sourceSha:'e'.repeat(64),artSha256:'d'.repeat(64),byteLength:99,error:null}]}));
  return {...current,question:null,state:{...current.state,assets:{binding:{projectId},phaseId:'reviewed-images',cards,castNeeds:[{index:0,needs:'Kael: light guide',why:'Recorded source',embodiment:'light-being'},{index:1,needs:'Vire: human wanderer',why:'Recorded source',embodiment:'human'}],
   authorizations:[],carryForwardArtifactId:null,error:null,nextStep:'Your selected images are saved. Confirm each form and story role, then prepare the unaccepted cast draft.'}}};
 };
 const view=await mounted(context,{makeSnapshot}),scrolls=[],focus=[],history=historyPane(view.section());
 const dom=(cardId,top)=>({dataset:{directorAssetRole:cardId},getBoundingClientRect:()=>({top}),focus:options=>focus.push({cardId,options}),scrollIntoView:()=>assert.fail('navigation must scroll only the existing transcript')});
 const targets=[dom('asset-0',-3000),dom('asset-1',-1000)],draftTarget={dataset:{directorAssetAction:'prepare-cast-draft'},getBoundingClientRect:()=>({top:400}),focus:options=>focus.push({cardId:'cast-draft',options})};
 const pane={scrollHeight:7000,scrollTop:6400,clientHeight:600,getBoundingClientRect:()=>({top:200}),querySelectorAll:()=>[...targets,draftTarget],scrollTo(options){scrolls.push(options);this.scrollTop=options.top;}};
 history.props.ref.current=pane;history.props.onScroll({currentTarget:pane});
 const before=structuredClone(view.state.snapshots.get('project-one'));
 let compose=renderedNodes(view.section(),node=>node.props['aria-label']==='Director message composer')[0];
 assert.ok(renderedButton(compose,"Review Kael's form and role"),'the pinned next step offers a visible route to the existing role gate');
 const roles=()=>renderedNodes(view.section(),node=>node.type==='select'&&/Story role for/.test(node.props['aria-label']??''));
 assert.deepEqual(roles().map(node=>[node.props['data-director-asset-role'],node.props.value]),[['asset-0',''],['asset-1','']]);
 await clickRendered(renderedButton(compose,"Review Kael's form and role"));
 assert.deepEqual(focus,[{cardId:'asset-0',options:{preventScroll:true}}]);assert.equal(scrolls.length,1);assert.ok(scrolls[0].top<6400);
 assert.deepEqual(roles().map(node=>node.props.value),['',''],'focusing cannot choose a story role');
 view.state.snapshots.set('project-one',{...before,messages:[...before.messages,turn('post-navigation-update','A fresh read-only progress observation.')]});
 view.streams[0].send([{id:'role-navigation-read',ts:ZERO,projectId:'project-one'}]);
 await view.until(tree=>flat(tree).includes('A fresh read-only progress observation.'));
 assert.equal(scrolls.length,1,'reviewing a role opts out of automatic transcript following');
 let current=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...current,state:{...current.state,assets:{...current.state.assets,cards:current.state.assets.cards.map((card,index)=>index===0?{...card,castLinked:true}:card)}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>roles().length===1);
 compose=renderedNodes(view.section(),node=>node.props['aria-label']==='Director message composer')[0];
 await clickRendered(renderedButton(compose,"Review Vire's form and role"));assert.deepEqual(focus.at(-1),{cardId:'asset-1',options:{preventScroll:true}});
 current=view.state.snapshots.get('project-one');
 view.state.snapshots.set('project-one',{...current,state:{...current.state,assets:{...current.state.assets,cards:current.state.assets.cards.map(card=>({...card,castLinked:true}))}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>roles().length===0);
 compose=renderedNodes(view.section(),node=>node.props['aria-label']==='Director message composer')[0];
 await clickRendered(renderedButton(compose,'Review updated cast draft'));
 assert.deepEqual(focus.at(-1),{cardId:'cast-draft',options:{preventScroll:true}});
 const prepare=renderedButton(view.section(),'Prepare updated cast draft');assert.equal(prepare.props['data-director-asset-action'],'prepare-cast-draft');
 assert.equal(view.state.requests.some(row=>row.method!=='GET'),false,'navigation cannot confirm a form, select an image or prepare a draft');
 const completed=view.state.snapshots.get('project-one');view.state.snapshots.set('project-one',{...completed,state:{...completed.state,assets:{...completed.state.assets,error:'The current phase is blocked.'}}});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(tree=>flat(tree).includes('The current phase is blocked.'));
 compose=renderedNodes(view.section(),node=>node.props['aria-label']==='Director message composer')[0];
 assert.equal(renderedNodes(compose,node=>node.type==='button'&&flat(node)==='Review updated cast draft').length,0,'a refused phase cannot present an actionable continuation');
});

test('recorded model failure recovers on read and retries one exact artist turn while live progress keeps updating',async context=>{
  const input={requestId:'retained-chat-identity',text:'Recommend a spatial correction for the light form.',shotId:null},gate=deferred();
  const makeSnapshot=projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,
    turn('original-artist',input.text,{role:'user',conversation:{kind:'reply',source:'artist'}}),
    turn('original-failed-answer','No model answer was received.',{conversation:{kind:'reply',source:'advisor',reading:{mode:'creative',modelInvoked:true,status:'failed',error:'Brain did not answer within 180000ms.',sources:[],timings:{firstTokenMs:null},validation:[]}}})],
    state:{...current.state,execution:{requestId:input.requestId,requestLedgerId:'existing-request-row',attempt:1,phase:'failed',startedAt:ZERO,updatedAt:ZERO,
      userMessageId:'original-artist',assistantMessageId:'original-failed-answer',roomPassId:'failed-room',model:null,answerPieces:0,answerChars:0,answerPreview:'Stale words written before the rule.',
      error:'Brain did not answer within 180000ms.',retryable:true,input}}};};
  const view=await mounted(context,{two:true,makeSnapshot,post:()=>gate.promise});
  await view.until(()=>flat(view.section('Operations conversation')).includes('Model request timed out'));
  /* S1 delivery: a failed turn shows its status and error, never a preview, even one an older record carries. */
  assert.doesNotMatch(flat(view.section()),/Stale words written before the rule|Provisional reply/);
  for(const label of ['Sidebar conversation','Operations conversation']) {
    const tree=view.section(label);assert.match(flat(tree),/Ready for retry of this same conversation/);
    assert.equal(renderedNodes(tree,node=>node.type==='button'&&flat(node)==='Try again').length,1);
    assert.doesNotMatch(flat(messageNode(tree,'original-failed-answer')),/Creative suggestion · not accepted/);
  }
  const retrying=clickRendered(renderedButton(view.section(),'Try again'));
  await view.until(()=>view.state.requests.some(row=>row.method==='POST'));
  const outgoing=view.state.requests.find(row=>row.method==='POST');assert.deepEqual(outgoing.body,{...input,retry:true});
  assert.equal(messageNode(view.section(),`pending-${input.requestId}`),undefined,'retry never duplicates the already recorded artist message');
  assert.ok(messageNode(view.section(),'original-artist'));
  for(const [phase,label,patch] of [['reading-context','Reading project context',{}],['waiting-capacity','Waiting for model capacity',{}],
    ['model-processing','Model processing the prompt',{}],['generating','Generating a reply',{answerPieces:2,answerChars:13,answerPreview:'Keep a gap.'}]]) {
    const current=view.state.snapshots.get('project-one');
    view.state.snapshots.set('project-one',{...current,state:{...current.state,execution:{...current.state.execution,...patch,phase,attempt:2,
      startedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),error:null,retryable:false,assistantMessageId:null}}});
    view.streams[0].send([{id:`actual-${phase}`,ts:new Date().toISOString(),projectId:'project-one'}]);
    await view.until(()=>flat(view.section()).includes(label));
    assert.ok(messageNode(view.section(),'original-artist'));assert.equal(messageNode(view.section(),`pending-${input.requestId}`),undefined);
  }
  /* Progress only (S1 delivery): even a record that carried provisional words shows none of them, only the counts. */
  assert.doesNotMatch(flat(view.section()),/Provisional reply|Keep a gap\./);
  assert.match(flat(view.section()),/2 answer updates · 13 characters/);
  /* The reply thinks out loud too: one line until opened, then the states this view saw as steps. */
  const activity=()=>renderedNodes(view.section(),node=>node.props['aria-label']==='Director conversation activity')[0];
  const opener=()=>renderedNodes(activity(),node=>node.type==='button'&&String(node.props['aria-controls']??'').startsWith('director-reply-thinking-'))[0];
  assert.equal(opener().props['aria-expanded'],false,'the reply\'s thinking starts collapsed');
  assert.match(flat(activity()),/Thinking… Generating a reply/);
  await clickRendered(opener());
  assert.equal(opener().props['aria-expanded'],true);
  const seenSteps=renderedNodes(activity(),node=>node.type==='li'&&node.props['data-step-state']).map(node=>[node.props['data-step-state'],flat(node).replace(/ \d+:\d\d$/,'')]);
  assert.deepEqual(seenSteps.slice(-4),[['done','Reading project context'],['done','Waiting for model capacity'],['done','Model processing the prompt'],['current','Generating a reply']],
    'every state this attempt passed through, in order, the newest in progress');
  assert.ok(seenSteps.every(([,label])=>label!=='Model request timed out'),'the failed first attempt is not this attempt\'s step');
  assert.doesNotMatch(flat(activity()),/Provisional reply|Keep a gap\./,'opened, the steps show and no word of the unchecked reply');
  assert.equal(renderedNodes(activity(),node=>node.type==='details').length,0);
  assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1,'opening the thinking sends nothing');
  const current=view.state.snapshots.get('project-one'),userMessage=current.messages.find(row=>row.id==='original-artist');
  const assistantMessage=turn('retry-answer','Keep a visible gap between the light form and the floor.',{conversation:{kind:'reply',source:'advisor',reading:{mode:'creative',modelInvoked:true,status:'completed',sources:[],timings:{firstTokenMs:15},validation:[]}}});
  const next={...current,messages:[...current.messages,assistantMessage],state:{...current.state,execution:{...current.state.execution,phase:'complete',assistantMessageId:assistantMessage.id,retryable:false}}};
  view.state.snapshots.set('project-one',next);gate.resolve(Response.json({userMessage,assistantMessage,conversation:next}));await retrying;
  await view.until(()=>!!messageNode(view.section(),'retry-answer'));
  assert.equal(renderedNodes(view.section(),node=>node.props['data-director-message-id']==='original-artist').length,1);
  assert.ok(messageNode(view.section(),'original-failed-answer'),'failed assistant evidence remains available');
  assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1);
  assert.equal(renderedNodes(view.section(),node=>node.type==='button'&&flat(node)==='Try again').length,0);
  await clickRendered(renderedButton(view.section(),'Refresh conversation'));assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1);
});

test("an answer withheld because the records changed reads as withheld, not as a failed request, and offers the same retry",async context=>{
  /* Wave 2 step 3, PT1: K5b's answer was withheld when a planning pass landed, and the turn could not be retried. */
  const input={requestId:'withheld-source-changed',text:'Suggest whether the jetty clip can be lengthened.',shotId:null};
  const makeSnapshot=projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,
    turn('withheld-artist',input.text,{role:'user',conversation:{kind:'reply',source:'artist'}}),
    turn('withheld-answer','The project records changed while I was answering, so I withheld that answer. Retry this message for an answer from the current records.',
      {conversation:{kind:'reply',source:'advisor',reading:{mode:'creative',modelInvoked:true,status:'completed',sources:[],timings:{},
        validation:['Current project identity changed during inference; outdated answer withheld.']}}})],
    state:{...current.state,execution:{requestId:input.requestId,requestLedgerId:'withheld-request-row',attempt:1,phase:'failed',startedAt:ZERO,updatedAt:ZERO,
      userMessageId:'withheld-artist',assistantMessageId:'withheld-answer',roomPassId:'withheld-room',model:null,answerPieces:0,answerChars:0,answerPreview:'',
      error:null,retryable:true,withheld:'source-changed',input}}};};
  const view=await mounted(context,{two:true,makeSnapshot});
  await view.until(()=>flat(view.section('Operations conversation')).includes('Answer withheld · the records changed'));
  for(const label of ['Sidebar conversation','Operations conversation']) {
    const tree=view.section(label);
    assert.match(flat(tree),/Answer withheld · the records changed/);
    assert.doesNotMatch(flat(tree),/Model request failed/,'a withheld answer is not a failed request');
    assert.equal(renderedNodes(tree,node=>node.type==='button'&&flat(node)==='Try again').length,1,'the existing retry is offered');
    assert.match(flat(messageNode(tree,'withheld-answer')),/Answer withheld · the records changed/,'the reply says why it was withheld');
  }
  assert.equal(view.state.requests.some(row=>row.method!=='GET'),false,'reading the withheld state sends nothing');
});

test("literal action/framing previews target the named Shot through mounted Send instead of the prior workspace selection",async context=>{
  browser(context);
  const shots=[1,2,4].map(index=>({...mkShot({id:`literal-focus-${index}`,index,label:`Literal opening ${index}`,keyframe:ref(`literal-focus-${index}.png`)}),motionPrompt:`Current motion ${index}.`}));
  const project=mkProject(shots,{id:"literal-focus-project",kind:"visual",song:null,castPolicy:"none"});
  let current={...snapshot(project.id),messages:[],question:null,summary:"Literal motion previews are ready."};
  const posts=[],selected=[];
  context.mock.method(globalThis,"fetch",async(url,init={})=>{
    const pathname=String(url).split("?")[0],method=init.method??"GET";
    if(pathname.endsWith("/director/proposals"))return Response.json({proposals:[]});
    if(pathname.endsWith("/director")&&method==="GET")return Response.json(current);
    if(pathname.endsWith("/director")&&method==="POST"){
      const body=JSON.parse(init.body);posts.push(body);
      const userMessage=turn(`literal-focus-user-${posts.length}`,body.text,{role:"user",shotId:body.shotId});
      const assistantMessage=turn(`literal-focus-answer-${posts.length}`,"Review the exact literal motion words.",{shotId:body.shotId,conversation:{kind:"reply",source:"agent"}});
      current={...current,messages:[...current.messages,userMessage,assistantMessage]};
      return Response.json({project,userMessage,assistantMessage,conversation:current});
    }
    assert.equal(method,"GET");assert.equal(pathname,`/api/projects/${project.id}`);return Response.json({project});
  });
  const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:["@/components/director/use-director-conversation"]});
  context.after(()=>runtime.dispose());
  const {DirectorChat}=await runtime.load("@/components/director-chat");
  const props={project,selectedShot:shots[2],onClearSelection(){},onProjectUpdated(){},onSelectShot:id=>selected.push(id)};
  const draw=()=>runtime.render(DirectorChat,props);
  const input=()=>renderedNodes(draw(),node=>node.props["aria-label"]==="Director message composer")[0];
  async function until(check){for(let tick=0;tick<100;tick++){draw();await runtime.flushEffects();if(check(draw()))return;await new Promise(resolve=>setImmediate(resolve));}assert.fail("Literal Send did not settle.");}
  await until(tree=>flat(tree).includes(current.summary));
  const exactRelativeClauseRequest="As the simulated filmmaker, preview motion for Shot 2 using these exact action words: “The kneeling woman brushes one exposed joint on the small mechanical being with the fabric cuff at her wrist, which remains attached to the jacket she is wearing. She rises to standing, turns toward the barred doorway in the right background and takes one short step toward it. The small mechanical being rolls beside her toward that doorway, with its central spindle still attached to its body.” and these exact framing words: “The view slowly widens as she rises, keeping her head, hands and boots, the mechanical being’s complete body and rolling supports, and the barred doorway in the right background visible together.”. Do not save or render.";
  const shortRequest=(verb,index)=>`As the simulated filmmaker, ${verb} motion for Shot ${index} using these exact action words: “The woman pauses beside the mechanical body.” and these exact framing words: “The view pulls slowly back from the glass globe.”. Do not save or render.`;
  for(const [text,index]of [[shortRequest("preview",2),2],[shortRequest("revise",1),1],[exactRelativeClauseRequest,2]]){
    const count=posts.length+1;
    renderedNodes(input(),node=>node.type==="textarea")[0].props.onChange({target:{value:text}});
    await clickRendered(renderedButton(input(),"Send"));
    await until(tree=>posts.length===count&&!!messageNode(tree,`literal-focus-answer-${count}`));
    assert.equal(posts.at(-1).shotId,`literal-focus-${index}`,"explicit conversational target must reach the same server source guard without manual navigation");
    assert.equal(posts.at(-1).text,text,"the two literal quotations and agent prefix survive Send verbatim");
    assert.equal(selected.at(-1),`literal-focus-${index}`,"the existing workspace selection callback follows the named task");
    assert.equal(posts.at(-1).motionTest,undefined,"a literal preview cannot inherit unrelated render authorization context");
  }
});


test('the Edit companion condenses applied history and Preview and Undo retain the exact saved entry binding',async context=>{
 const hash='a'.repeat(64),base={version:1,id:'companion-sequence',name:'Original name',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]},changed={...base,name:'Reviewed name'};
 const review={version:1,messageId:'applied-review',sourceSha256:hash,projectId:'project-one',requestId:'proposal-request',userMessageId:'artist-request',requestText:'Rename the cut',expected:'base',sequence:base,
  commands:[{kind:'rename',name:'Reviewed name'}],proposedSequenceSha256:'b'.repeat(64),before:{frames:0,instances:0},after:{frames:0,instances:0},changes:['Rename Original name to Reviewed name.']};
 const editor={version:1,revision:8,cursor:'exact-applied-entry',history:[{id:'base-entry',parentId:null,label:'Start',createdAt:ZERO,sequence:base},{id:'exact-applied-entry',parentId:'base-entry',label:'Director edit',createdAt:ZERO,sequence:changed}],redoIds:[],versions:[],exports:[]};
 const projectFields={editor},calls=[],actions={entryId:editor.cursor,canUndo:true,busy:false,preview:()=>calls.push('preview'),undo:async id=>calls.push(id)};
 const view=await mounted(context,{projectFields,chatProps:{editingSequence:true,companionActions:actions},makeSnapshot:projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,
  turn('earlier-answer','An earlier repeated status reply.',{ts:'2026-10-14T10:01:00Z'}),
  turn(review.messageId,'Review the precise renamed cut.',{ts:'2026-10-14T10:02:00Z',conversation:{kind:'reply',source:'director',editSequenceReview:review}}),
  turn('artist-confirmation','Yes',{role:'user',ts:'2026-10-14T10:03:00Z'}),
  turn('applied-ack','The exact rename was saved with its source evidence.',{ts:'2026-10-14T10:04:00Z',conversation:{kind:'reply',source:'system',editSequenceApplied:{messageId:review.messageId,sourceSha256:hash,entryId:editor.cursor,sequenceSha256:review.proposedSequenceSha256,replayed:false}}})]};}});
 const history=()=>renderedNodes(view.section(),node=>node.type==='details'&&flat(node).startsWith('History and full records'))[0];
 assert.ok(history());assert.notEqual(history().props.open,true);
 assert.ok(messageNode(history(),review.messageId));assert.ok(messageNode(history(),'applied-ack'));assert.ok(messageNode(history(),'earlier-answer'));
 assert.ok(messageNode(history(),'artist-confirmation'),'the adjacent confirmation is retained with its archived applied acknowledgement');
 const summary=()=>renderedNodes(view.section(),node=>node.props['aria-label']==='Latest applied sequence edit')[0];
 assert.match(flat(summary()),/Edit applied.*Rename Original name to Reviewed name/);assert.doesNotMatch(flat(summary()),/sourceSha256|exact-applied-entry|applied-review/);
 await clickRendered(renderedButton(summary(),'Preview'));assert.deepEqual(calls,['preview']);
 await clickRendered(renderedButton(summary(),'Undo this edit'));assert.deepEqual(calls,['preview','exact-applied-entry']);
 projectFields.editor={...editor,revision:9,cursor:'later-identical-entry',history:[...editor.history,{...editor.history[1],id:'later-identical-entry',parentId:editor.cursor}]};actions.entryId='later-identical-entry';
 assert.equal(renderedButton(summary(),'Undo this edit').props.disabled,true,'a later manual entry with byte-identical sequence cannot borrow the old acknowledgement');
 await renderedButton(summary(),'Undo this edit').props.onClick();assert.equal(calls.length,2);
 const current=view.state.snapshots.get('project-one');view.state.snapshots.set('project-one',{...current,messages:current.messages.map(message=>message.id==='applied-ack'?{...message,conversation:{...message.conversation,editSequenceApplied:{...message.conversation.editSequenceApplied,entryId:undefined}}}:message)});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>renderedButton(summary(),'Undo this edit').props.disabled);
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,0,'Preview and the guarded Editor Undo bridge do not fabricate conversation submissions');
});


test('archived structured Editor replies retain their adjacent request in History without hiding current or unanswered turns',async context=>{
 const hash='a'.repeat(64),sequence={version:1,id:'paired-sequence',name:'Kept cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]};
 const editor={version:1,revision:35,cursor:'entry35',history:[{id:'entry35',parentId:null,label:'Kept',createdAt:ZERO,sequence}],redoIds:[],versions:[],exports:[],requests:[]};
 const currentReview=revision=>({version:1,projectId:'project-one',expected:hash,revision,entryId:`entry${revision}`,sequence,sequenceSha256:hash,context:null,exportCount:0,currentExport:null,releaseApproval:'not-recorded'});
 const user=turn('paired-user','Show me the current cut.',{role:'user',ts:'2026-10-14T10:01:00Z'});
 const answer=revision=>turn('paired-answer','The exact saved cut.',{ts:'2026-10-14T10:02:00Z',conversation:{kind:'reply',source:'system',currentEditReview:currentReview(revision)}});
 const view=await mounted(context,{projectFields:{editor},chatProps:{editingSequence:true},makeSnapshot:projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[user,answer(34)]};}});
 function parts(){const pane=historyPane(view.section()),history=renderedNodes(pane,node=>node.type==='details'&&flat(node).startsWith('History and full records'))[0];
  return {history,foreground:{type:'foreground',props:{children:pane.props.children.filter(node=>node!==history)}}};}
 let {history,foreground}=parts();assert.ok(history);assert.notEqual(history.props.open,true);
 assert.equal(renderedNodes(history,node=>node.props['data-director-message-id']==='paired-user').length,1);
 assert.equal(renderedNodes(history,node=>node.props['data-director-message-id']==='paired-answer').length,1);
 assert.equal(messageNode(foreground,'paired-user'),undefined,'the old request cannot remain as an orphan above the current composer');
 assert.equal(messageNode(foreground,'paired-answer'),undefined);
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>!!messageNode(parts().history,'paired-user'));
 assert.equal(renderedNodes(view.section(),node=>node.props['data-director-message-id']==='paired-user').length,1,'refresh preserves the durable identity once');
 let current=view.state.snapshots.get('project-one');view.state.snapshots.set('project-one',{...current,messages:[...current.messages,{...user,id:'current-pair-user',ts:'2026-10-14T10:03:00Z'},{...answer(35),id:'current-pair-answer',ts:'2026-10-14T10:04:00Z'}]});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>!!messageNode(parts().foreground,'current-pair-answer'));
 assert.ok(messageNode(parts().foreground,'current-pair-user'),'the current cut request and current reply remain together in front');
 const compactCut=renderedNodes(parts().foreground,node=>node.props['aria-label']==='Current sequence cut review')[0];
 assert.match(flat(compactCut),/No export for this revision · artist approval pending/);
 current=view.state.snapshots.get('project-one');const waiting=turn('unanswered-user','Fade out the selected clip.',{role:'user',ts:'2026-10-14T10:05:00Z'});
 view.state.snapshots.set('project-one',{...current,messages:[...current.messages,waiting]});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>!!messageNode(parts().foreground,'unanswered-user'));
 assert.equal(messageNode(parts().history,'unanswered-user'),undefined,'an unanswered user is not inferred to be historical');
 current=view.state.snapshots.get('project-one');const unrelated=turn('unrelated-user','I have another question.',{role:'user',ts:'2026-10-14T10:06:00Z'}),ordinary=turn('ordinary-history','Earlier ordinary response.',{ts:'2026-10-14T10:07:00Z',conversation:{kind:'reply',source:'advisor',historical:true}});
 view.state.snapshots.set('project-one',{...current,messages:[...current.messages,unrelated,ordinary]});
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>!!messageNode(parts().foreground,'unrelated-user'));
 assert.equal(messageNode(parts().history,'unrelated-user'),undefined,'an unrelated archived reply does not trigger Editor pairing');
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,0);
 assert.deepEqual(user,{id:'paired-user',ts:'2026-10-14T10:01:00Z',role:'user',shotId:null,shotLabel:null,text:'Show me the current cut.'});
});


test('a newly applied Editor result reveals its concise summary once and preserves the exact confirmation payload',async context=>{
 const hash='a'.repeat(64),base={version:1,id:'reveal-sequence',name:'Original cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]},changed={...base,name:'Reviewed cut'};
 const review={version:1,messageId:'reveal-proposal',sourceSha256:hash,projectId:'project-one',requestId:'proposal-request',userMessageId:'request-user',requestText:'Rename this cut',expected:hash,sequence:base,
  commands:[{kind:'rename',name:changed.name}],proposedSequenceSha256:'b'.repeat(64),before:{frames:0,instances:0},after:{frames:0,instances:0},changes:['Rename Original cut to Reviewed cut.']};
 const first={id:'before',parentId:null,label:'Original',createdAt:ZERO,sequence:base},projectFields={editor:{version:1,revision:1,cursor:first.id,history:[first],redoIds:[],versions:[],exports:[],requests:[]}};
 const actions={entryId:first.id,canUndo:true,busy:false,preview(){},async undo(){}},focused=[],hydration=[];
 const view=await mounted(context,{projectFields,chatProps:{editingSequence:true,companionActions:actions,onProjectUpdated:project=>hydration.push(project)},makeSnapshot:projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[turn(review.messageId,'Review the renamed cut.',{conversation:{kind:'reply',source:'director',editSequenceReview:review}})]};},
  post(request,state){
   const updatedEditor={...projectFields.editor,revision:2,cursor:'applied-entry',history:[first,{id:'applied-entry',parentId:first.id,label:'Director edit',createdAt:ZERO,sequence:changed}]};actions.entryId='applied-entry';
   const userMessage=turn('reveal-confirmation',request.body.text,{role:'user',ts:'2026-10-14T10:01:00Z'}),assistantMessage=turn('reveal-applied','The exact edit was applied.',{ts:'2026-10-14T10:02:00Z',conversation:{kind:'reply',source:'system',editSequenceApplied:{messageId:review.messageId,sourceSha256:hash,sequenceSha256:review.proposedSequenceSha256,entryId:'applied-entry',replayed:false}}});
   const current=state.snapshots.get('project-one'),conversation={...current,messages:[...current.messages,userMessage,assistantMessage]};state.snapshots.set('project-one',conversation);
   return Response.json({userMessage,assistantMessage,conversation,project:{...mkProject([]),id:'project-one',kind:'visual',song:null,...projectFields,editor:updatedEditor}});
  }});
 const pane={scrollTop:0,scrollHeight:1000,clientHeight:240,getBoundingClientRect:()=>({top:100}),scrollTo(value){this.scrollTop=value.top;},querySelectorAll(selector){
  const attribute=selector==='[data-director-edit-result]'?'data-director-edit-result':'data-director-message-id';return renderedNodes(view.currentTree(),node=>!!node.props[attribute]).map(node=>({
   dataset:{directorEditResult:node.props['data-director-edit-result'],directorMessageId:node.props['data-director-message-id']},getBoundingClientRect:()=>({top:400-pane.scrollTop}),focus(){focused.push(node.props[attribute]);}}));
 }};
 historyPane(view.section()).props.ref.current=pane;
 await clickRendered(renderedButton(view.section(),'Apply proposed edit'));
 await view.until(()=>!!messageNode(view.section(),'reveal-applied')&&hydration.length===1);
 assert.equal(focused.includes('reveal-applied'),false,'the acknowledgement arrives before the parent can mount the current applied summary');
 assert.equal(renderedNodes(view.section(),node=>node.props['aria-label']==='Latest applied sequence edit').length,0);
 projectFields.editor=hydration[0].editor;
 await view.until(()=>focused.includes('reveal-applied'));
 const sent=view.state.requests.find(row=>row.method==='POST').body;
 assert.deepEqual(sent.command,{kind:'apply-edit-sequence-review',reviewMessageId:review.messageId,sourceSha256:hash});
 const summary=renderedNodes(view.section(),node=>node.props['aria-label']==='Latest applied sequence edit')[0];assert.match(flat(summary),/Edit applied.*Rename Original cut to Reviewed cut/);
 assert.equal(renderedButton(summary,'Undo this edit').props.disabled,false,'the same exact saved-entry Undo binding remains intact');
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));await view.until(()=>view.state.requests.filter(row=>row.method==='GET'&&row.path.endsWith('/director')).length>=2);
 assert.equal(focused.filter(id=>id==='reveal-applied').length,1);assert.equal(view.state.requests.filter(row=>row.method==='POST').length,1);
});

test('the kept Edit conversation restores its visible result or History reading across collapse and resize without refocusing or resubmitting',async context=>{
 const hash='a'.repeat(64),sequence={version:1,id:'scroll-sequence',name:'Saved cut',fps:24,width:1920,height:1080,sources:[],tracks:[],instances:[]};
 const editor={version:1,revision:55,cursor:'entry55',history:[{id:'entry55',parentId:null,label:'Saved',createdAt:ZERO,sequence}],redoIds:[],versions:[],exports:[],requests:[]};
 const review={version:1,projectId:'project-one',expected:hash,revision:55,entryId:'entry55',sequence,sequenceSha256:hash,context:null,exportCount:0,currentExport:null,releaseApproval:'not-recorded'};
 const chatProps={editingSequence:true,conversationVisible:false},focused=[],observers=[];
 const original=globalThis.ResizeObserver;
 globalThis.ResizeObserver=class{constructor(callback){this.callback=callback;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}};
 context.after(()=>{if(original===undefined)delete globalThis.ResizeObserver;else globalThis.ResizeObserver=original;});
 // Warm the shared cache through the existing visible Operations surface. The
 // kept Edit stays hidden until its real scroll-pane double is attached.
 const view=await mounted(context,{two:true,projectFields:{editor},chatProps,makeSnapshot:projectId=>{const current=snapshot(projectId);return {...current,question:null,messages:[...current.messages,
  turn('kept-request','Show me the current cut.',{role:'user',ts:'2026-10-14T10:01:00Z'}),turn('kept-result','The exact current cut.',{ts:'2026-10-14T10:02:00Z',conversation:{kind:'reply',source:'system',currentEditReview:review}})]};}});
 view.state.two=false;view.draw();await view.runtime.flushEffects();view.draw();
 assert.ok(view.streams.every(stream=>stream.closed),'hiding the last visible reader stops observation while Edit retains its cache');
 assert.equal([...view.timers.values()].filter(timer=>timer.ms===5_000).length,0);
 const recorded=renderedNodes(view.section(),node=>node.type==='details'&&flat(node).startsWith('History and full records'))[0];
 assert.equal(messageNode(recorded,'kept-result'),undefined,'the chronological fixture must expose the exact current answer in front, not archive it as an older assistant');
 let reflow=0,readingHistory=false;
 const pane={scrollTop:0,scrollHeight:1200,clientWidth:320,clientHeight:220,getBoundingClientRect:()=>({top:100,bottom:320}),scrollTo(value){this.scrollTop=value.top;},querySelectorAll(selector){
  const result=selector==='[data-director-edit-result]';return (result?['kept-result']:readingHistory?['old-project-one','kept-request']:['kept-request']).map(id=>({dataset:result?{directorEditResult:id}:{directorMessageId:id},
   getBoundingClientRect:()=>{const top=100+(result?360:id==='old-project-one'?100:250)+reflow-pane.scrollTop;return {top,bottom:top+(result?180:45)};},focus(){focused.push(id);}}));
 }};
 historyPane(view.section()).props.ref.current=pane;
 const textarea=()=>renderedNodes(view.section(),node=>node.type==='textarea')[0];
 textarea().props.onChange({target:{value:'An unsent artist direction.'}});
 chatProps.conversationVisible=true;view.draw();await view.runtime.flushEffects();
 assert.equal(pane.scrollTop,352,'first opening reveals the exact saved current result above the composer, without a fresh command');
 assert.deepEqual(focused,[],'initial read alignment is not keyboard focus');
 chatProps.conversationVisible=false;view.draw();await view.runtime.flushEffects();
 pane.scrollTop=0;historyPane(view.section()).props.onScroll({currentTarget:pane});
 chatProps.conversationVisible=true;view.draw();await view.runtime.flushEffects();
 assert.equal(pane.scrollTop,352,'hidden zero-scroll events cannot replace the last visible position');
 readingHistory=true;pane.scrollTop=80;historyPane(view.section()).props.onScroll({currentTarget:pane});
 reflow=40;pane.clientWidth=400;pane.clientHeight=260;
 observers.at(-1).callback();
 assert.equal(pane.scrollTop,120,'resize preserves the artist\'s earlier reading anchor, rather than jumping back to the current result');
 await clickRendered(renderedButton(view.section(),'Refresh conversation'));
 await view.until(()=>view.state.requests.filter(row=>row.method==='GET'&&row.path.endsWith('/director')).length>=2);
 assert.equal(pane.scrollTop,120,'an ordinary refresh cannot consume a new initial alignment or drag the artist out of History');
 assert.equal(textarea().props.value,'An unsent artist direction.');assert.deepEqual(focused,[]);
 assert.equal(view.state.requests.filter(row=>row.method==='POST').length,0);
});
