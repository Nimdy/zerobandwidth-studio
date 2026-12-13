import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFilmLookV1, chooseFilmLook, chosenFilmPitch } from '../lib/projects/planning/film-look-types.ts';
import { parseFilmDesignStyleV1, parseFilmStyleProposal, parseFilmPresenceV1, parseFilmPresenceProposal, filmPresenceFindings,
  parseFilmPlaceV1, parseFilmPlaceProposal, parseFilmPropsProposal } from '../lib/projects/planning/film-design.ts';
import { productionCastFindings, lookCastFindings, parseLookV1 } from '../lib/projects/planning/look-types.ts';
import { planningSha } from '../lib/projects/planning/staleness.ts';
import { filmDesignMessages } from '../lib/projects/planning/prompts/film-design.ts';
import { filmLookFixture, filmStyleFixture, filmPresenceFixture, filmPlaceFixture, filmLibraryFixture } from './film-design-fixture.mjs';
import { lookAnswer } from './director-planner-stub.mjs';
function chosen() { const parsed = chooseFilmLook(filmLookFixture(), 'B'); assert.equal(parsed.ok, true, parsed.error); return chosenFilmPitch(parsed.value); }

test('Film choices preserve explicit A/B/C authority and scene references without requiring a song-shaped look', () => {
  const original = filmLookFixture(), before = JSON.stringify(original), parsed = parseFilmLookV1(original);
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(chosenFilmPitch(parsed.value), null);
  assert.equal(chosen().letter, 'B');
  assert.equal(JSON.stringify(original), before, 'choice does not mutate the proposal');
  assert.equal(chooseFilmLook(original, 'D').ok, false);
  for (const change of [
    (row) => row.pitches.pop(),
    (row) => row.pitches[0].story[0].placeIds.push('foreign'),
    (row) => { row.pitches[0].keyFrames[0].sceneId = 'foreign'; },
    (row) => { row.pitches[0].paletteArc = []; },
    (row) => { delete row.pitches[0]; },
  ]) { const bad = filmLookFixture(); change(bad); assert.equal(parseFilmLookV1(bad).ok, false); }
});

test('Film style composes the accepted finish and refuses song pacing, palette drift and a foreign host engine', () => {
  const pitch = chosen(), original = filmStyleFixture();
  original.formatTags = 'photographic film still'; original.paletteGroups[0].finishSentence = 'invented surface';
  const got = parseFilmStyleProposal(original, pitch, ['quick']);
  assert.equal(got.ok, true, got.error);
  assert.equal(got.value.formatTags, pitch.medium.phrase);
  assert.match(got.value.paletteGroups[0].finishSentence, /photographic film still/);
  assert.doesNotMatch(got.value.paletteGroups[0].finishSentence, /invented/);
  assert.equal(got.value.pieceRules.source.maxPeoplePerShot, 'brain');
  assert.equal(Object.hasOwn(got.value, 'pacing'), false);
  assert.equal(parseFilmDesignStyleV1({ ...original, pacing: {} }).ok, false);
  assert.equal(parseFilmDesignStyleV1({ ...original, lightArc: {} }).ok, false);
  assert.equal(parseFilmStyleProposal(original, pitch, ['flux2-klein-base']).ok, false);
  const drift = filmStyleFixture(); drift.paletteGroups[0].names = ['red'];
  assert.equal(parseFilmStyleProposal(drift, pitch, ['quick']).ok, false);
});

/* Four Seasons take 2, 2026-11-19: the look "Seasonal Passage" came back as a non-person presence of that name. */
test('Film presence refuses a non-person presence named after the chosen look', () => {
  const pitch = { ...chosen(), title: 'Seasonal Passage' }, library = filmLibraryFixture();
  const candidate = { ...filmPresenceFixture(), nonPerson: [{ name: 'seasonal passage', renderedAs: 'four distinct photographic sequences', phrases: ['The road holds the year.'] }] };
  const found = filmPresenceFindings(candidate, pitch, library).findings.filter((row) => row.path === 'nonPerson[0].name');
  assert.equal(found.length, 1); assert.equal(found[0].severity, 'block'); assert.match(found[0].message, /name of the chosen look/);
  const named = { ...candidate, nonPerson: [{ ...candidate.nonPerson[0], name: 'The Old Dog' }] };
  assert.equal(filmPresenceFindings(named, pitch, library).findings.filter((row) => row.path === 'nonPerson[0].name').length, 0, 'a presence the story names is not refused');
});

