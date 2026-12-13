import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
const { projectTrainingReport } = await import("@/lib/training/training-report");
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
function report(id, name) {
 return projectTrainingReport({runId:id,subjectName:name,status:"succeeded",recipeId:"recipe",recipe:{steps:1000},manifest:{items:[]},record:{attempts:[],checkpoints:[]}},[]);
}
const tick = async () => { for(let i=0;i<8;i++) await new Promise(setImmediate); };
async function mounted() {
 const runtime = await componentRuntime({mountEffects:true, clientModules:["@/components/rnd/lab/train/training-report","@/components/rnd/lab/train/train-ui"]});
 const {TrainingReport}=await runtime.load("@/components/rnd/lab/train/training-report");
 return {runtime,draw:(id)=>runtime.render(TrainingReport,{runId:id})};
}
test("report renders actual returned facts, downloads exact Run and keeps missing metrics unknown", async () => {
 const calls=[];globalThis.fetch=async(url,options)=>{calls.push([url,options]);return Response.json(report("A","Recorded Person"))};
 const h=await mounted();h.draw("A");await h.runtime.flushEffects();await tick();const tree=h.draw("A");
 assert.match(renderedText(tree),/Recorded Person/);assert.match(renderedText(tree),/No checkpoint recorded/);assert.match(renderedText(tree),/not-recorded-at-start/);
 assert.equal(renderedNodes(tree,n=>n.type==="a"&&n.props.download!==undefined)[0].props.href,"/api/training/runs/A/report?download=1");
 assert.equal(calls.length,1);assert.equal(calls[0][1].method,undefined);h.runtime.dispose();
});
test("navigation aborts old read and ignores its late response, including while new read fails", async () => {
 let release;const seen=[];
 globalThis.fetch=(url,options)=>{seen.push({url,signal:options.signal});if(url.includes("/A/")) return new Promise(r=>{release=r});return Promise.resolve(Response.json({error:"missing"},{status:404}));};
 const h=await mounted();h.draw("A");await h.runtime.flushEffects();h.draw("B");await h.runtime.flushEffects();
 assert.equal(seen[0].signal.aborted,true);release(Response.json(report("A","STALE PERSON")));await tick();
 const tree=h.draw("B");assert.doesNotMatch(renderedText(tree),/STALE PERSON/);assert.match(renderedText(tree),/missing/);h.runtime.dispose();
});
test("wrong Run response cannot appear as selected report", async () => {
 globalThis.fetch=async()=>Response.json(report("other","Wrong"));const h=await mounted();h.draw("A");await h.runtime.flushEffects();await tick();assert.match(renderedText(h.draw("A")),/different Run/);h.runtime.dispose();
});


test("child report visibly separates inherited updates from requested extra work", async () => {
 const body=report("child","Child Person");body.continuation={status:"recorded",inheritedUpdates:1000,additionalRequested:250,cumulativeTarget:1250,optimizerProvenance:"retained-parent-snapshot",parentReportUrl:"/api/training/runs/parent/report",meaning:"This child's attempts only; parent facts stay separate."};
 globalThis.fetch=async()=>Response.json(body);const h=await mounted();h.draw("child");await h.runtime.flushEffects();await tick();const tree=h.draw("child");
 assert.match(renderedText(tree).replace(/\s+/g, " "),/1,000 inherited updates \+ 250 requested → 1,250 cumulative target/);
 assert.equal(renderedNodes(tree,n=>n.type==="a"&&n.props.href==="/api/training/runs/parent/report").length,1);h.runtime.dispose();
});

