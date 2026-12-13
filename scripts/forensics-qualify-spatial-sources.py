#!/usr/bin/env python3
"""Prepare/acquire F5's additional synthetic observations through F1–F4 HTTP.

Reuses the qualified HTTP submission/receipt owner, never its ground-truth poses
as analyzer inputs. No GPU action is submitted. All artifacts stay outside data/.
"""
import argparse
import importlib.util
import json
import pathlib
import shutil
import subprocess
import sys

ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('spatial_source_controls',ROOT/'scripts/forensics-qualify-geometry-controls.py')
controls=importlib.util.module_from_spec(spec);spec.loader.exec_module(controls);core=controls.core
CASES=('textured-room','textured-object-orbit','outdoor-static','illumination-change')


def pins():
    names=('scripts/forensics-qualify-spatial-sources.py','scripts/forensics-qualify-geometry.py','scripts/forensics-qualify-geometry-controls.py','lib/forensics/canonical.ts')
    return {n:core.sha(core.read(ROOT/n)) for n in names}


def outside_data(path):
    path=pathlib.Path(path).resolve()
    if path.is_relative_to(ROOT/'data'):raise core.Halt('Qualifier output cannot be application runtime data')
    return path


def prepare(corpus,out,ffmpeg=None):
    corpus=pathlib.Path(corpus).resolve();out=outside_data(out)
    raw=core.read(corpus/'ground-truth-qualification-only.json');truth=json.loads(raw)
    if truth.get('schema')!='forensic-spatial-corpus/v1' or truth.get('qualificationOnly') is not True or tuple(c['id'] for c in truth['cases'])!=CASES:raise core.Halt('Expected frozen four-case spatial corpus')
    for case in truth['cases']:controls.calibration(case,core.sha(raw))
    executable=str(pathlib.Path(ffmpeg).resolve()) if ffmpeg else shutil.which('ffmpeg')
    if not executable:raise core.Halt('Local pinned FFmpeg is required')
    version=subprocess.run([executable,'-version'],check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10).stdout.decode()
    out.mkdir(parents=True,exist_ok=False);(out/'ground-truth-qualification-only.json').write_bytes(raw)
    result={'schema':'forensic-spatial-sources-prepared/v1','pins':pins(),'manifestSha256':core.sha(raw),'ffmpeg':{'sha256':core.sha(core.read(executable,core.MAX_ARTIFACT)),'version':version},'conversion':'RGB8 PNG to yuv444p FFV1; RGB/YUV rounding is measured by native F3 decode; no pixel identity claim','cases':[]}
    for case in truth['cases']:
        folder=out/case['id'];folder.mkdir();frames=case['frames']
        if len(frames)!=12 or [f['ordinal'] for f in frames]!=list(range(12)):raise core.Halt('Expected exact twelve-view order')
        for index,frame in enumerate(frames):
            source=(corpus/frame['file']).resolve()
            if not source.is_relative_to(corpus):raise core.Halt('Fixture path escapes corpus')
            data=core.read(source,16*1024**2)
            if core.sha(data)!=frame['sha256'] or len(data)!=frame['byteLength']:raise core.Halt('Fixture frame identity changed')
            (folder/f'input-{index:03d}.png').write_bytes(data)
        video=folder/'input.mkv'
        args=[executable,'-v','error','-nostdin','-n','-threads','1','-filter_threads','1','-framerate','12','-i',str(folder/'input-%03d.png'),'-vf','format=yuv444p','-fps_mode','passthrough','-enc_time_base','1:12','-an','-c:v','ffv1','-level','3','-threads','1','-fflags','+bitexact','-flags:v','+bitexact','-map_metadata','-1',str(video)]
        subprocess.run(args,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60)
        data=core.read(video,64*1024**2)
        if len(data)<100:raise core.Halt('Prepared fixture is implausibly small')
        result['cases'].append({'id':case['id'],'video':case['id']+'/input.mkv','sha256':core.sha(data),'byteLength':len(data),'frameCount':12,'groundTruthOrdinals':list(range(12)),'encodeArguments':args})
    core.save(out/'prepared.json',result);return result


