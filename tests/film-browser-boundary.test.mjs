import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{webpack}=require('next/dist/compiled/webpack/webpack');
test('the browser compiles Film board refresh without server hashing and rejects the restored Node dependency',async t=>{
 assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR&&process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
 const root=process.cwd(),scratch=await fs.mkdtemp(path.join(os.tmpdir(),'film-browser-boundary-'));t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
 const loader=path.join(scratch,'typescript.cjs'),entry=path.join(scratch,'entry.js');
 await fs.writeFile(loader,`const ts=require(${JSON.stringify(require.resolve('typescript'))});module.exports=function(source){
   if(this.getOptions().restoreServerImport&&this.resourcePath.endsWith('/lib/projects/storyboard-shot-plan.ts'))source='import "@/lib/projects/planning/staleness";\\n'+source;
   return ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;};`);
 await fs.writeFile(entry,`export {planStoryboardShots,storyboardShotRefreshPatch} from ${JSON.stringify(path.join(root,'lib/projects/storyboard-shot-plan.ts'))};\nexport {parseFilmPanelMetadata} from ${JSON.stringify(path.join(root,'lib/projects/film-board-types.ts'))};`);
 async function compile(restoreServerImport){const compiler=webpack({mode:'development',context:root,target:'web',devtool:false,entry,
  output:{path:scratch,filename:'browser.cjs',library:{type:'commonjs2'}},resolve:{extensions:['.ts','.tsx','.mjs','.js','.json'],alias:{'@':root}},
  module:{rules:[{test:/\.tsx?$/,use:{loader,options:{restoreServerImport}}}]}});
  try{return await new Promise((resolve,reject)=>compiler.run((error,stats)=>error?reject(error):resolve(stats)));}
  finally{await new Promise(resolve=>compiler.close(resolve));}}
 const good=await compile(false);assert.equal(good.hasErrors(),false,good.toString({all:false,errors:true}));
 const browser={module:{exports:{}}};vm.runInNewContext(await fs.readFile(path.join(scratch,'browser.cjs'),'utf8'),browser);
 assert.equal(typeof browser.module.exports.storyboardShotRefreshPatch,'function');assert.equal(typeof browser.module.exports.planStoryboardShots,'function');
 assert.equal(browser.module.exports.parseFilmPanelMetadata({version:1}),null,'browser only accepts structurally valid declared metadata');
 const modules=good.toJson({all:false,modules:true}).modules.map(row=>row.name).join('\n');assert.doesNotMatch(modules,/planning\/staleness|node:crypto|film-board-projection-server/);
 const mutated=await compile(true);assert.equal(mutated.hasErrors(),true,'reintroducing the former server import must fail a real web compilation');assert.match(mutated.toString({all:false,errors:true}),/node:crypto/);
});
