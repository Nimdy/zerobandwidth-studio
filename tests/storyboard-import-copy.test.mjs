import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedText } from "./component-runtime.mjs";

test("text import help says it creates Panels and names approval and Build before Shots", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard-import"] });
  const { StoryboardImport } = await runtime.load("@/components/storyboard-import");
  const project = { id: "supplied-story", shots: [], fps: 24, castPolicy: "none" };
  const render = () => runtime.render(StoryboardImport, { project, onUpdated() {} });
  await clickRendered(renderedButton(render(), "🎬 Text Storyboard Builder · paste or draft ▼"));
  const text = renderedText(render()).replace(/\s+/g, " ");
  assert.match(text, /fills the board with one or more Panels from each block/);
  assert.match(text, /Approve the board, then Build to create Shots/);
  assert.doesNotMatch(text, /builds one or more Shots from each block/);
  assert.match(text, /Camera:.*Mood:/);
});

test("Enter in the import concept uses the same CPU draft and preview routes without importing or rendering", async context => {
  const requests=[];
  context.mock.method(globalThis,"fetch",async (url,options)=>{
    requests.push({url,options});
    if(url==="/api/projects/supplied-story/storyboard-draft")return Response.json({draft:"## 0:00-0:04 - Field\nAn empty field."});
    assert.equal(url,"/api/projects/supplied-story/storyboard");assert.equal(JSON.parse(options.body).preview,true);
    return Response.json({parsed:{shots:[],colorArc:[],motifs:[],warnings:[]}});
  });
  const {renderedNodes}=await import("./component-runtime.mjs");
  const {setImmediate:tick}=await import("node:timers/promises");
  const runtime=await componentRuntime({clientModules:["@/components/storyboard-import"]});
  const {StoryboardImport}=await runtime.load("@/components/storyboard-import");
  const render=()=>runtime.render(StoryboardImport,{project:{id:"supplied-story",shots:[],fps:24},onUpdated(){throw new Error("draft preview cannot import a board")}});
  await clickRendered(renderedButton(render(),"🎬 Text Storyboard Builder · paste or draft ▼"));
  const input=()=>renderedNodes(render(),node=>node.type==="input"&&String(node.props.placeholder).startsWith("one line"))[0];
  input().props.onChange({target:{value:"An empty field"}});
  input().props.onKeyDown({key:"Escape",preventDefault(){throw new Error("only Enter consumes the key")}});assert.equal(requests.length,0);
  let prevented=0;input().props.onKeyDown({key:"Enter",preventDefault(){prevented++;}});await tick();await tick();
  assert.equal(prevented,1);assert.equal(requests.length,2);assert.deepEqual(JSON.parse(requests[0].options.body),{concept:"An empty field"});
});