class Sources(controls.Controls):
    def __init__(self,prepared,out,client):
        self.prepared=pathlib.Path(prepared).resolve();self.out=outside_data(out);self.client=client;self.timeout=1200
        raw=core.read(self.prepared/'prepared.json');self.inputs=json.loads(raw);self.truth=core.json_read(self.prepared/'ground-truth-qualification-only.json')
        if self.inputs.get('schema')!='forensic-spatial-sources-prepared/v1' or self.inputs['pins']!=pins() or self.inputs['manifestSha256']!=core.sha(core.read(self.prepared/'ground-truth-qualification-only.json')):raise core.Halt('Prepared source identities drifted')
        if tuple(c['id'] for c in self.inputs['cases'])!=CASES or tuple(c['id'] for c in self.truth['cases'])!=CASES:raise core.Halt('Source fixture inventory changed')
        for case in self.truth['cases']:controls.calibration(case,self.inputs['manifestSha256'])
        self.out.mkdir(parents=True,exist_ok=True);self.state_file=self.out/'run.json'
        pin={'schema':'forensic-spatial-sources-run/v1','preparedSha256':core.sha(raw),'pins':pins(),'base':client.base}
        self.state=core.json_read(self.state_file) if self.state_file.exists() else {**pin,'registry':None,'cases':[],'status':'ready'}
        if any(self.state.get(k)!=v for k,v in pin.items()):raise core.Halt('Refuse to repin source acquisition cursor')
        if self.state['status'] in ('halted','uncertain'):raise core.Halt('Sticky stop: diagnosis must remain read-only')
        self.persist()

    def case(self,name):
        rows=[c for c in self.state['cases'] if c['fixtureId']==name]
        if len(rows)>1:raise core.Halt('Duplicate source fixture')
        record=rows[0] if rows else {'fixtureId':name,'status':'ready','stages':{}}
        if not rows:self.state['cases'].append(record);self.persist()
        if 'create' not in record:self.idle()
        self.post_once(record,'create','/api/forensics/cases',{'title':'F5 synthetic source — '+name,'description':'Controlled source fixture; known camera poses remain outside analyzers. Static support is measured, never assumed.'})
        return record

    def run(self):
        self.registry()
        for entry in self.inputs['cases']:
            case=self.case(entry['id'])
            if case['status'] in ('complete','analytical-failure'):continue
            truth=next(c for c in self.truth['cases'] if c['id']==entry['id']);video=core.read(self.prepared/entry['video'],64*1024**2)
            if core.sha(video)!=entry['sha256'] or len(video)!=entry['byteLength']:raise core.Halt('Prepared video bytes changed')
            evidence=self.acquire(case,'acquire',video,entry['id']+'.mkv','video/x-matroska')
            calibration=self.acquire(case,'calibration',core.encoded(controls.calibration(truth,self.inputs['manifestSha256'])),'calibration.json','application/json')
            native=self.native(case,'native',evidence,list(range(entry['frameCount'])))
            if native['completion']!='complete':case['status']='analytical-failure';self.persist();continue
            selected,_=self.operation(case,'selection','frame-selection',{**controls.SELECT,'sourceMode':'video'},upstream=[native])
            if selected['completion']!='complete':case['status']='analytical-failure';self.persist();continue
            policy={'version':'reference-geometry-policy/v1','cameraModel':'PINHOLE','intrinsicsMode':'analyst-calibration','calibrationEvidenceId':calibration['id'],'focalLengthFactor':1.2,'maxFeatures':1024,'matchRatio':.8,'ransacMaxError':2,'randomSeed':7,'sensitivity':'bounded-v1'}
            receipt,reports=self.operation(case,'geometry','scene-geometry',policy,upstream=[selected],calibration_evidence=calibration)
            if receipt['completion']!='complete':case['status']='analytical-failure';self.persist();continue
            geometry=reports['geometry.json'];join={}
            for frame in geometry['frames']:
                if frame['sourceEvidenceId']!=evidence['id'] or frame['id']!=native['id']+':'+str(frame['decodedOrdinal']) or frame['decodedOrdinal'] not in entry['groundTruthOrdinals']:raise core.Halt('F4 source lineage differs from acquired frame')
                join[frame['id']]=frame['decodedOrdinal']
            digest=core.sha(core.read(self.out/case['create']['response']['case']['id']/'geometry/geometry.json'))
            if not any(a['sha256']==digest for a in receipt['outputs']):raise core.Halt('Normalized F4 geometry is not sealed')
            case['result']={'geometryReceiptId':receipt['id'],'geometryReceiptSha256':receipt['receiptSha256'],'geometrySha256':digest,'metrics':controls.compare_solution(geometry,truth['frames'],join),'support':geometry['support'],'groundTruthJoin':join,'qualification':'descriptive F4 comparison; F5 dataset admission independently checks support'}
            case['status']='complete';self.persist()
        self.state['status']='complete-with-failures' if any(c['status']=='analytical-failure' for c in self.state['cases']) else 'complete';self.persist();return self.state


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest='mode',required=True)
    p=sub.add_parser('prepare');p.add_argument('--corpus',required=True);p.add_argument('--out',required=True);p.add_argument('--ffmpeg')
    r=sub.add_parser('run');r.add_argument('--prepared',required=True);r.add_argument('--out',required=True);r.add_argument('--base',required=True)
    args=parser.parse_args(argv);owner=None;outcome='ERROR'
    try:
        if args.mode=='prepare':result=prepare(args.corpus,args.out,args.ffmpeg)
        else:owner=Sources(args.prepared,args.out,core.Client(args.base));result=owner.run()
        outcome='COMPLETE' if result.get('status')!='complete-with-failures' else 'COMPLETE_WITH_FAILURES';print(json.dumps({'status':outcome,'cases':len(result['cases']),'out':args.out}));return 0 if outcome=='COMPLETE' else 2
    except Exception as error:
        outcome='AWAITING' if isinstance(error,core.Awaiting) else 'HALTED'
        if owner is not None:owner.state.update(status=outcome.lower(),error=str(error));owner.persist()
        print(json.dumps({'status':outcome,'reason':str(error)}),file=sys.stderr);return 1
    finally:print('FORENSIC_F5_SOURCE_EXIT '+outcome,flush=True)


if __name__=='__main__':raise SystemExit(main())