/* Four Seasons takes 5 and 6, 2026-11-20/21: both cast passes listed the film's own places, by their exact names, as non-person presences. */
test("Film presence refuses a non-person presence that is one of the film's own places", () => {
  const base = chosen(), library = filmLibraryFixture();
  const pitch = { ...base, places: [...base.places, { name: 'Stone Farmhouse', oneLine: 'A stone farmhouse.', kind: 'built', timeOfDay: 'morning', paletteGroup: 'warm' }] };
  const entry = (name) => ({ name, renderedAs: 'weathered stone blocks', phrases: ['It stands.'] });
  const candidate = { ...filmPresenceFixture(), nonPerson: [entry('Stone Farmhouse'), entry('the  hall'), entry('The Old Dog')] };
  const found = filmPresenceFindings(candidate, pitch, library).findings.filter((row) => /^nonPerson\[\d\]\.name$/.test(row.path));
  assert.deepEqual(found.map((row) => [row.path, row.code, row.severity]), [['nonPerson[0].name', 'CAST', 'block'], ['nonPerson[1].name', 'CAST', 'block']]);
  assert.match(found[0].message, /^"Stone Farmhouse" is one of this film's places, not something in it/);
});

test('Film presence retains reference authority and does not turn a source cue or an unmet need into a cast', () => {
  const pitch = chosen(), library = filmLibraryFixture(), candidate = filmPresenceFixture();
  candidate.people[0].form = 'a woman'; candidate.people[0].pronoun = 'she';
  const got = filmPresenceFindings(candidate, pitch, library);
  assert.equal(got.value.people[0].form, 'a man'); assert.equal(got.value.people[0].pronoun, 'he');
  assert.ok(got.findings.some((row) => row.code === 'FORM'));
  const needed = { ...pitch, cast: [{ needs: 'a drawn watcher', why: 'the chosen art' }] };
  assert.ok(filmPresenceFindings(candidate, needed, library).findings.some((row) => row.code === 'CAST' && row.severity === 'block'));
  assert.equal(parseFilmPresenceV1({ ...candidate, people: [{ ...candidate.people[0], sections: [0] }] }).ok, false);
  const clothed = { ...candidate, people: [{ ...candidate.people[0], wardrobe: { origin: 'artist', text: { upper: 'He wears a coat.', full: '', hand: '', back: '' } } }] };
  assert.equal(parseFilmPresenceProposal(clothed).ok, false, 'the planner cannot grant itself artist wardrobe authority');
  assert.equal(parseFilmPresenceV1(clothed).ok, true, 'artist wardrobe remains a valid explicit edit');
  const mismatch = productionCastFindings({ ...pitch, medium: { family: 'drawn', phrase: 'ink drawing' } }, library);
  assert.ok(mismatch.findings.some((row) => row.severity === 'block'));
});

test('Film place and prop references cannot escape the chosen scenes or accepted design inputs', () => {
  const pitch = chosen(), style = parseFilmStyleProposal(filmStyleFixture(), pitch, ['quick']).value;
  const place = parseFilmPlaceProposal(filmPlaceFixture(), pitch, 'hall', style);
  assert.equal(place.ok, true, place.error); assert.equal(Object.hasOwn(place.value, 'allowedSections'), false);
  assert.equal(parseFilmPlaceV1({ ...filmPlaceFixture(), allowedSections: [] }).ok, false);
  assert.equal(parseFilmPlaceProposal({ ...filmPlaceFixture(), allowedSceneIds: ['foreign'] }, pitch, 'hall', style).ok, false);
  assert.equal(parseFilmPlaceProposal({ ...filmPlaceFixture(), furniture: ['table'] }, pitch, 'hall', style).ok, false, 'the shared verbatim furniture rule remains active');
  assert.equal(parseFilmPropsProposal({ props: [] }, [place.value]).ok, true, 'no hidden motif quota');
  const prop = { id: 'key', phrase: 'a steel key', sizeAnchor: '', allowedPlaceIds: ['foreign'], maxShare: 0.2, kind: 'object', nearHead: 'never' };
  assert.equal(parseFilmPropsProposal({ props: [prop] }, [place.value]).ok, false);
  const sparse = filmPlaceFixture(); sparse.furniture = new Array(1);
  assert.equal(parseFilmPlaceV1(sparse).ok, false);
});

/* Four Seasons take 5, 2026-11-20: the accepted pitch's one scene listed two of its eight places, and the other six could
   never be designed. A one-scene story holds every place it names; with several scenes, a place no scene sets is refused. */
test('a one-scene story holds every place its pitch names; with several scenes a place no scene sets is still refused', () => {
  const base = chosen(), style = parseFilmStyleProposal(filmStyleFixture(), base, ['quick']).value;
  const pitch = structuredClone(base);
  pitch.places = [...pitch.places, { ...pitch.places[0], id: 'yard', name: 'Yard' }];
  const yard = { ...filmPlaceFixture(), id: 'yard', name: 'Yard' };
  const one = parseFilmPlaceProposal(yard, pitch, 'yard', style);
  assert.equal(one.ok, true, one.error);
  assert.deepEqual(one.value.allowedSceneIds, ['scene-one']);
  const two = structuredClone(pitch);
  two.story = [...two.story, { sceneId: 'scene-two', intention: 'He leaves.', placeIds: ['hall'] }];
  assert.equal(parseFilmPlaceProposal(yard, two, 'yard', style).ok, false, 'several scenes: the place must be set in one');
});

test('the extracted cast owner preserves the old music look schema and unrelated accepted fields', () => {
  const parsed = parseLookV1(lookAnswer()); assert.equal(parsed.ok, true, parsed.error);
  const old = parsed.value, library = { characters: [], pieceOnly: false };
  const got = lookCastFindings(old, library);
  assert.deepEqual(got.look, old);
  assert.ok(got.findings.some((finding) => finding.path.startsWith('pitches[0].cast')));
  assert.equal(parseLookV1(got.look).ok, true);
  assert.deepEqual(got.look.pitches.map((pitch) => pitch.paletteArc), old.pitches.map((pitch) => pitch.paletteArc));
});

test('Film design prompts carry exact accepted data without truncating raw notes or adopting outputs', () => {
  const pitch = chosen(), raw = ' x\r\n'.repeat(4000);
  const material = { pitch, notes: { sourceMarker: raw }, designInputs: { marker: 'recorded input' } };
  for (const task of ['style', 'presence', 'place', 'props']) {
    const prompt = filmDesignMessages(task, material, null)[1].content;
    const line = prompt.split('\n').find((line) => line.startsWith('RECORDED_FILM_NOTES_JSON: '));
    assert.equal(JSON.parse(line.slice('RECORDED_FILM_NOTES_JSON: '.length)).sourceMarker, raw);
    const accepted = prompt.split('\n').find((line) => line.startsWith('ACCEPTED_FILM_PITCH_JSON: '));
    assert.deepEqual(JSON.parse(accepted.slice('ACCEPTED_FILM_PITCH_JSON: '.length)), pitch);
  }
});

test('Film place prompts supply the actual paragraph bound on the first attempt and retakes', () => {
  const material = { pitch: chosen(), notes: {}, designInputs: {} };
  for (const retake of [null, ['Correct a missing furniture anchor.']]) {
    const prompt = filmDesignMessages('place', material, retake)[1].content;
    const line = prompt.split('\n').find(row => row.startsWith('PLACE_PARAGRAPH_MAX_CHARS: '));
    assert.ok(line, 'the initial request must disclose the parser limit before the Planner answers');
    const limit = Number(line.slice('PLACE_PARAGRAPH_MAX_CHARS: '.length));
    assert.equal(limit, 900, 'the shipped parser has a 900-character limit');
    const fits = filmPlaceFixture(); fits.paragraph = fits.paragraph.padEnd(limit, 'x');
    assert.equal(parseFilmPlaceV1(fits).ok, true, 'the prompt bound is accepted by the real place reader');
    assert.equal(parseFilmPlaceV1({ ...fits, paragraph: fits.paragraph + 'x' }).ok, false, 'one character beyond the prompt bound is rejected');
    const flagsLine = prompt.split('\n').find(row => row.startsWith('PLACE_SURFACE_FLAGS_JSON: '));
    assert.ok(flagsLine, 'the initial request must distinguish surface condition flags from material names');
    const flags = JSON.parse(flagsLine.slice('PLACE_SURFACE_FLAGS_JSON: '.length));
    assert.deepEqual(flags, ['dry', 'wet', 'water']);
    for (const flag of flags) assert.equal(parseFilmPlaceV1({ ...fits, surfaces: [flag] }).ok, true);
    assert.equal(parseFilmPlaceV1({ ...fits, surfaces: flags }).ok, true);
    for (const surfaces of [[], [...flags, flags[0]], ['steel']]) assert.equal(parseFilmPlaceV1({ ...fits, surfaces }).ok, false,
      'the prompt vocabulary and 1–3 bounds match the real reader without adding a default');
  }
});

test('shared cast extraction preserves historical music content hashes and guard decisions', () => {
  // Measured from unchanged HEAD 0d713717 lookCastFindings through the pure loader.
  // These are artifact values and guard decisions; no error prose is pinned.
  const cases = [
  {
    "library": {
      "characters": [],
      "pieceOnly": false
    },
    "lookContentSha": "ea3a6532a6a3f044b4b5fee57ee607b74e7ee113ed5459bc33e748bded1c107b",
    "findingDecisions": [
      {
        "code": "CAST",
        "severity": "block",
        "path": "pitches[0].cast[0].characterId",
        "match": "human-id"
      },
      {
        "code": "CAST",
        "severity": "block",
        "path": "pitches[2].cast[0].characterId",
        "match": "wisp-id"
      }
    ]
  },
  {
    "library": {
      "characters": [],
      "pieceOnly": true
    },
    "lookContentSha": "ea3a6532a6a3f044b4b5fee57ee607b74e7ee113ed5459bc33e748bded1c107b",
    "findingDecisions": [
      {
        "code": "CAST",
        "severity": "block",
        "path": "pitches[0].cast[0].characterId",
        "match": "human-id"
      },
      {
        "code": "CAST",
        "severity": "block",
        "path": "pitches[2].cast[0].characterId",
        "match": "wisp-id"
      }
    ]
  },
  {
    "library": {
      "characters": [
        {
          "id": "human-id",
          "name": "Human",
          "castForm": {
            "embodiment": "human",
            "form": "a recorded man",
            "pronoun": "he"
          }
        },
        {
          "id": "wisp-id",
          "name": "Wisp",
          "castForm": {
            "embodiment": "light-being",
            "form": "a glow",
            "pronoun": "it"
          }
        }
      ],
      "pieceOnly": false
    },
    "lookContentSha": "17f4dabcd840e4554d2985b4e708b5121c9b740c412830af62bb9e6efa3d6035",
    "findingDecisions": []
  },
  {
    "library": {
      "characters": [
        {
          "id": "human-id",
          "name": "Human",
          "castForm": {
            "embodiment": "drawn",
            "form": "a drawing",
            "pronoun": "she"
          }
        }
      ],
      "pieceOnly": false
    },
    "lookContentSha": "18cbbde8f64e483ca16bf95cbc4b9071efbbebee318bfc1296cd98e66020dfaa",
    "findingDecisions": [
      {
        "code": "CAST",
        "severity": "block",
        "path": "pitches[0].cast[0]",
        "match": "Human"
      },
      {
        "code": "CAST",
        "severity": "block",
        "path": "pitches[2].cast[0].characterId",
        "match": "wisp-id"
      }
    ]
  }
];
  const input = parseLookV1(lookAnswer()).value;
  for (const row of cases) {
    const got = lookCastFindings(input, row.library);
    assert.equal(planningSha(got.look), row.lookContentSha);
    assert.deepEqual(got.findings.map(({ code, severity, path, match }) => ({ code, severity, path, ...(match ? { match } : {}) })), row.findingDecisions);
  }
});

import { PLANNING_HEAD_TURNS } from '../lib/projects/planning/director-types.ts';

test('Film style generation compiles owned format finish and source before canonical validation', () => {
  const pitch=chosen(), candidate=filmStyleFixture();delete candidate.pieceRules.source;
  const original=structuredClone(candidate),result=parseFilmStyleProposal(candidate,pitch,['quick']);assert.equal(result.ok,true,result.error);
  assert.deepEqual(candidate,original,'generation does not rewrite input or accepted artifacts');
  assert.equal(planningSha(result.value),'837918b8c93102e54367e231540132cdfd0f2e59901e34cb2ee3a7fb05a843b0','previous valid proposal has the exact same canonical bytes');
  assert.equal(result.value.styleName,'Quiet hall','the optional proposed name keeps its established authority');
  assert.equal(parseFilmDesignStyleV1(candidate).ok,false,'historical declaration reader still requires a real source map');
  for(const source of ['brief',{id:'invented-source'},['artist'],null]){
    const raw=filmStyleFixture();raw.paletteGroups[0].finishSentence={invented:'surface'};raw.pieceRules.source=source;
    const got=parseFilmStyleProposal(raw,pitch,['quick']);assert.equal(got.ok,true,got.error);assert.deepEqual(got.value,result.value);
    assert.equal(parseFilmDesignStyleV1(raw).ok,false,'generation compilation does not weaken historical readers');
  }
  const exactPitch={...pitch,medium:{...pitch.medium,phrase:'  photographic film still with fine grain  '},capture:'  exact capture  '};
  const exact=parseFilmStyleProposal(candidate,exactPitch,['quick']);assert.equal(exact.ok,true,exact.error);
  assert.equal(exact.value.formatTags,exactPitch.medium.phrase,'accepted medium bytes are restored after shared canonical validation');
  assert.match(exact.value.paletteGroups[0].finishSentence,/fine grain/,'the compiler does not remove an accepted style property');
});

test('Film generation rejects unknown fields and invalid creative values despite owned field compilation', () => {
  const edits=[
    row=>{row.extra='hidden instruction'},row=>{row.sketch.extra='ignored'},row=>{row.paletteGroups[0].extra='ignored'},
    row=>{row.pieceRules.extra='ignored'},row=>{row.pieceRules.placementMix.extra=1},row=>{row.pieceRules.headAngles=[{turn:'to-camera',weight:1,extra:'ignored'}]},
    row=>{row.pieceRules.headAngles=[{turn:20,weight:1}]},row=>{row.pieceRules.toCameraShare=1.01},row=>{row.pieceRules.headAngles=[{turn:'to-camera',weight:-1}]},
    row=>{row.pieceRules.maxPeoplePerShot=1.5},row=>{row.pieceRules.allowLettering='false'},row=>{row.pieceRules.actionsAllowed='a nod'},
    row=>{delete row.lightLaw},row=>{delete row.pieceRules.figurelessShare},row=>{row.styleName=[]},row=>{row.paletteGroups[0].names=['red']},
  ];
  for(const edit of edits){const candidate=filmStyleFixture();edit(candidate);assert.equal(parseFilmStyleProposal(candidate,chosen(),['quick']).ok,false);}
  const sparse=filmStyleFixture();sparse.pieceRules.headAngles=new Array(1);assert.equal(parseFilmStyleProposal(sparse,chosen(),['quick']).ok,false);
});

test('the Film style prompt exposes actual head-turn vocabulary and those values reach canonical rules', () => {
  const pitch=chosen(),prompt=filmDesignMessages('style',{pitch,notes:{},designInputs:{}},null)[1].content;
  const prefix='STYLE_HEAD_TURNS_JSON: ',line=prompt.split('\n').find(row=>row.startsWith(prefix));assert.ok(line);
  const turns=JSON.parse(line.slice(prefix.length));assert.deepEqual(turns,PLANNING_HEAD_TURNS);
  for(const turn of turns){const candidate=filmStyleFixture();delete candidate.pieceRules.source;candidate.pieceRules.headAngles=[{turn,weight:0.25}];const parsed=parseFilmStyleProposal(candidate,pitch,['quick']);assert.equal(parsed.ok,true,parsed.error);assert.deepEqual(parsed.value.pieceRules.headAngles,[{turn,weight:0.25}]);}
});
