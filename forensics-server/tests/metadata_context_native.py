#!/usr/bin/env python3
"""One-shot isolated v2 parser/cwd controls; no application or production socket.

The three frozen case originals are reused byte-for-byte. The tiny date TIFF,
malformed bytes and denial files are parser/security unit fixtures, never case
acquisitions. Root supplies source/capsule/control pins and an actual CPU fence.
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

def H(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda:stream.read(1048576),b''):h.update(chunk)
    return h.hexdigest()

def save(path,value):
    with path.open('x') as stream:json.dump(value,stream,indent=2,sort_keys=True);stream.write('\n')

def private(path):
    assert path.is_absolute() and path.resolve(strict=True)==path and path.is_dir()
    assert path.stat().st_uid==os.getuid() and path.stat().st_mode&0o077==0
    return path

def deny_controls(q,output):
    """Actual same-file grants with cwd on a writable source-parent fixture."""
    from qualification import PROBE
    import sandbox
    root=output/'cwd-denial-fixture';root.mkdir(mode=0o700)
    source=root/'original';source.write_text('preserved');source.chmod(0o600)
    sibling=root/'sibling';sibling.write_text('not granted');sibling.chmod(0o600)
    leaf=root/'output';leaf.touch(mode=0o600)
    spec={'parentPid':os.getpid(),'ramBytes':128*1024**2,'cpuSeconds':5,'fileBytes':4096,'threads':1,
          'readFiles':[str(source)],'readDirs':[],'executable':os.path.realpath(sys.executable),'writeFiles':[str(leaf)]}
    extra="""