/* ------------------------------------------------------------------ the workshop (2026-11-15) */
const hex = (n) => n.toString(16).padStart(64, "0");
const B = "b".repeat(64), C = "c".repeat(64);
const SCENES = [
 {index:0,label:"rain window · waist up",prompt:"bndwdth stands at a rain-streaked window, waist up.",seed:424242,purpose:"held-out",source:"typed"},
 {index:1,label:"without the word",prompt:"A woman stands in a concrete corridor.",seed:424242,purpose:"bleed",source:"typed"},
 {index:2,label:"a training caption",prompt:"bndwdth in the loft, full figure.",seed:7,purpose:"memorization",source:"typed"},
];
const STEPS = [0, 500, 1000];
function workshop({ judgments = [], drop = null, takes = [] } = {}) {
 const samples = STEPS.flatMap((step, j) => SCENES.map((c, i) => ({ step, index: c.index, sha256: hex(j * 10 + i + 1), width: 960, height: 544, bytes: 1, launchId: "L" })))
  .filter((s) => !(drop && s.step === drop.step && s.index === drop.index));
 const run = { runId: "A", subjectName: "Bandwidth", status: "succeeded", recipeId: "recipe", recipe: { steps: 1000 }, trigger: "bndwdth", setId: "set", setDigest: "d".repeat(64), recipeDigest: "e".repeat(64),
  manifest: { items: [{ position: 1, role: "train" }, { position: 2, role: "train" }, { position: 3, role: "held-out" }] },
  record: { attempts: [{ jobId: "job", launch: { launchId: "L" }, outcome: "completed", steps: 1000, memory: { minGiB: 42.5, startGiB: 110 }, timing: { loadS: 95, sPerStepMedian: 3.21 } }],
   checkpoints: [{ file: "lora_500.safetensors", step: 500, sha256: B }, { file: "lora.safetensors", step: null, sha256: C }],
   streams: { lossSeries: { launches: ["L"], points: Array.from({ length: 1000 }, (_, i) => [0, i + 1, 1 - i / 2000, 1e-4, 3]) }, samples } },
  previewPlan: { version: 1, density: "every", step0: true, width: 960, height: 544, frames: 9, steps: 20, guidance: 3, sampler: "ai-toolkit ltx2.5", cells: SCENES }, previewPlanDigest: null };
 const evaluation = { coverage: { completedTakes: 4, distinctSeeds: 1, controlledStrengthPairs: 2, judgedPairs: judgments.length }, judgments, checkpoint: { sha256: C, step: 1000, state: "candidate" }, limits: [], cells: [{ index: 0, label: "rain", takes: takes.map(([runId, strength]) => ({ runId, strength })) }] };
 return projectTrainingReport(run, [], [{ jobId: "job", startedAt: "2026-11-15T00:00:00Z", finishedAt: "2026-11-15T01:00:00Z" }], evaluation);
}
async function workshopMounted(body, props = {}) {
 globalThis.fetch = async () => Response.json(body);
 const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/train/training-report", "@/components/rnd/lab/train/train-ui", "@/components/rnd/lab/train/report-previews"] });
 const { TrainingReport } = await runtime.load("@/components/rnd/lab/train/training-report");
 const draw = () => runtime.render(TrainingReport, { runId: "A", ...props });
 draw(); await runtime.flushEffects(); await tick();
 return { runtime, draw };
}
const words = (node) => renderedText(node).replace(/\s+/g, " ");
const one = (tree, predicate, what) => { const found = renderedNodes(tree, predicate); assert.equal(found.length, 1, `expected one ${what}, saw ${found.length}`); return found[0]; };
const tile = (tree, name) => words(one(tree, (n) => n.props?.["data-report-tile"] === name, `${name} tile`));
const key = (node, k) => node.props.onKeyDown({ key: k, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: "DIV" }, preventDefault() {}, stopPropagation() {} });
const lightbox = (tree) => renderedNodes(tree, (n) => n.props?.["data-report-preview-lightbox"] !== undefined);
const modal = (tree) => one(tree, (n) => n.props?.component === "@/components/ui/overlay:Modal", "Modal");

