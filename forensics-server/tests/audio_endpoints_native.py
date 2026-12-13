#!/usr/bin/env python3
"""One private F10 v2 CPU execution on the already frozen controlled WAV.

This is actual Service/Runner execution with its normal six commands, not a
Cockpit receipt or case acquisition. No replay, GPU or production connection.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import uuid

SOURCE_SHA='e4bdbf4cc3491e1925475b1d7887bb54fab379c5670c22d910c31a7268249add'
SOURCE_BYTES=57600044
POLICY={'version':'audio-inspection/v1','streamIndex':0,'startSample':0,'sampleCount':64,'videoStreamIndex':None}

def H(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for data in iter(lambda:stream.read(1048576),b''):h.update(data)
    return h.hexdigest()

def save(path,value):
    with path.open('x') as stream:json.dump(value,stream,sort_keys=True,indent=2);stream.write('\n')

def private(path):
    assert path.is_absolute() and path.resolve(strict=True)==path and path.is_dir()
    assert path.stat().st_uid==os.getuid() and path.stat().st_mode&0o077==0
    return path

def three_file_denials(output,paths,original):
    """Same kernel sandbox, only retained report/header/scalars readable."""
    import sandbox
    script=r'''
import errno,hashlib,json,os,socket,sys
SANDBOX_SOURCE
spec=json.loads(sys.argv[1]); expected=json.loads(sys.argv[2]);original=sys.argv[3]
apply(spec);checks={}
def denied(name,fn):
    try:fn();checks[name]=False
    except OSError as e:checks[name]=e.errno in (errno.EPERM,errno.EACCES)
for item in expected:
    checks[item['name']+'Readable']=hashlib.sha256(open(item['path'],'rb').read()).hexdigest()==item['sha256']
    denied(item['name']+'WriteDenied',lambda p=item['path']:open(p,'wb'))
denied('originalReadDenied',lambda:open(original,'rb').read())
denied('siblingReadDenied',lambda:open(os.path.join(os.path.dirname(expected[0]['path']),'command-05.stdout'),'rb').read())
denied('directoryListDenied',lambda:os.listdir(os.path.dirname(expected[0]['path'])))
denied('ipv4Denied',lambda:socket.socket(socket.AF_INET,socket.SOCK_STREAM))
denied('ipv6Denied',lambda:socket.socket(socket.AF_INET6,socket.SOCK_STREAM))
denied('unixDenied',lambda:socket.socket(socket.AF_UNIX,socket.SOCK_STREAM))
denied('GPUDeviceDenied',lambda:open('/dev/nvidia0','rb'))
print(json.dumps(checks,sort_keys=True))
'''
    script=script.replace('SANDBOX_SOURCE',Path(sandbox.__file__).read_text().split("if __name__ == '__main__':")[0])
    expected=[{'name':name,'path':str(path),'sha256':H(path)} for name,path in zip(('parentReport','header','selectedRaw'),paths)]
    spec={'parentPid':os.getpid(),'ramBytes':128*1024**2,'cpuSeconds':5,'fileBytes':1048576,'threads':1,
          'readFiles':list(map(str,paths)),'readDirs':[],'executable':os.path.realpath(sys.executable),'writeFiles':[]}
    before={str(p):H(p) for p in (*paths,original)}
    result=subprocess.run([sys.executable,'-I','-B','-S','-c',script,json.dumps(spec),json.dumps(expected),str(original)],
        capture_output=True,text=True,timeout=12,close_fds=True,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'})
    proof={'scope':'actual kernel enforcement of the sixth child data-file closure; security probe, not another media job',
           'readFiles':expected,'returnCode':result.returncode,'stdout':result.stdout,'stderr':result.stderr,
           'allInputsPreserved':before=={str(p):H(p) for p in (*paths,original)}}
    save(output/'three-input-denials.json',proof)
    assert result.returncode==0,result.stderr
    checks=json.loads(result.stdout);assert len(checks)==13 and all(v is True for v in checks.values()) and proof['allInputsPreserved'],proof
    return proof

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('task-root','root','capsule','source','output'):parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--expected-capsule-sha256',required=True)
    args=parser.parse_args();q,root=private(args.task_root),private(args.root)
    assert root.is_relative_to(q) and not (root/'service-state').exists()
    assert os.environ.get('ZB_CPU_DEVICE_FENCE')=='landlock-device-tools/v2' and os.environ.get('ZB_CPU_TEST_MODE')=='1'
    assert not os.environ.get('FORENSICS_SPATIAL_CAPSULE') and not os.environ.get('FORENSICS_RESEARCH_SCENES') and not os.environ.get('CUDA_VISIBLE_DEVICES')
    source=args.source;assert source.resolve(strict=True)==source and source.is_relative_to(q) and H(source)==SOURCE_SHA and source.stat().st_size==SOURCE_BYTES
    assert args.capsule.resolve(strict=True)==args.capsule and args.capsule.is_relative_to(q) and H(args.capsule)==args.expected_capsule_sha256
    out=args.output;assert out.is_relative_to(q) and not out.exists();out.mkdir(mode=0o700)
    native_source=Path(__file__).resolve().parents[1];assert native_source.is_relative_to(q);sys.path.insert(0,str(native_source))
    import audio_inspection as a
    import audio_encoding_endpoints as e
    from protocol import digest,resources
    from server import Service
    assert H(native_source/'audio_inspection.py')==e.PARENT_SOURCE_SHA256
    service=Service(str(root),str(args.capsule));assert service.inventory.reason is None,service.inventory.reason
    offered=next(x for x in service.dispatch({'version':1,'action':'registry'})['analyzers'] if x['id']=='audio-inspection')
    assert offered['available'] and offered['version']=='2' and offered['resources']==resources('audio-inspection')
    target=root/'originals'/SOURCE_SHA[:2]/SOURCE_SHA;target.parent.mkdir(mode=0o700,parents=True)
    with source.open('rb') as original,target.open('xb') as copied:shutil.copyfileobj(original,copied,1048576)
    target.chmod(0o400)
    attempt,token=str(uuid.uuid4()),uuid.uuid4().hex
    request={'version':1,'action':'execute','attemptId':attempt,'leaseToken':token,
        'specSha256':digest({'scope':'isolated-m0c-native-control/v1','sourceSha256':SOURCE_SHA,'policy':POLICY,'attemptId':attempt}),
        'analyzer':{k:offered[k] for k in ('id','version','implementationSha256','environmentSha256')},'parameters':dict(POLICY),
        'resources':resources('audio-inspection'),'inputs':[{'evidenceId':str(uuid.uuid4()),'sha256':SOURCE_SHA,'byteLength':SOURCE_BYTES,'role':'source','ordinal':0}]}
    result={'schema':'forensics-m0c-private-native-execution/v1','status':'FAILED','attemptId':attempt,'specSha256':request['specSha256'],
        'implementationSha256':service.inventory.implementation,'environmentSha256':service.inventory.environment,
        'endpointMethodSourceSha256':H(native_source/'audio_encoding_endpoints.py'),'oldMethodSourceSha256':e.PARENT_SOURCE_SHA256,
        'isolationProof':service.inventory.isolation_proof,'policy':dict(POLICY),'sourceSha256':SOURCE_SHA,
        'productionConnections':0,'productionServiceOperations':0,'applicationDatabaseOpened':False,'GPUJobs':0,
        'ordinaryApplicationReceipt':False,'nativeTransport':'direct-private-Service.dispatch;actual-Runner-and-sandbox'}
    started=time.monotonic()
    try:
        service.dispatch(request);deadline=time.monotonic()+130
        while True:
            state=service.dispatch({'version':1,'action':'status','attemptId':attempt,'leaseToken':token})
            if state['status'] in ('succeeded','failed','cancelled'):break
            assert time.monotonic()<deadline,'Unsettled private native control; no retry'
            time.sleep(.01)
        result['terminal']=state;save(out/'terminal.json',state)
        assert state['status']=='succeeded',state
        assert service.active is None and service.execution_settled(service.records[attempt])
        manifest=state['manifest'];commands=manifest['execution']['commands'];directory=root/'scratch'/attempt/'outputs'
        assert len(manifest['outputs'])==18 and [c['tool'] for c in commands]==['ffprobe','ffprobe','ffprobe','ffmpeg','audio_inspection','audio_encoding_endpoints']
        assert commands[5]['arguments']==['-I','-B','-S','{tool-script}','{source}','{source:0}','{source:1}']
        assert commands[5]['scriptSha256']==result['endpointMethodSourceSha256'] and commands[5]['fileByteCap']==e.LIMITS['maxReportBytes']
        assert (directory/'command-06.stderr').read_bytes()==b''
        parent_path=directory/a.NAMES['report'];header_path=directory/'command-01.stdout';selected_path=directory/a.NAMES['selectedRaw']
        parent_raw=parent_path.read_bytes();header_raw=header_path.read_bytes();selected=selected_path.read_bytes()
        report=json.loads((directory/e.NAMES['report']).read_text());assert report==e.build_report(parent_raw,header_raw,selected)
        assert report==json.loads((directory/'command-06.stdout').read_text()) and report['eligibility']['status']=='AVAILABLE'
        assert report['alignment']=={'status':'ALIGNED','requiredZeroLowBits':8,'inspectedScalarCount':128,'misalignedScalarCount':0}
        assert report['coverage']['sampleCount']==64 and report['coverage']['startSample']==0
        assert [(c['negativeEncodedEndpointCount'],c['positiveEncodedEndpointCount'],c['nativeCarrierMinimumCodeCount'],c['nativeCarrierMaximumCodeCount']) for c in report['channels']]==[(1,1,1,0),(1,1,1,0)]
        parent=json.loads(parent_raw);assert parent['method']==a.METHOD and parent['methodSourceSha256']==e.PARENT_SOURCE_SHA256
        assert [c['digitalLimits']['integerMaximumCodeCount'] for c in parent['channels']]==[0,0]
        supplement=manifest['findings'][-1];assert supplement['id']=='audio-encoding-endpoints' and supplement['method']==e.METHOD and supplement['value']==report
        assert all(f['method']==a.METHOD for f in manifest['findings'][:-1])
        for row in manifest['outputs']:
            p=directory/row['basename'];assert H(p)==row['sha256'] and p.stat().st_size==row['byteLength']
            assert row['role']==('native-decoded' if row['basename'] in (a.NAMES['prefixRaw'],a.NAMES['selectedRaw']) else 'display-proxy' if row['basename']==a.NAMES['preview'] else 'analysis-report')
        result['threeInputDenials']=three_file_denials(out,[parent_path,header_path,selected_path],target)
        service.inventory.unchanged();assert H(source)==SOURCE_SHA and H(target)==SOURCE_SHA
        result.update(status='PASSED',allExecutionsSettled=True,outputDirectory=str(directory),endpointReportSha256=H(directory/e.NAMES['report']),
                      parentReportSha256=H(parent_path),selectedRawSha256=H(selected_path),endpointReport=report)
    except BaseException as error:result['error']=repr(error);raise
    finally:
        result['seconds']=time.monotonic()-started;save(out/'RESULT.json',result)
        print(json.dumps({'status':result['status'],'result':str(out/'RESULT.json'),'sha256':H(out/'RESULT.json')}),flush=True)

if __name__=='__main__':main()