checks['relativeOriginalReadable']=open('./original').read()=='preserved'
denied('relativeSiblingReadDenied',lambda:open('./sibling').read())
denied('absoluteSiblingReadDenied',lambda:open(outside).read())
denied('sourceParentListDenied',lambda:os.listdir('.'))
denied('relativeOriginalWriteDenied',lambda:open('./original','w'))
"""
    script=PROBE.replace('SANDBOX_SOURCE',Path(sandbox.__file__).read_text().split("if __name__ == '__main__':")[0])
    script=script.replace("print(json.dumps({'checks':checks,'threadsCreated':len(threads)}))",extra+"\nprint(json.dumps({'checks':checks,'threadsCreated':len(threads)}))")
    result=subprocess.run([sys.executable,'-I','-B','-S','-c',script,json.dumps(spec),str(source),str(leaf),str(sibling),str(root)],
        cwd=root,capture_output=True,text=True,timeout=12,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},close_fds=True)
    proof={'returnCode':result.returncode,'stdout':result.stdout,'stderr':result.stderr,
           'scope':'existing enforcement probe plus relative-source cwd controls; private security fixtures only',
           'sourcePreserved':source.read_text()=='preserved','siblingPreserved':sibling.read_text()=='not granted'}
    save(output/'cwd-denials.json',proof)
    assert result.returncode==0,result.stderr
    checks=json.loads(result.stdout)['checks']
    assert checks and all(value is True for value in checks.values()) and proof['sourcePreserved'] and proof['siblingPreserved'],proof
    return proof

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('task-root','root','capsule','controls','output'):parser.add_argument('--'+name,type=Path,required=True)
    for name in ('capsule','controls'):parser.add_argument('--expected-'+name+'-sha256',required=True)
    args=parser.parse_args();q,root=private(args.task_root),private(args.root)
    assert root.is_relative_to(q) and not (root/'service-state').exists()
    assert os.environ.get('ZB_CPU_DEVICE_FENCE')=='landlock-device-tools/v2' and os.environ.get('ZB_CPU_TEST_MODE')=='1'
    assert not os.environ.get('FORENSICS_SPATIAL_CAPSULE') and not os.environ.get('FORENSICS_RESEARCH_SCENES') and not os.environ.get('CUDA_VISIBLE_DEVICES')
    for path,expected in ((args.capsule,args.expected_capsule_sha256),(args.controls,args.expected_controls_sha256)):
        assert path.resolve(strict=True)==path and path.is_relative_to(q) and H(path)==expected
    controls=json.loads(args.controls.read_text())
    assert controls['schema']=='forensics-m0b-context-native-controls/v1' and 1<=len(controls['controls'])<=12
    output=args.output.absolute();assert output.is_relative_to(q) and not output.exists();output.mkdir(mode=0o700)
    source_root=Path(__file__).resolve().parents[1];assert source_root.is_relative_to(q);sys.path.insert(0,str(source_root))
    from protocol import digest,resources,Refusal
    from server import Service
    from metadata_projection import SOURCE_INVOCATION,metadata_report,container_report
    service=Service(str(root),str(args.capsule));assert service.inventory.reason is None,service.inventory.reason
    offered={a['id']:a for a in service.dispatch({'version':1,'action':'registry'})['analyzers'] if a['id'] in ('metadata','container')}
    assert all(a['available'] and a['version']=='2' for a in offered.values())
    result={'schema':'forensics-m0b-context-native-execution/v1','status':'FAILED',
        'controlsSha256':args.expected_controls_sha256,'capsuleSha256':args.expected_capsule_sha256,
        'implementationSha256':service.inventory.implementation,'environmentSha256':service.inventory.environment,
        'isolationProof':service.inventory.isolation_proof,'controls':[],'productionConnections':0,
        'productionServiceOperations':0,'applicationDatabaseOpened':False,'GPUJobs':0,
        'nativeTransport':'direct-private-Service.dispatch;actual-Runner-and-sandbox'}
    started=time.monotonic();parent_cwd=os.getcwd()
    try:
        result['cwdDenials']=deny_controls(q,output)
        for ordinal,control in enumerate(controls['controls']):
            path=Path(control['path']);assert path.resolve(strict=True)==path and path.is_relative_to(q)
            assert path.is_file() and path.stat().st_size==control['byteLength'] and H(path)==control['sha256']
            target=root/'originals'/control['sha256'][:2]/control['sha256'];target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            if not target.exists():
                with path.open('rb') as original,target.open('xb') as copied:shutil.copyfileobj(original,copied,1048576)
                target.chmod(0o400)
            assert H(target)==control['sha256']
            name=control['analyzer'];assert name in offered
            attempt,token=str(uuid.uuid4()),uuid.uuid4().hex
            revision={k:offered[name][k] for k in ('id','version','implementationSha256','environmentSha256')}
            request={'version':1,'action':'execute','attemptId':attempt,'leaseToken':token,
                'specSha256':digest({'scope':'isolated-m0b-context-control/v1','control':control,'attemptId':attempt}),
                'analyzer':revision,'parameters':{'maxPackets':16} if name=='container' else {},
                'resources':resources(name),'inputs':[{'evidenceId':str(uuid.uuid4()),'sha256':control['sha256'],'byteLength':control['byteLength'],'role':'source','ordinal':0}]}
            service.dispatch(request);cancel=None;deadline=time.monotonic()+130
            while True:
                state=service.dispatch({'version':1,'action':'status','attemptId':attempt,'leaseToken':token})
                if control['expectedStatus']=='cancelled' and cancel is None:
                    launched=service.records[attempt].get('process')
                    if launched:
                        try:actual_exe=os.readlink('/proc/'+str(launched['pid'])+'/exe')
                        except OSError:actual_exe=None
                        pinned_exe=service.inventory.tools['exiftool' if name=='metadata' else 'ffprobe']['executable']['path']
                        if actual_exe==pinned_exe:
                            cancel={'requestedAfterActualParserExec':True,'process':launched,'executable':actual_exe}
                            service.dispatch({'version':1,'action':'cancel','attemptId':attempt,'leaseToken':token})
                if state['status'] in ('succeeded','failed','cancelled'):break
                assert time.monotonic()<deadline,'Unsettled execution; no automatic retry'
                time.sleep(.001)
            assert service.execution_settled(service.records[attempt])
            actual={'controlId':control['id'],'fixtureKind':control['fixtureKind'],'attemptId':attempt,'status':state['status'],
                    'expectedStatus':control['expectedStatus'],'cancellation':cancel,'manifest':state.get('manifest')}
            result['controls'].append(actual);save(output/(str(ordinal+1).zfill(2)+'-terminal.json'),actual)
            assert state['status']==control['expectedStatus'],actual
            manifest=state.get('manifest');assert manifest and manifest['execution']['network']=='denied'
            assert manifest['execution']['isolation']=='landlock-seccomp-cgroup/v1' and manifest['execution']['resources']==resources(name)
            directory=root/'scratch'/attempt/'outputs'
            for row in manifest['outputs']:
                artifact=directory/row['basename'];assert H(artifact)==row['sha256'] and artifact.stat().st_size==row['byteLength']
                assert str(q).encode() not in artifact.read_bytes(),'Private task root appeared in a new parser artifact'
            for command in manifest['execution']['commands']:
                assert command['sourceInvocation']==SOURCE_INVOCATION and command['arguments'][-1]=='{source}'
                assert str(q) not in json.dumps(command)
                if name=='metadata':assert command['scriptSha256']==service.inventory.tools['exiftool']['script']['sha256']
            if state['status']=='cancelled':assert cancel is not None
            if 'expectedErrorCode' in control:assert manifest['execution']['error']['code']==control['expectedErrorCode']
            if state['status']=='succeeded':
                report=json.loads((directory/'report.json').read_text());raw=json.loads((directory/'command-01.stdout').read_text())
                assert (directory/'command-01.stderr').read_bytes()==b''
                if name=='metadata':
                    assert metadata_report(raw,request['inputs'][0],target.name)==report
                    embedded=report['normalized'][0]
                    for key,value in control.get('expectedEmbedded',{}).items():assert embedded.get(key)==value,(key,embedded.get(key),value)
                else:
                    packets=json.loads((directory/'command-02.stdout').read_text());assert (directory/'command-02.stderr').read_bytes()==b''
                    assert container_report(raw,packets,request['inputs'][0],16)==report
                    assert len(packets.get('packets',[]))<=16 and raw.get('streams'),report
                    for expected in control.get('expectedStreams',[]):
                        assert any(all(stream.get(key)==value for key,value in expected.items()) for stream in raw['streams']),expected
            assert H(path)==control['sha256'] and H(target)==control['sha256'] and os.getcwd()==parent_cwd
        assert service.active is None and all(service.execution_settled(row) for row in service.records.values())
        service.inventory.unchanged();result.update(status='PASSED',allExecutionsSettled=True,parentCwdUnchanged=True)
    except BaseException as error:
        result['error']=repr(error);raise
    finally:
        result['seconds']=time.monotonic()-started;save(output/'RESULT.json',result)
        print(json.dumps({'status':result['status'],'proof':str(output/'RESULT.json'),'sha256':H(output/'RESULT.json')}),flush=True)

if __name__=='__main__':main()