test("tiles show the run's recorded numbers and say not recorded where the run did not record one", async () => {
 const h = await workshopMounted(workshop());
 try {
  const tree = h.draw();
  assert.match(tile(tree, "steps"), /1,000 \/ 1,000 .*1 h on the clock/);
  assert.match(tile(tree, "pace"), /3\.21 s .*median · load 2 m/);
  assert.match(tile(tree, "loss"), /→ .*means of the first and last 100 steps/);
  assert.match(tile(tree, "memory"), /42\.5 GiB of 110 GiB free at the start/);
  assert.match(tile(tree, "set"), /2 train 1 held out · trigger bndwdth/);
  assert.match(tile(tree, "saves"), /2 final file at step 1,000/);
  assert.match(tile(tree, "judged"), /0 4 takes made at step 1,000/);
  assert.equal(one(tree, (n) => n.type === "details", "Every recorded fact").props.open, undefined, "the advanced facts start closed");
 } finally { h.runtime.dispose(); }
 const bare = await workshopMounted(report("A", "Bare Person"));
 try {
  const tree = bare.draw();
  for (const name of ["steps", "pace", "loss", "memory", "judged"]) assert.match(tile(tree, name), /not recorded/, `${name} says not recorded`);
  assert.equal(renderedNodes(tree, (n) => n.type === "svg").length, 0, "no curve is drawn without recorded loss");
 } finally { bare.runtime.dispose(); }
});

test("the loss tile draws report.loss.curve as one line and hover names the nearest bucket", async () => {
 const body = workshop(), curve = body.loss.curve, h = await workshopMounted(body);
 try {
  assert.equal(curve.length, 48);
  const svg = one(h.draw(), (n) => n.type === "svg", "sparkline");
  assert.equal(svg.props.role, "img"); assert.match(svg.props["aria-label"], /Training loss from step 1 to 1000, the mean of 48 equal step ranges/);
  assert.equal(one(svg, (n) => n.type === "path", "line").props.d.match(/[ML]/g).length, 48, "one vertex per bucket");
  svg.props.onPointerMove({ clientX: 240, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 240 }) } });
  const last = curve.at(-1), loc = (n, p) => n.toLocaleString("en-US", { maximumFractionDigits: p });
  assert.match(tile(h.draw(), "loss"), new RegExp(`steps ${loc(last.fromStep, 0)}–${loc(last.toStep, 0)} · mean ${loc(last.loss, 4)}`));
  one(h.draw(), (n) => n.type === "svg", "sparkline").props.onPointerLeave();
  assert.match(tile(h.draw(), "loss"), /steps 1–1,000 · 48 means/);
 } finally { h.runtime.dispose(); }
});

