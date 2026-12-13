import test from 'node:test';
import assert from 'node:assert/strict';
import { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages } from '../lib/projects/planning/film-notes.ts';
import { filmNotesMessages } from '../lib/projects/planning/prompts/film-notes.ts';
const source={version:1,treatment:'# Entry\r\nDuration: 4.02 seconds\r\nAL:  Wait. 🛰️\r\nAL:  Wait. 🛰️\r\n# Exit\r\nBEA: Here.\r\n',brief:''};
const page=filmNotesPages(source)[0],ref=(text,occurrence=0)=>({text,occurrence});
function answer(){return {version:1,pageId:page.pageId,headings:[ref('# Entry'),ref('# Exit')],dialogue:[{speaker:ref('AL:',0),spoken:ref('  Wait. 🛰️',0)},{speaker:ref('AL:',1),spoken:ref('  Wait. 🛰️',1)},{speaker:ref('BEA:'),spoken:ref(' Here.')}],durations:[{value:ref('4.02'),context:ref('Duration: 4.02 seconds')}],ambiguities:[]};}
function errorOf(value){try{parseFilmNotesPage(value,page,source);assert.fail('Invalid citation was silently repaired.');}catch(error){assert.notEqual(error.code,'ERR_ASSERTION');return error.message;}}
test('a guessed source offset is refused with the exact field, quote, match count and valid ordinal range',()=>{
 const value=answer();value.headings[1].occurrence=38;
 const message=errorOf(value);assert.match(message,/headings\[1\]\.occurrence/);assert.match(message,/# Exit/);assert.match(message,/1 literal match/);assert.match(message,/valid occurrence: 0/);
 value.headings[1].occurrence=0;value.dialogue[1].spoken.occurrence=48;
 const repeated=errorOf(value);assert.match(repeated,/dialogue\[1\]\.spoken\.occurrence/);assert.match(repeated,/2 literal matches/);assert.match(repeated,/valid occurrence: 0\.\.1/);
 assert.deepEqual(value.dialogue[1].spoken,ref('  Wait. 🛰️',48),'diagnosis must not repair source annotations');
});
test('invented whitespace and wrong duration citation shapes name the failing nested field',()=>{
 const value=answer();value.dialogue[2].speaker=ref('BEA:  ');
 const whitespace=errorOf(value);assert.match(whitespace,/dialogue\[2\]\.speaker/);assert.match(whitespace,/0 literal matches/);assert.match(whitespace,/BEA:  /);
 value.dialogue[2].speaker=ref('BEA:');value.durations[0].value='4.02';assert.match(errorOf(value),/durations\[0\]\.value.*object/);
 value.durations[0].value=ref('4.02');value.durations[0].context='Duration: 4.02 seconds';assert.match(errorOf(value),/durations\[0\]\.context.*object/);
});
test('valid ordinal citations still preserve every exact spoken whitespace and repeated source identity',()=>{
 const reading=mergeFilmNotesPages([parseFilmNotesPage(answer(),page,source)],source),lines=reading.notes.scenes.flatMap(scene=>scene.dialogue);
 assert.deepEqual(lines.map(line=>line.text),['  Wait. 🛰️','  Wait. 🛰️',' Here.']);assert.deepEqual(lines.map(line=>line.speakerText),['AL:','AL:','BEA:']);assert.notEqual(lines[0].id,lines[1].id);assert.deepEqual(reading.notes.source,source);
});
test('the prompt supplies a complete versioned answer shape with catalog references at every source-bearing position',()=>{
 const messages=filmNotesMessages(page,null),line=messages[1].content.split('\n').find(line=>line.startsWith('ANSWER_SHAPE_JSON: '));assert.ok(line);
 const shape=JSON.parse(line.slice('ANSWER_SHAPE_JSON: '.length));assert.equal(shape.pageId,page.pageId);
 assert.equal(shape.version,3);
 for(const value of [...shape.headings,...shape.narratives,...shape.dialogue.flatMap(row=>[row.speaker,row.spoken]),...shape.durations.flatMap(row=>[row.value,row.context]),...shape.ambiguities.flatMap(row=>row.spans)])assert.equal(typeof value,'string');
 // Exercise the structural example through the real parser with wholly synthetic source citations.
 const valid=answer();shape.headings=['L1','L5'];shape.narratives=[];shape.dialogue=[{speaker:'L3:prefix',spoken:'L3:after'},{speaker:'L4:prefix',spoken:'L4:after'},{speaker:'L6:prefix',spoken:'L6:after'}];shape.durations=[{value:'L2:number1',context:'L2'}];shape.ambiguities=[];
 assert.deepEqual(parseFilmNotesPage(shape,page,source),parseFilmNotesPage(valid,page,source));
});
test('diagnostics retain literal overlapping match semantics and bound only displayed quote text',()=>{
 const raw={version:1,treatment:'aaaa',brief:''},held=filmNotesPages(raw)[0],value={version:1,pageId:held.pageId,headings:[ref('aa',3)],dialogue:[],durations:[],ambiguities:[]};
 assert.throws(()=>parseFilmNotesPage(value,held,raw),/3 literal matches; valid occurrence: 0\.\.2/);
 const long='😀'.repeat(400),source={version:1,treatment:long,brief:''},page=filmNotesPages(source)[0];
 assert.throws(()=>parseFilmNotesPage({...value,pageId:page.pageId,headings:[ref(long,1)]},page,source),error=>error.message.length<500&&error.message.includes('1 literal match'));
});
