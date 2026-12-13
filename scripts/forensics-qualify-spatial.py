#!/usr/bin/env python3
"""Sequential F5 qualification through the existing Cockpit HTTP owner.

The immutable plan selects existing sealed F4 geometry, exact splits and fixed
training/checkpoint policies. Calibration can inspect TRAIN/VALIDATION only.
Held-out plans must be frozen separately before their first prediction.
No downloads, optimizer calls or GPU qualification are launched outside Cockpit.
Uncertain/refused POSTs are sticky; --resume-read-only can observe accepted work
but cannot submit a successor. No overall score or undeclared pass threshold.
"""
import argparse
import copy
import hashlib
import importlib.util
import json
import pathlib
import re
import sys
import time
import uuid

ROOT=pathlib.Path(__file__).resolve().parents[1]
HELPER_PATH=ROOT/'scripts/forensics-qualify-geometry.py'
spec=importlib.util.spec_from_file_location('spatial_qualification_http_owner',HELPER_PATH)
core=importlib.util.module_from_spec(spec);spec.loader.exec_module(core)
STAGES=('spatial-dataset','gaussian-train','spatial-render','spatial-evaluate','scene-consistency')
UUID=re.compile(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\Z')
NAME=re.compile(r'[a-z][a-z0-9-]{0,60}\Z')
SCHEMA='forensic-spatial-qualification-plan/v1'
METRICS=('psnrDb','ssim','mae','p95Residual','highResidualFraction')


def fail(message):raise core.Halt(message)
def closed(value,keys,label):
    if not isinstance(value,dict) or set(value)!=set(keys):fail(label+' has missing or unknown fields')
def identifier(value):
    if not isinstance(value,str) or not UUID.fullmatch(value):fail('Invalid explicit forensic UUID')
def digest(value):
    if not isinstance(value,str) or not core.SHA.fullmatch(value):fail('Invalid explicit SHA-256')
def finite(value,low,high):
    import math
    if type(value) not in (int,float) or not math.isfinite(value) or not low<=value<=high:fail('Numeric bound is not finite or within range')
def dependencies():
    paths=['scripts/forensics-qualify-geometry.py','lib/forensics/canonical.ts','forensics-server/spatial_policy.py','forensics-server/protocol.py']
    return {p:core.sha(core.read(ROOT/p)) for p in paths}


def validate_plan(plan):
    closed(plan,['schema','purpose','bounds','runs'],'Spatial qualification plan')
    if plan['schema']!=SCHEMA or plan['purpose'] not in ('train-validation-calibration','held-out-qualification'):fail('Unsupported frozen qualification purpose')
    bounds=plan['bounds'];closed(bounds,['maxRuns','maxIterationsPerRun','maxInitialGaussians','maxViewsPerRender','comparisonAbsoluteTolerance'],'Qualification bounds')
    for key,low,high in [('maxRuns',1,64),('maxIterationsPerRun',1,5000),('maxInitialGaussians',16,16384),('maxViewsPerRender',1,6)]:
        if type(bounds[key]) is not int or not low<=bounds[key]<=high:fail('Declared execution bounds exceed supported profile')
    limits=bounds['comparisonAbsoluteTolerance'];closed(limits,METRICS,'Per-view comparison tolerances')
    for key,limit in limits.items():
        if limit is not None:finite(limit,0,1000 if key=='psnrDb' else 1)
    runs=plan['runs']
    if not isinstance(runs,list) or not 1<=len(runs)<=bounds['maxRuns']:fail('Plan run count exceeds its declared bound')
    sys.path.insert(0,str(ROOT/'forensics-server'))
    from spatial_policy import policy as validate_policy
    seen={}
    for run in runs:
        closed(run,['id','caseId','geometryReceiptId','geometryReceiptSha256','geometrySha256','datasetPolicy','trainingPolicy','renderPolicy','evaluationPolicy','consistencyPolicy','relation'],'Planned run')
        if not isinstance(run['id'],str) or not NAME.fullmatch(run['id']) or run['id'] in seen:fail('Run IDs must be safe and unique')
        identifier(run['caseId']);identifier(run['geometryReceiptId']);digest(run['geometryReceiptSha256']);digest(run['geometrySha256'])
        for stage,key in zip(STAGES,('datasetPolicy','trainingPolicy','renderPolicy','evaluationPolicy','consistencyPolicy')):validate_policy(stage,run[key])
        if run['trainingPolicy']['iterations']>bounds['maxIterationsPerRun'] or run['trainingPolicy']['initialGaussians']>bounds['maxInitialGaussians'] or len(run['renderPolicy']['frameIds'])>bounds['maxViewsPerRender']:fail('Run exceeds plan-declared workload bounds')
        mode=run['renderPolicy']['mode']
        if mode=='counterfactual':fail('Qualification comparison needs frozen observed cameras; counterfactuals remain separate explicit experiments')
        if plan['purpose']=='train-validation-calibration' and mode not in ('train','validation'):fail('Calibration purpose forbids held-out predictions and evaluations')
        if plan['purpose']=='held-out-qualification' and mode!='held-out':fail('Final held-out plan must explicitly select held-out cameras')
        key={'train':'trainFrameIds','validation':'validationFrameIds','held-out':'heldOutFrameIds'}[mode]
        if any(i not in run['datasetPolicy'][key] for i in run['renderPolicy']['frameIds']):fail('Render view does not belong to its frozen split')
        relation=run['relation'];closed(relation,['kind','baselineRunId','changedFields'],'Run relationship')
        if relation['kind'] not in ('baseline','repeat','initialization-variant','split-variant'):fail('Unknown comparison relationship')
        if not isinstance(relation['changedFields'],list) or any(not isinstance(f,str) for f in relation['changedFields']) or len(set(relation['changedFields']))!=len(relation['changedFields']):fail('Changed fields must be an explicit distinct list')
        if relation['kind']=='baseline':
            if relation['baselineRunId'] is not None or relation['changedFields']:fail('Baseline has no predecessor or changed fields')
        else:
            baseline=seen.get(relation['baselineRunId'])
            if baseline is None:fail('Comparison baseline must be an earlier planned run')
            for key in ('caseId','geometryReceiptId','geometryReceiptSha256','geometrySha256','renderPolicy','evaluationPolicy','consistencyPolicy'):
                if run[key]!=baseline[key]:fail('Comparisons must hold source geometry and evaluated cameras fixed')
            changed=[]
            for key in ('datasetPolicy','trainingPolicy'):
                for field in sorted(run[key]):
                    if run[key][field]!=baseline[key][field]:changed.append(key+'.'+field)
            if sorted(relation['changedFields'])!=changed:fail('Declared variant changes differ from actual frozen policy changes')
            if relation['kind']=='repeat' and changed:fail('Exact repeat changed a frozen policy')
            if relation['kind']=='initialization-variant' and (not changed or any(f not in ('trainingPolicy.seed','datasetPolicy.seed') for f in changed)):fail('Initializer variant changes more than declared seeds')
            if relation['kind']=='split-variant':
                if not changed or any(f not in ('datasetPolicy.trainFrameIds','datasetPolicy.validationFrameIds') for f in changed):fail('Split sensitivity keeps final held-out membership and all other controls fixed')
        seen[run['id']]=run
    return plan


class SpatialQualification(core.Qualification):
    def __init__(self,plan_path,out,client,timeout=1200,read_only=False):
        self.client,self.timeout,self.read_only=client,timeout,read_only
        raw=core.read(plan_path,4*1024**2);self.plan=validate_plan(json.loads(raw));self.out=pathlib.Path(out).resolve();self.state_file=self.out/'run.json'
        self.pin={'planSha256':core.sha(raw),'driverSha256':core.sha(core.read(__file__)),'dependencies':dependencies(),'base':client.base}
        exists=self.state_file.exists()
        if read_only and not exists:fail('Read-only resume requires an existing accepted cursor')
        if exists:
            self.state=core.json_read(self.state_file)
            if self.state.get('schema')!='forensic-f5-qualification-run/v1' or any(self.state.get(k)!=v for k,v in self.pin.items()):fail('Refuse to repin existing qualification plan, driver, helper or origin')
            if self.state['status'] in ('halted','uncertain'):fail('Sticky qualification stop; read-only diagnosis outside this runner is required')
        else:
            self.out.mkdir(parents=True,exist_ok=True)
            self.state={'schema':'forensic-f5-qualification-run/v1',**self.pin,'purpose':self.plan['purpose'],'registry':None,'runs':[],'status':'ready','comparisons':[]}
        saved=self.out/'plan.json'
        if saved.exists() and core.read(saved)!=raw:fail('Retained immutable plan differs')
        if not saved.exists():saved.write_bytes(raw)
        self.persist()

    def registry(self):
        result=self.client.get('/api/forensics/analyzers')
        if result.get('service',{}).get('available') is not True:fail('Forensic service unavailable; no qualification admitted')
        expected={}
        for name in STAGES:
            entries=[a for a in result.get('analyzers',[]) if a.get('id')==name]
            if len(entries)!=1 or entries[0].get('available') is not True:fail('Required qualified analyzer unavailable: '+name)
            expected[name]=entries[0]['revision']
        if self.state['registry'] is None:self.state['registry']=expected;self.persist()
        elif self.state['registry']!=expected:fail('Pinned analyzer registry drifted; no repinning')

    def geometry(self,plan,record):
        detail=self.client.get('/api/forensics/cases/'+plan['caseId'])
        receipts=[r for r in detail.get('receipts',[]) if r['id']==plan['geometryReceiptId']]
        if len(receipts)!=1:fail('Frozen F4 geometry receipt missing or duplicated')
        receipt=receipts[0]
        if receipt.get('completion')!='complete' or receipt.get('analyzer',{}).get('id')!='scene-geometry' or receipt.get('receiptSha256')!=plan['geometryReceiptSha256']:fail('F4 geometry completion or identity differs from plan')
        specs=[s for s in detail.get('experiments',[]) if s['id']==receipt['experimentId']];attempts=[a for a in detail.get('attempts',[]) if a['id']==receipt['attemptId']]
        if len(specs)!=1 or len(attempts)!=1 or attempts[0]['status']!='succeeded':fail('Source geometry has no exact successful frozen experiment')
        self.receipt({'experiment':specs[0],'attempt':attempts[0]},plan['caseId'],receipt)
        matches=[d for d in detail.get('derivations',[]) if d['attemptId']==receipt['attemptId'] and d['outputName']=='geometry.json' and d['output'] in receipt['outputs']]
        if len(matches)!=1 or matches[0]['output']['sha256']!=plan['geometrySha256']:fail('Source normalized geometry digest differs from frozen plan')
        artifact=matches[0]['output'];data=self.client.request('/api/forensics/artifacts/'+artifact['id']+'?caseId='+plan['caseId'],maximum=32*1024**2)
        if core.sha(data)!=artifact['sha256'] or len(data)!=artifact['byteLength']:fail('Source geometry bytes differ from receipt')
        geometry=json.loads(data)
        if geometry.get('schema')!='forensic-geometry/v1':fail('Unsupported source geometry artifact')
        assigned=plan['datasetPolicy']['trainFrameIds']+plan['datasetPolicy']['validationFrameIds']+plan['datasetPolicy']['heldOutFrameIds']
        eligible=[f['id'] for f in geometry['frames'] if f['state']=='registered' and f['camera'] is not None]
        if set(assigned)!=set(eligible):fail('Frozen split does not cover exact registered source cameras')
        directory=self.out/plan['caseId']/plan['id']/'source';directory.mkdir(parents=True,exist_ok=True)
        for name,payload in [('geometry.json',data),('receipt.json',core.encoded(receipt))]:
            path=directory/name
            if path.exists() and core.read(path)!=payload:fail('Retained source evidence changed')
            if not path.exists():path.write_bytes(payload)
        record['source']={'receiptId':receipt['id'],'receiptSha256':receipt['receiptSha256'],'geometrySha256':artifact['sha256']};self.persist()
        return receipt,geometry

    def stage(self,record,plan,name,policy,upstream):
        step=record.setdefault('stages',{}).setdefault(name,{})
        if 'admit' not in step:
            if self.read_only:raise core.Awaiting('Read-only resume cannot admit the next stage: '+name)
            self.idle();self.registry()
            body={'caseId':plan['caseId'],'analyzerId':name,'sourceReceiptIds':[upstream['id']],'parameters':policy,'idempotencyKey':str(uuid.uuid4())}
            step['body']=body;self.persist()
        else:body=step['body']
        expected={'caseId':plan['caseId'],'analyzerId':name,'sourceReceiptIds':[upstream['id']],'parameters':policy}
        if any(body.get(k)!=v for k,v in expected.items()):fail('Saved submission differs from immutable plan or upstream receipt')
        admission=self.post_once(step,'admit','/api/forensics/experiments',body)
        experiment=admission['experiment']
        if experiment['caseId']!=plan['caseId'] or experiment['analyzer']!=self.state['registry'][name] or experiment['parameters'].get('policy')!=policy:fail('Accepted experiment changed requested identity or policy')
        if not any(i['artifact'] in upstream['outputs'] for i in experiment['inputs']):fail('Accepted experiment omitted exact upstream artifact')
        receipt,reports=self.settle(step,plan['id']+'/'+name,admission,plan['caseId'])
        if step['terminal']['status']!='succeeded' or receipt['completion']!='complete':fail('STOP after unsuccessful or partial spatial analysis')
        return receipt,reports,experiment

    def validate_outputs(self,plan,stage,receipt,reports,experiment,context):
        names={'spatial-dataset':'dataset.json','gaussian-train':'state.json','spatial-render':'render.json','spatial-evaluate':'evaluation.json','scene-consistency':'consistency.json'}
        name=names[stage];report=reports.get(name)
        if not isinstance(report,dict):fail('Required normalized spatial report missing: '+name)
        directory=self.out/plan['caseId']/plan['id']/stage;report_sha=core.sha(core.read(directory/name))
        if not any(a['sha256']==report_sha for a in receipt['outputs']):fail('Normalized report hash is outside sealed outputs')
        if stage=='spatial-dataset':
            training=reports.get('training.json')
            if report.get('sourceGeometrySha256')!=plan['geometrySha256'] or report.get('sourceGeometryReceiptId')!=plan['geometryReceiptId'] or report.get('policy')!=plan['datasetPolicy'] or not isinstance(training,dict) or training.get('datasetSha256')!=report_sha:fail('Dataset/training split binding differs')
            rows={f['frameId']:f for f in report['frames']};geometry={f['id']:f for f in context['geometry']['frames']}
            for key,split in [('trainFrameIds','train'),('validationFrameIds','validation'),('heldOutFrameIds','held-out')]:
                for fid in plan['datasetPolicy'][key]:
                    if fid not in rows or rows[fid]['split']!=split or rows[fid]['camera']!=geometry[fid]['camera'] or rows[fid]['sourceIdentity']!=geometry[fid]['sourceIdentity']:fail('Dataset rewrote F4 pose or source identity')
            expected=[f['id'] for f in context['geometry']['frames'] if f['id'] in plan['datasetPolicy']['trainFrameIds']]
            if [f['frameId'] for f in training['frames']]!=expected:fail('Training manifest leaks or omits source membership')
            context.update(dataset=report,datasetSha256=report_sha,training=training,trainingSha256=core.sha(core.read(directory/'training.json')))
        elif stage=='gaussian-train':
            if report.get('datasetSha256')!=context['datasetSha256'] or report.get('trainingSha256')!=context['trainingSha256'] or report.get('iteration')!=plan['trainingPolicy']['iterations']:fail('Final state is not the predeclared fixed checkpoint')
            expected={context['trainingSha256'],*(f['displaySha256'] for f in context['training']['frames'])}
            if {i['artifact']['sha256'] for i in experiment['inputs']}!=expected or any(i['role'] not in ('spatial-training','spatial-train-image') for i in experiment['inputs']):fail('Optimizer filesystem grant is not train-only')
            history=reports.get('training-history.json')
            if not isinstance(history,dict) or history.get('finalStateSha256')!=report_sha or history.get('policy')!=plan['trainingPolicy']:fail('Training history differs from frozen state or policy')
            context.update(state=report,stateSha256=report_sha,history=history)
        elif stage=='spatial-render':
            if report.get('datasetSha256')!=context['datasetSha256'] or report.get('stateSha256')!=context['stateSha256'] or report.get('label')!='reconstructed-synthesized-view' or report.get('policy')!=plan['renderPolicy']:fail('Synthesized prediction identity differs')
            if [v['frameId'] for v in report.get('views',[])]!=plan['renderPolicy']['frameIds']:fail('Render changed requested observed cameras')
            expected={context['stateSha256'],context['state']['tensors']['sha256']}
            if {i['artifact']['sha256'] for i in experiment['inputs']}!=expected or any(i['role'] not in ('spatial-gaussian-state','spatial-gaussian-tensors') for i in experiment['inputs']):fail('Prediction was granted source pixels')
            geometry={f['id']:f for f in context['geometry']['frames']}
            for view in report['views']:
                camera=geometry[view['frameId']]['camera'];expected_camera={k:camera[k] for k in ('model','params','worldToCameraR','worldToCameraT','center')}
                if view['camera']!=expected_camera or view['width']!=geometry[view['frameId']]['width'] or view['height']!=geometry[view['frameId']]['height']:fail('Prediction changed frozen F4 camera projection')
            context.update(render=report,renderSha256=report_sha)
        elif stage=='spatial-evaluate':
            if report.get('datasetSha256')!=context['datasetSha256'] or report.get('renderSha256')!=context['renderSha256'] or report.get('stateSha256')!=context['stateSha256'] or report.get('policy')!=plan['evaluationPolicy']:fail('Evaluation lineage differs')
            predictions={v['frameId']:v for v in context['render']['views']};sources={f['id']:f for f in context['geometry']['frames']}
            if [v['frameId'] for v in report['views']]!=plan['renderPolicy']['frameIds']:fail('Evaluation omitted or reordered planned views')
            for view in report['views']:
                if view['split']!=plan['renderPolicy']['mode'] or view['targetSha256']!=sources[view['frameId']]['displayProxySha256'] or view['predictionSha256']!=predictions[view['frameId']]['rgb']['sha256']:fail('Evaluation changed exact source/prediction identity')
            context.update(evaluation=report,evaluationSha256=report_sha)
        else:
            if report.get('datasetSha256')!=context['datasetSha256'] or report.get('evaluationSha256s')!=[context['evaluationSha256']]:fail('Scene consistency changed evaluation lineage')
            context['consistency']=report

    def compare(self,plan,record):
        relation=plan['relation'];evaluation=record['evaluation']
        summary={'runId':plan['id'],'kind':relation['kind'],'baselineRunId':relation['baselineRunId'],'changedFields':relation['changedFields'],'status':'descriptive-unqualified','views':[],'limitations':['Per-view appearance differences conditional on fixed all-view F4 cameras; no overall score or authenticity inference.','Nullable tolerances are unqualified, never a pass. Matching metrics do not imply bitwise Gaussian or geometric equivalence.']}
        if relation['kind']=='baseline':return summary
        baseline=next(r for r in self.state['runs'] if r['id']==relation['baselineRunId'])['evaluation'];before={v['frameId']:v for v in baseline['views']}
        for view in evaluation['views']:
            old=before.get(view['frameId'])
            if old is None or old['targetSha256']!=view['targetSha256']:fail('Comparison changed exact observed target bytes')
            differences={}
            for metric in METRICS:
                a,b=old['metrics']['included'][metric],view['metrics']['included'][metric];bound=self.plan['bounds']['comparisonAbsoluteTolerance'][metric]
                delta=None if a is None or b is None else b-a
                differences[metric]={'baseline':a,'observed':b,'difference':delta,'absoluteTolerance':bound,'withinDeclaredTolerance':None if delta is None or bound is None else abs(delta)<=bound}
            summary['views'].append({'frameId':view['frameId'],'targetSha256':view['targetSha256'],'baselineStatus':old['metrics']['included']['status'],'observedStatus':view['metrics']['included']['status'],'metrics':differences})
        return summary

    def run(self):
        self.registry()
        for plan in self.plan['runs']:
            matches=[r for r in self.state['runs'] if r['id']==plan['id']]
            record=matches[0] if matches else {'id':plan['id'],'caseId':plan['caseId'],'status':'ready','stages':{}}
            if not matches:self.state['runs'].append(record);self.persist()
            upstream,geometry=self.geometry(plan,record);context={'geometry':geometry}
            for stage,key in zip(STAGES,('datasetPolicy','trainingPolicy','renderPolicy','evaluationPolicy','consistencyPolicy')):
                receipt,reports,experiment=self.stage(record,plan,stage,plan[key],upstream)
                self.validate_outputs(plan,stage,receipt,reports,experiment,context);upstream=receipt
            record.update(status='complete',evaluation=context['evaluation'],finalReceipt=upstream,trainingStateSha256=context['stateSha256'],initialization=context['history']['initialization']);self.persist()
            comparison=self.compare(plan,record);record['comparison']=comparison;self.persist()
        self.state['comparisons']=[r['comparison'] for r in self.state['runs']];self.state['status']='complete';self.state.pop('error',None);self.persist()
        core.save(self.out/'comparisons.json',{'schema':'forensic-spatial-comparisons/v1','planSha256':self.pin['planSha256'],'purpose':self.plan['purpose'],'status':'descriptive-unqualified','comparisons':self.state['comparisons']})
        return self.state


def main(argv=None):
    owner=None;outcome='ERROR'
    try:
        parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--plan',required=True);parser.add_argument('--out',required=True);parser.add_argument('--base',required=True);parser.add_argument('--timeout',type=int,default=1200);parser.add_argument('--resume-read-only',action='store_true');args=parser.parse_args(argv)
        if not 1<=args.timeout<=3600:fail('Verification timeout outside 1..3600 seconds')
        owner=SpatialQualification(args.plan,args.out,core.Client(args.base),args.timeout,args.resume_read_only);result=owner.run();outcome='COMPLETE'
        print(json.dumps({'status':outcome,'runs':len(result['runs']),'planSha256':result['planSha256'],'out':args.out}));return 0
    except SystemExit as error:
        outcome='HELP' if error.code==0 else 'HALTED';return int(error.code or 0)
    except Exception as error:
        outcome='AWAITING' if isinstance(error,core.Awaiting) else 'HALTED'
        if owner is not None:owner.state['status']=outcome.lower();owner.state['error']=str(error);owner.persist()
        print(json.dumps({'status':outcome,'reason':str(error)}),file=sys.stderr);return 2 if outcome=='AWAITING' else 1
    finally:print('FORENSIC_F5_QUALIFICATION_EXIT '+outcome,flush=True)


if __name__=='__main__':raise SystemExit(main())