test("the trainer previews are one matrix: a thumbnail per sketch in its scene's row and its save point's column, the judged column marked", async () => {
 const body = workshop(), h = await workshopMounted(body);
 try {
  const tree = h.draw(), matrix = one(tree, (n) => n.props?.["data-report-preview-matrix"] !== undefined, "matrix");
  const thumbs = renderedNodes(matrix, (n) => n.type === "button");
  assert.equal(thumbs.length, body.previews.samples.length);
  assert.deepEqual(renderedNodes(matrix, (n) => n.type === "img").map((n) => n.props.src).sort(), body.previews.samples.map((s) => s.url).sort(), "every sketch once, no other picture");
  const rows = renderedNodes(matrix, (n) => n.type === "tr" && n.props["data-scene"] !== undefined);
  assert.deepEqual(rows.map((r) => r.props["data-scene"]), [0, 1, 2]);
  rows.forEach((row, i) => {
   assert.deepEqual(renderedNodes(row, (n) => n.type === "td").map((n) => n.props["data-step"]), STEPS);
   assert.deepEqual(renderedNodes(row, (n) => n.type === "button").map((n) => n.props["data-report-preview"]), STEPS.map((s) => `${i}:${s}`));
   const sample = (step) => body.previews.samples.find((s) => s.step === step && s.cell === i).url;
   assert.deepEqual(renderedNodes(row, (n) => n.type === "img").map((n) => n.props.src), STEPS.map(sample));
  });
  assert.ok(thumbs.some((n) => n.props["aria-label"] === "Step 1000 · rain window · waist up · seed 424242"));
  const judged = renderedNodes(matrix, (n) => n.type === "th" && n.props["data-judged"] === "true");
  assert.deepEqual(judged.map((n) => n.props["data-step"]), [1000]); assert.match(words(judged[0]), /judging · final/);
  assert.match(words(renderedNodes(matrix, (n) => n.type === "th" && n.props["data-step"] === 0)[0]), /before training/);
  assert.match(words(tree), /9 sketches · 3 scenes × 3 save points/);
 } finally { h.runtime.dispose(); }
 /* Judge's open save point wins over the report's default, and a sketch the trainer never drew is not invented. */
 const other = await workshopMounted(workshop({ drop: { step: 500, index: 2 } }), { judgingSha: B });
 try {
  const matrix = one(other.draw(), (n) => n.props?.["data-report-preview-matrix"] !== undefined, "matrix");
  assert.deepEqual(renderedNodes(matrix, (n) => n.type === "th" && n.props["data-judged"] === "true").map((n) => n.props["data-step"]), [500]);
  assert.equal(renderedNodes(matrix, (n) => n.type === "button").length, 8);
  const empty = renderedNodes(matrix, (n) => n.type === "tr" && n.props["data-scene"] === 2)[0];
  assert.match(words(renderedNodes(empty, (n) => n.type === "td" && n.props["data-step"] === 500)[0]), /not drawn/);
 } finally { other.runtime.dispose(); }
});

test("a thumbnail opens the sketch large; ← → walk the save points, ↑ ↓ the scenes, beside the exact words and step 0", async () => {
 const body = workshop(), h = await workshopMounted(body);
 const url = (step, cell) => body.previews.samples.find((s) => s.step === step && s.cell === cell).url;
 const at = () => lightbox(h.draw()).map((n) => n.props["data-report-preview-lightbox"]);
 try {
  assert.equal(modal(h.draw()).props.open, false); assert.deepEqual(at(), []);
  await clickRendered(one(h.draw(), (n) => n.props?.["data-report-preview"] === "1:500", "thumbnail"));
  assert.equal(modal(h.draw()).props.open, true); assert.deepEqual(at(), ["1:500"]);
  let box = lightbox(h.draw())[0];
  assert.match(words(box), /Trainer sketch · unjudged/);
  assert.equal(words(one(box, (n) => n.props?.["data-report-preview-words"] !== undefined, "words")).trim(), SCENES[1].prompt);
  assert.match(words(box), /Seed 424242/); assert.match(words(box), /Size 960×544/);
  assert.deepEqual(renderedNodes(one(box, (n) => n.props?.["data-report-preview-before"] !== undefined, "before"), (n) => n.type === "img").map((n) => n.props.src), [url(0, 1)]);
  assert.ok(renderedNodes(box, (n) => n.type === "img" && n.props.src === url(500, 1)).length >= 2, "the large sketch and its place in the strip");
  assert.deepEqual(renderedNodes(box, (n) => n.type === "button" && n.props["aria-current"] === "true").map((n) => n.props["aria-label"]), ["Step 500 · without the word · seed 424242"]);
  key(box, "ArrowRight"); assert.deepEqual(at(), ["1:1000"]);
  key(lightbox(h.draw())[0], "ArrowRight"); assert.deepEqual(at(), ["1:1000"], "the last save point stays the last");
  assert.equal(renderedNodes(lightbox(h.draw())[0], (n) => n.props?.["aria-label"] === "Later save point").length, 0);
  key(lightbox(h.draw())[0], "ArrowDown"); assert.deepEqual(at(), ["2:1000"]);
  key(lightbox(h.draw())[0], "ArrowDown"); assert.deepEqual(at(), ["2:1000"]);
  key(lightbox(h.draw())[0], "ArrowUp"); key(lightbox(h.draw())[0], "ArrowUp"); assert.deepEqual(at(), ["0:1000"]);
  key(lightbox(h.draw())[0], "ArrowLeft"); assert.deepEqual(at(), ["0:500"]);
  await clickRendered(one(lightbox(h.draw())[0], (n) => n.props?.["aria-label"] === "Later save point", "›"));
  assert.deepEqual(at(), ["0:1000"]);
  await clickRendered(one(lightbox(h.draw())[0], (n) => n.type === "button" && n.props["aria-label"] === "Step 0 · rain window · waist up · seed 424242", "strip step 0"));
  box = lightbox(h.draw())[0]; assert.deepEqual(at(), ["0:0"]);
  assert.match(words(box), /This is it: step 0/); assert.match(words(box), /Step 0 · before training/);
  await clickRendered(one(box, (n) => n.props?.["aria-label"] === "Close the trainer sketch", "Close"));
  assert.equal(modal(h.draw()).props.open, false); assert.deepEqual(at(), []);
 } finally { h.runtime.dispose(); }
});

