import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { timelineEditSample } from "@/lib/projects/timeline-edit";

const track = name => ({ ref: ref(`${name}.wav`), name, source: "upload", attachedAt: name, durationSeconds: 2 });
const edit = { version: 1, source: { ref: ref("take.mp4"), clipRunId: "run", sha256: "a".repeat(64), byteLength: 100, frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 24, outFrame: 72, holdFrames: 24, outputFps: 24 };
const take = () => ({ ...mkShot(), clip: edit.source.ref, clipRunId: "run", clipEdit: edit });
async function mixer(t, initial) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-edit-audio"] });
  t.after(() => runtime.dispose());
  const { TimelineEditAudio } = await runtime.load("@/components/timeline-edit-audio");
  let props = { project: mkProject([take()]), shot: take(), sample: timelineEditSample(edit, 0), currentTime: 0, playing: false, ...initial };
  const media = new Map();
  async function commit(next = {}) {
    props = { ...props, ...next };
    const tree = runtime.render(TimelineEditAudio, { ...props, clipSeconds: props.currentTime });
    for (const node of renderedNodes(tree, n => n.type === "audio")) {
      const key = node.props["data-timeline-audio"];
      if (!media.has(key)) media.set(key, { currentTime: 0, duration: key === "narration" ? 2 : 5, paused: true, volume: 1,
        play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } });
      node.props.ref.current = media.get(key);
      node.props.onLoadedMetadata?.({ currentTarget: node.props.ref.current });
    }
    await runtime.flushEffects();
    return tree;
  }
  return { commit, media, runtime };
}

test("edited clip audio follows retained source time, plays separately from pictures and is silent throughout a hold", async t => {
  const page = await mixer(t);
  await page.commit();
  const audio = page.media.get("clip");
  assert.ok(audio, "a separate clip audio element is mounted");
  assert.equal(audio.currentTime, 1);
  assert.equal(audio.paused, true);
  await page.commit({ playing: true, sample: timelineEditSample(edit, 24), currentTime: 1 });
  assert.equal(audio.currentTime, 2); assert.equal(audio.paused, false); assert.equal(audio.volume, 1);
  await page.commit({ sample: timelineEditSample(edit, 48), currentTime: 2 });
  assert.equal(audio.currentTime, 3); assert.equal(audio.paused, true);
  await page.commit({ sample: timelineEditSample(edit, 60), currentTime: 2.5 });
  assert.equal(audio.paused, true);
  await page.commit({ sample: timelineEditSample(edit, 12), currentTime: 0.5 });
  assert.equal(audio.currentTime, 1.5); assert.equal(audio.paused, false);
  await page.commit({ playing: false }); assert.equal(audio.paused, true);
});

test("edited audio stays continuous between picture samples and silences native-end padding before the first hold frame", async t => {
  const fractional = { ...edit, source: { ...edit.source, fpsNumerator: 24000, fpsDenominator: 1001 }, inFrame: 0, outFrame: 24, outputFps: 60 };
  const shot = { ...take(), clipEdit: fractional };
  const page = await mixer(t, { shot, playing: true });
  await page.commit({ sample: timelineEditSample(fractional, 1), currentTime: 1 / 60 });
  assert.equal(page.media.get("clip")?.currentTime, 1 / 60, "audio does not quantize to the picture's source frame zero");
  await page.commit({ sample: timelineEditSample(fractional, 61), currentTime: 61 / 60 });
  assert.equal(page.media.get("clip").currentTime, 1.001);
  assert.equal(page.media.get("clip").paused, true, "audio ends at its native trim even before rounded output padding ends");
});

test("edited song ambience uses its shared gain and opt-in while simultaneous narration follows absolute cut time", async t => {
  const project = mkProject([take()], { song: { ...track("song"), ambienceGain: 0.2 }, voiceover: track("voice") });
  const page = await mixer(t, { project, shot: { ...take(), keepAmbience: true }, playing: true, currentTime: 1.5 });
  let tree = await page.commit();
  assert.equal(page.media.get("clip")?.volume, 0.2);
  assert.equal(page.media.get("clip")?.paused, false);
  assert.equal(page.media.get("narration")?.currentTime, 1.5);
  assert.equal(page.media.get("narration")?.paused, false);
  assert.equal(renderedNodes(tree, n => n.type === "audio").length, 2);
  await page.commit({ currentTime: 3 });
  assert.equal(page.media.get("narration").paused, true, "a short narration must not restart beyond its end");
  assert.equal(page.media.get("narration").currentTime, 2);
  await page.commit({ currentTime: 0.5, shot: { ...take(), keepAmbience: false } });
  assert.equal(page.media.get("clip").paused, true, "song-only selected take suppresses clip audio");
  assert.equal(page.media.get("narration").currentTime, 0.5);
  tree = await page.commit({ project: { ...project, song: null } });
  assert.equal(renderedNodes(tree, n => n.type === "audio" && n.props["data-timeline-audio"] === "narration").length, 0, "narration-only already plays through the parent bed clock");
  assert.equal(page.media.get("clip").volume, 1);
});

test("mounted edited audio plays both independently weighted source handles and restores the incoming-only cut",async t=>{
 const {planEditedTimeline,timelineEditMix}=await import("@/lib/projects/timeline-edit");
 const first={...take(),id:"outgoing",clipEdit:{...edit,inFrame:0,outFrame:24,holdFrames:0}},incomingEdit={...edit,inFrame:12,outFrame:36,holdFrames:0,videoOverlapFrames:6,audioOverlapFrames:3};
 const second={...take(),id:"incoming",clipEdit:incomingEdit};
 const project=mkProject([first,second]),plan=planEditedTimeline(project.shots,{version:1,fps:24});
 const runtime=await componentRuntime({mountEffects:true,clientModules:["@/components/timeline-edit-audio"]});t.after(()=>runtime.dispose());
 const {TimelineEditAudio}=await runtime.load("@/components/timeline-edit-audio"),media=new Map();
 async function draw(time){
  const sources=timelineEditMix(plan,time*24,"audio").map(value=>({shot:project.shots.find(shot=>shot.id===value.entry.shotId),sourceSeconds:value.sample.sourceSeconds,holding:value.sample.holding,weight:value.weight}));
  const tree=runtime.render(TimelineEditAudio,{project,shot:first,clipSeconds:time,currentTime:time,playing:true,sources});
  for(const node of renderedNodes(tree,n=>n.type==="audio")){
   const id=node.props["data-shot"];if(!media.has(id))media.set(id,{currentTime:0,duration:5,paused:true,volume:1,play(){this.paused=false;return Promise.resolve();},pause(){this.paused=true;}});
   node.props.ref.current=media.get(id);node.props.onLoadedMetadata({currentTarget:node.props.ref.current});
  }
  await runtime.flushEffects();return tree;
 }
 await draw(22.5/24);
 assert.equal(media.get("outgoing").volume,.5);assert.equal(media.get("incoming").volume,.5);
 assert.equal(media.get("outgoing").currentTime,22.5/24);assert.equal(media.get("incoming").currentTime,10.5/24);
 assert.equal(media.get("outgoing").paused,false);assert.equal(media.get("incoming").paused,false);
 const tree=await draw(1);
 assert.deepEqual(renderedNodes(tree,n=>n.type==="audio").map(n=>n.props["data-shot"]),["incoming"]);
 assert.equal(media.get("outgoing").paused,true,"leaving an overlap unmounts and stops outgoing audio");
 assert.equal(media.get("incoming").currentTime,.5);assert.equal(media.get("incoming").volume,1);
});
