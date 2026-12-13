/* The character library editor: inline rename, a staged photo drop and the asset column. Until 2026-12-06 this file
 * was tests/character-measurement-ui.test.mjs; its "Measure from photo" tests went with InsightFace (§8dz). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const anatomy = "A filament body, ring-glyph core and ribbon tail. The artist's exact words.";

async function editor(context, description = "", config = {}, patchResponse) {
  const requests = [];
  const character = { id: "library-character", name: "Measured subject", description, config, views: {}, looks: [], createdAt: "2026-09-07T00:00:00.000Z", updatedAt: "2026-09-07T00:00:00.000Z" };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, options });
    assert.equal(url, `/api/characters/${character.id}`);
    assert.equal(options.method, "PATCH", "the character editor only PATCHes the character");
    return patchResponse?.(options) ?? Response.json({ character: { ...character, ...JSON.parse(options.body) } });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/character-library", "@/components/cast/reference-pack"] });
  const { CharacterLibrary } = await runtime.load("@/components/character-library");
  const render = () => runtime.render(CharacterLibrary, { initial: [character] });
  await clickRendered(renderedButton(render(), "✏️ Edit"));
  return { render, requests };
}

test("inline rename keeps a rejected draft visible for retry and a later metadata save preserves the accepted name", async context => {
  let reject = true;
  const { render, requests } = await editor(context, anatomy, {}, options => reject
    ? Response.json({ error: "This character is in active work." }, { status: 409 })
    : undefined);
  await clickRendered(renderedButton(render(), "Cancel"));
  await clickRendered(renderedButton(render(), "Measured subject ✎"));
  let input = renderedNodes(render(), node => node.type === "input" && node.props.maxLength === 80)[0];
  input.props.onChange({ target: { value: "  New artist name  " } });
  input = renderedNodes(render(), node => node.type === "input" && node.props.maxLength === 80)[0];
  await input.props.onBlur();
  let tree = render();
  assert.match(renderedText(tree), /This character is in active work/);
  input = renderedNodes(tree, node => node.type === "input" && node.props.maxLength === 80)[0];
  assert.ok(input, "failure keeps the editable name visible");
  assert.equal(input.props.value, "  New artist name  ", "failure keeps exact typed draft");
  assert.equal(input.props.disabled, false, "failure permits retry");
  assert.match(renderedText(tree), /Measured subject/, "saved rail identity remains unchanged on rejection");
  reject = false;
  await input.props.onBlur();
  tree = render();
  assert.doesNotMatch(renderedText(tree), /This character is in active work/);
  assert.ok(renderedButton(tree, "New artist name ✎"));
  assert.deepEqual(JSON.parse(requests[1].options.body), { name: "New artist name" });
  await clickRendered(renderedButton(tree, "✏️ Edit"));
  await clickRendered(renderedButton(render(), "Save"));
  assert.equal(JSON.parse(requests[2].options.body).name, "New artist name", "the editor must not restore a pre-rename name");
  assert.equal(JSON.parse(requests[2].options.body).description, anatomy);
});

test("Enter and blur on one pending rename send one request and preserve the pending input", async context => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const { render, requests } = await editor(context, anatomy, {}, async () => {
    await held;
    return Response.json({ error: "Retry later." }, { status: 409 });
  });
  await clickRendered(renderedButton(render(), "Cancel"));
  await clickRendered(renderedButton(render(), "Measured subject ✎"));
  let input = renderedNodes(render(), node => node.type === "input" && node.props.maxLength === 80)[0];
  input.props.onChange({ target: { value: "Pending name" } });
  input = renderedNodes(render(), node => node.type === "input" && node.props.maxLength === 80)[0];
  input.props.onKeyDown({ key: "Enter" });
  const blur = input.props.onBlur();
  assert.equal(requests.length, 1, "Enter-triggered rerender/blur cannot dispatch a second rename");
  const pendingInput = renderedNodes(render(), node => node.type === "input" && node.props.maxLength === 80)[0];
  assert.equal(pendingInput.props.value, "Pending name");
  assert.equal(pendingInput.props.disabled, true);
  release(); await blur;
  for (let n = 0; n < 8; n++) await new Promise(resolve => setImmediate(resolve));
  assert.match(renderedText(render()), /Retry later/);
});

test("dropping a supported character reference stages its preview without creating or uploading a character", async context => {
  const requests=[];context.mock.method(globalThis,"fetch",(...args)=>{requests.push(args);throw new Error("staging an upload is local")});
  const runtime=await componentRuntime({clientModules:["@/components/character-library"]});
  const {CharacterLibrary}=await runtime.load("@/components/character-library");
  const render=()=>runtime.render(CharacterLibrary,{initial:[]});
  render(); // An empty library opens the creation form directly.
  const zone=()=>renderedNodes(render(),node=>typeof node.props.onDrop==="function")[0];
  let prevented=0;zone().props.onDragOver({preventDefault(){prevented++;}});
  const file=new File(["fixture"],"reference.png",{type:"image/png"});
  zone().props.onDrop({preventDefault(){prevented++;},dataTransfer:{files:[file]}});
  assert.equal(prevented,2);assert.equal(requests.length,0);
  const image=renderedNodes(render(),node=>node.type==="img"&&String(node.props.src).startsWith("blob:"))[0];
  assert.ok(image,"the dropped source has a staged image preview");
  zone().props.onDrop({preventDefault(){},dataTransfer:{files:[]}});
  assert.equal(renderedNodes(render(),node=>node.type==="img"&&String(node.props.src).startsWith("blob:"))[0].props.src,image.props.src);
  URL.revokeObjectURL(image.props.src);
});

test("the actor's assets are a narrow column beside the identity and reference pack, not half the panel", async context => {
  /* Half and half left the Actor assets column mostly empty beside a squeezed reference pack (2026-09-26 audit, canvas-desk). */
  const { render } = await editor(context);
  const tree = render();
  const assets = renderedNodes(tree, node => node.type === "section" && renderedNodes(node, child => typeof child.type === "string" && /^h[1-6]$/.test(child.type) && renderedText(child).trim() === "Actor assets").length === 1)[0];
  assert.ok(assets, "the Actor assets column renders");
  const grid = renderedNodes(tree, node => [node.props.children].flat(Infinity).includes(assets))[0];
  assert.match(grid.props.className, /xl:grid-cols-\[minmax\(0,1fr\)_minmax\(0,24rem\)\]/);
  assert.doesNotMatch(grid.props.className, /xl:grid-cols-2\b/);
});