test("Your notes shows the artist's saved verdicts with their notes, newest first; with none it says so", async () => {
 const judgments = [
  { verdictId: "v1", runA: "11111111-0000-4000-8000-000000000000", runB: "22222222-0000-4000-8000-000000000000", verdict: "b-better", note: "Full keeps her jaw; LoRA off is a stranger.", comparison: "controlled", knob: "slot:adapterStrength", createdAt: "2026-11-15T10:00:00Z" },
  { verdictId: "v2", runA: "33333333-0000-4000-8000-000000000000", runB: "22222222-0000-4000-8000-000000000000", verdict: "same", note: "Medium and Full read the same at this size.", comparison: "controlled", knob: "slot:adapterStrength", createdAt: "2026-11-15T11:30:00Z" },
 ];
 const h = await workshopMounted(workshop({ judgments, takes: [["11111111-0000-4000-8000-000000000000", 0], ["22222222-0000-4000-8000-000000000000", 1], ["33333333-0000-4000-8000-000000000000", 0.75]] }));
 try {
  const notes = one(h.draw(), (n) => n.props?.["data-report-notes"] !== undefined, "Your notes");
  const items = renderedNodes(notes, (n) => n.props?.["data-report-verdict"] !== undefined);
  assert.deepEqual(items.map((n) => n.props["data-report-verdict"]), ["v2", "v1"]);
  assert.match(words(items[0]), /^Medium and Full about the same Medium and Full read the same at this size\. A 33333333 · B 22222222 · 2026-11-15 11:30/, "in the takes' strength names, not A and B");
  assert.match(words(items[1]), /^Full better than LoRA off Full keeps her jaw; LoRA off is a stranger\./);
  assert.equal(renderedNodes(items[1], (n) => n.props?.title === "B better (controlled on slot:adapterStrength)").length, 1, "the verdict's own label stays in the tooltip");
  assert.match(words(notes), /step 1,000/);
  assert.match(words(h.draw()), /2 artist-judged pairs/);
 } finally { h.runtime.dispose(); }
 const unknown = await workshopMounted(workshop({ judgments: judgments.slice(0, 1) }));
 try { assert.match(words(one(unknown.draw(), (n) => n.props?.["data-report-notes"] !== undefined, "Your notes")), /B better \(controlled on slot:adapterStrength\)/, "takes whose strength is not known keep the verdict's own label"); }
 finally { unknown.runtime.dispose(); }
 const none = await workshopMounted(workshop());
 try { assert.match(words(one(none.draw(), (n) => n.props?.["data-report-notes"] !== undefined, "Your notes")), /No verdicts yet/); }
 finally { none.runtime.dispose(); }
});
