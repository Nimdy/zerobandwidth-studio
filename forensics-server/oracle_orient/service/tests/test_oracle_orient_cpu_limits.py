"""Actual Runner emits CPU-only sandbox limits; no child is launched."""
import pathlib,subprocess,sys,tempfile,unittest
HERE=pathlib.Path(__file__).resolve().parent

def exercise(root):
    import json,os,threading
    from unittest.mock import patch
    from fixture_support import setup
    x=setup(root)
    import runtime
    from spatial_oracle_orient_contract import PREFLIGHT_OUTPUTS
    req=x.request(('preflight','orient',0),1)
    executable=x.file('python.modeled',b'modeled interpreter')
    x.inventory.gpu.tool['executable']=executable
    tool={'executable':executable,'script':x.d['oracle'],'readFiles':[x.d[k] for k in ('oracle','bootstrap','trainingProjection','stageProjection')],'readDirs':[],'directoryFiles':[]}
    x.inventory.tools={'oracle_orient':tool}
    folder=root/'scratch'/'attempt'/'outputs';folder.mkdir(parents=True,mode=0o700)
    folder.parent.chmod(0o700);folder.parent.parent.chmod(0o700)
    runner=runtime.Runner(x.inventory,req,folder,threading.Event(),lambda _:None)
    request=x.file('request.json',{'action':'oracle-orient-validate','parameters':req['parameters']})
    captured=[]
    class Intercept(Exception):pass
    def popen(argv,**kwargs):
        fd=int(argv[-2]);os.lseek(fd,0,os.SEEK_SET);spec=json.loads(os.read(fd,1024*1024));captured.append(spec)
        raise Intercept('No child launched; inspected exact sealed sandbox configuration')
    with patch.object(runtime.subprocess,'Popen',popen):
        try:runner.run('oracle_orient',[request['path'],str(folder)],request['path'],PREFLIGHT_OUTPUTS,max_file_bytes=32*1024**2,additional_inputs=[x.d['geometryProjection']['path']])
        except Intercept:pass
        else:raise AssertionError('Expected launch interception')
    assert len(captured)==1;s=captured[0]
    assert s['fileBytes']==32*1024**2 and s['ramBytes']==2*1024**3 and s['threads']==1 and 1<=s['cpuSeconds']<=120
    assert not {'devices','gpuProfile','gpuScope','runtimeLibraryPath','runtimeCacheDirectory','runtimeEntropy'}&set(s)
    assert s['argv'][:4]==[executable['path'],'-I','-B',tool['script']['path']]
    assert x.d['geometryProjection']['path'] in s['readFiles'] and x.d['freeze']['path'] not in s['readFiles']
    assert [pathlib.Path(p).name for p in s['writeFiles']]==list(PREFLIGHT_OUTPUTS)
    assert not set(s['writeFiles'])&set(s['readFiles'])
    print(json.dumps({'passed':True,'actualRunnerSandboxSpec':s,'childLaunched':False}))

class Tests(unittest.TestCase):
    def test_delivered_cpu_limits_and_write_only_outputs(self):
        with tempfile.TemporaryDirectory(prefix='oracle-cpu-spec-') as d:
            r=subprocess.run([sys.executable,'-B',str(__file__),'--exercise',d],capture_output=True,text=True,timeout=60)
            self.assertEqual(r.returncode,0,r.stdout+r.stderr)

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise':exercise(pathlib.Path(sys.argv[2]))
    else:unittest.main()
