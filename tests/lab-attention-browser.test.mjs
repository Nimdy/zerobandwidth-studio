import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");

test("attention selection and actual form constructors compile for the browser without server authority", async t => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const scratch=await fs.mkdtemp(path.join(os.tmpdir(),"attention-browser-"));t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
  const root=process.cwd(),loader=path.join(scratch,"typescript.cjs"),entry=path.join(scratch,"entry.js");
  await fs.writeFile(loader,`const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  await fs.writeFile(entry,`export {parseAttentionSpans,parseAttentionRows} from ${JSON.stringify(path.join(root,"lib/lab/prism-attention-selection.ts"))};
  export {LabVideoTab} from ${JSON.stringify(path.join(root,"components/rnd/lab/video-tab.tsx"))};
  export {LabLaddersTab} from ${JSON.stringify(path.join(root,"components/rnd/lab/ladders-tab.tsx"))};`);
  async function compile(mutant=false){const compiler=webpack({mode:"development",context:root,target:"web",devtool:false,entry,
    output:{path:scratch,filename:"browser.cjs",library:{type:"commonjs2"}},resolve:{extensions:[".ts",".tsx",".mjs",".js",".json"],alias:{"@":root}},module:{rules:[{test:/\.tsx?$/,use:loader}]},
    plugins:mutant?[new webpack.NormalModuleReplacementPlugin(/^@\/lib\/lab\/prism-attention-selection$/,r=>{r.request="@/lib/comfy/template-parity";})]:[]});
    try{return await new Promise((resolve,reject)=>compiler.run((e,s)=>e?reject(e):resolve(s)));}finally{await new Promise(r=>compiler.close(r));}}
  const stats=await compile();assert.equal(stats.hasErrors(),false,stats.toString({all:false,errors:true}));
  const context={module:{exports:{}},process:{env:{}}};vm.runInNewContext(await fs.readFile(path.join(scratch,"browser.cjs"),"utf8"),context);
  assert.equal(context.module.exports.parseAttentionSpans('probe','[{"text":"probe","startUtf16":0,"endUtf16":5}]')[0].text,'probe');
  assert.equal(JSON.stringify(context.module.exports.parseAttentionRows('[0,7]')),'[0,7]');
  const modules=stats.toJson({all:false,modules:true}).modules.map(x=>x.name).join("\n");assert.doesNotMatch(modules,/prism-attention-authority|template-parity|node:crypto/);
  const mutation=await compile(true);assert.equal(mutation.hasErrors(),true);assert.match(mutation.toString({all:false,errors:true}),/node:crypto/);
});
