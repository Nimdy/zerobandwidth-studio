"""Actual UDS, sandbox process, cancel, daemon death and restart qualification."""
import argparse,hashlib,json,os,pathlib,signal,socket,subprocess,sys,tempfile,time,uuid,threading
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import server
from protocol import resources,canonical
from runtime import process_identity,Inventory,Runner
from protocol import Refusal

def fixture_server(root,capsule,sock):
    instance=server.Service(root,capsule)
    if instance.inventory.reason:raise RuntimeError(instance.inventory.reason)
    # Reuse exact pinned Python runtime for a trusted sleep fixture. This test
    # injection is not offered by production registry or selected from requests.
    fixture=dict(instance.inventory.tools['c2pa']);script=pathlib.Path(__file__).with_name('sandbox_wait.py')
    fixture['script']={'path':str(script),'sha256':hashlib.sha256(script.read_bytes()).hexdigest(),'byteLength':script.stat().st_size}
    fixture.pop('library');instance.inventory.tools['lifecycle-fixture']=fixture
    def analyze(runner,path):
        runner.run('lifecycle-fixture',[],path)
        return [],['Lifecycle fixture, not scientific analyzer evidence']
    server.analyze=analyze
    with server.Server(sock,instance) as transport:
        pathlib.Path(sock).chmod(0o600);transport.serve_forever(poll_interval=0.05)

def call(sock,value):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(5);s.connect(sock);s.sendall(canonical(value).encode()+b'\n');s.shutdown(socket.SHUT_WR);data=b''
        while True:
            part=s.recv(8192)
            if not part:break
            data+=part
    reply=json.loads(data)
    if not reply['ok']:raise RuntimeError(reply)
    return reply['result']

def wait(fn,seconds=8):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        value=fn()
        if value:return value
        time.sleep(0.05)
    raise RuntimeError('Qualification deadline expired')

def main():
    p=argparse.ArgumentParser();p.add_argument('--capsule',required=True);p.add_argument('--serve-fixture',action='store_true');p.add_argument('--root');p.add_argument('--socket');args=p.parse_args()
    if args.serve_fixture:return fixture_server(args.root,args.capsule,args.socket)
    results=[]
    with tempfile.TemporaryDirectory(prefix='forensics-lifecycle-proof-') as directory:
        root=pathlib.Path(directory);sock=str(root/'service.sock');daemon=None
        def launch():
            if pathlib.Path(sock).exists():pathlib.Path(sock).unlink()
            proc=subprocess.Popen([sys.executable,'-B',__file__,'--serve-fixture','--capsule',args.capsule,'--root',str(root),'--socket',sock],stdout=subprocess.DEVNULL,stderr=open(root/'daemon.stderr','ab'))
            wait(lambda:pathlib.Path(sock).exists() or proc.poll() is not None)
            if proc.poll() is not None:raise RuntimeError((root/'daemon.stderr').read_text())
            return proc
        try:
            daemon=launch();registry=call(sock,{'version':1,'action':'registry'});entry=registry['analyzers'][0]
            data=b'lifecycle original';sha=hashlib.sha256(data).hexdigest();original=root/'originals'/sha[:2]/sha;original.parent.mkdir(mode=0o700,parents=True);original.write_bytes(data);original.chmod(0o440)
            def request():return {'version':1,'action':'execute','attemptId':str(uuid.uuid4()),'leaseToken':'lifecycle_owner_0123456789','specSha256':'a'*64,'analyzer':{k:entry[k] for k in ('id','version','implementationSha256','environmentSha256')},'inputs':[{'evidenceId':str(uuid.uuid4()),'sha256':sha,'byteLength':len(data),'role':'source','ordinal':0}],'parameters':{'maxPackets':16},'resources':resources('container')}
            def small(req,action):return {**{k:req[k] for k in ('version','attemptId','leaseToken')},'action':action}
            def identity(req):
                value=json.loads((root/'service-state'/(req['attemptId']+'.json')).read_text())
                return value.get('process')
            req=request();ack=call(sock,req);assert ack['status'] in ('launching','running')
            pid=wait(lambda:identity(req));assert process_identity(pid['pid'])==pid
            call(sock,small(req,'cancel'));terminal=wait(lambda:(r if (r:=call(sock,small(req,'status')))['status']=='cancelled' else None))
            assert process_identity(pid['pid']) is None
            assert call(sock,req)['status']=='cancelled';assert original.read_bytes()==data
            results.append({'case':'cancel exact live sandbox thread group and identical execute replay','passed':True,'manifest':terminal['manifest']})
            req=request();call(sock,req);pid=wait(lambda:identity(req))
            daemon.kill();daemon.wait(timeout=5);wait(lambda:process_identity(pid['pid']) is None)
            daemon=launch();status=call(sock,small(req,'status'));assert status['status']=='unknown'
            assert call(sock,req)['status']=='unknown';assert process_identity(pid['pid']) is None
            assert call(sock,small(req,'cancel'))['status']=='cancelled'
            results.append({'case':'daemon SIGKILL kills child; restart retains unknown, no relaunch; explicit cancel settles','passed':True})
            missing=request();assert call(sock,small(missing,'cancel'))['status']=='cancelled'
            with socket.socket(socket.AF_UNIX) as s:
                s.connect(sock);s.sendall(canonical(missing).encode()+b'\n');s.shutdown(socket.SHUT_WR);reply=json.loads(s.recv(8192))
            assert not reply['ok'] and reply['error']['code']=='attempt-conflict'
            results.append({'case':'cancel-before-late-execute durable tombstone','passed':True})
            # Real wall timeout against the same trusted sleep process seam.
            inventory=Inventory(args.capsule)
            tool=dict(inventory.tools['c2pa']);script=pathlib.Path(__file__).with_name('sandbox_wait.py');tool['script']={'path':str(script)};tool.pop('library');inventory.tools['lifecycle-fixture']=tool
            timed=request();timed['resources']={**timed['resources'],'timeoutSeconds':1}
            runner=Runner(inventory,timed,root/'timeout-scratch'/str(uuid.uuid4())/'outputs',threading.Event(),lambda _:None)
            before=time.monotonic()
            try:runner.run('lifecycle-fixture',[],str(original))
            except Refusal as error:assert error.code=='timeout'
            else:raise RuntimeError('Wall-clock guard did not terminate parser')
            assert time.monotonic()-before<3 and runner.commands[0]['returnCode']==-9
            results.append({'case':'real sandbox wall-clock timeout kills process before returning','passed':True,'command':runner.commands[0]})
        finally:
            if daemon and daemon.poll() is None:daemon.terminate();daemon.wait(timeout=5)
    print(json.dumps({'results':results},indent=2))
if __name__=='__main__':main()
