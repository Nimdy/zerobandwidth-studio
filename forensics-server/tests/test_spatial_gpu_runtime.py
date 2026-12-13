"""Controller/sandbox guard tests. No torch import, CUDA call or live scope."""
import copy,errno,importlib.util,json,os,pathlib,subprocess,tempfile,threading,time,types,unittest,uuid,sys
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import protocol,runtime,server,spatial_gpu_runtime as gpu

ATTEMPT='19000000-0000-4000-8000-000000000001'
IDENTITY={'pid':4242,'startTicks':77,'bootId':'test-boot'}
LIMITS=protocol.resources('spatial-runtime-probe')

def probe():
    identity={'spatialGpuChildSha256':gpu.V2_GPU_CHILD_SHA256,'spatialTrainV2Sha256':gpu.V2_TRAIN_HELPER_SHA256,'analyzerVersion':'1','gpuProfileId':'spatial-cuda/v1',**gpu.F5_BOUNDED_RECIPE}
    return {'schema':'forensic-gpu-probe/v1','success':True,'checks':{key:True for key in ('networkDenied','unixNetworkDenied','foreignReadDenied','ungrantedInputDenied','compilerExecDenied','cacheWriteDenied','foreignDeviceDenied')},'entropy':{'dependency':gpu.entropy_dependency(),'observed':{'getrandomBytes':16,'urandomBytes':8},'checks':{key:True for key in ('urandomWriteDenied','urandomReadWriteDenied','randomWriteDenied','unrelatedDeviceDenied','deviceEnumerationDenied','devMemDenied')}},'reference':{'success':True},'v2Implementation':identity,'v2Probe':{'success':True,'operations':{key:True for key in gpu.V2_PROBE_OPERATIONS}},'gsplatIdentity':{'version':gpu.GSPLAT_PIN_VERSION,'sourceCommit':gpu.GSPLAT_PIN_COMMIT},'runtime':{'computeCapability':[12,1],'cpuAffinity':[0,1],'prebuiltExtensionSha256':'a'*64,'deviceMemoryBudgetBytes':8589934592,'maxMemoryAllocatedBytes':1024,'maxMemoryReservedBytes':2048}}

class ScopeFixture:
    def __init__(self,root):
        self.root=pathlib.Path(root);self.proc=self.root/'proc';self.cgroups=self.root/'cgroup';self.unit=gpu.scope_name(ATTEMPT)
        self.path='/user.slice/user-1000.slice/user@1000.service/app.slice/'+self.unit
        self.record={'attemptId':ATTEMPT,'unit':self.unit,'process':IDENTITY,'phase':'scope-intent'}
        for pid,group in [(os.getpid(),self.path.rsplit('/',1)[0]+'/zb-forensics.service'),(4242,self.path)]:
            d=self.proc/str(pid);d.mkdir(parents=True);(d/'cgroup').write_text('0::'+group+'\n')
        self.leaf=self.cgroups/self.path.lstrip('/');self.leaf.mkdir(parents=True)
        for key,value in [('memory.max',17179869184),('memory.swap.max',0),('pids.max',64)]: (self.leaf/key).write_text(str(value))
        self.properties={'LoadState':'loaded','ActiveState':'active','ControlGroup':self.path,'InvocationID':'123abc'*5+'12','MemoryMax':'17179869184','MemorySwapMax':'0','TasksMax':'64','RuntimeMaxUSec':'2min'}
        self.calls=[]
    def command(self,argv):
        self.calls.append(argv)
        if 'get-property' in argv:return 't 120000000\n'
        return '\n'.join(k+'='+v for k,v in self.properties.items())+'\n'
    def verify(self,identity=lambda _pid:IDENTITY):return gpu.verify_scope(self.record,LIMITS,identity,self.command,self.cgroups,self.proc)

class Tests(unittest.TestCase):
    def test_actual_registry_preserves_cpu_task_bound_and_declares_distinct_gpu_limit(self):
        inventory=types.SimpleNamespace(reason=None,implementation='a'*64,environment='b'*64,tools={k:{} for k in ('ffprobe','exiftool','c2pa','ffmpeg','geometry','spatial_cpu')},gpu=types.SimpleNamespace(reason=None,environment='c'*64,qualified=lambda _:False))
        entries={x['id']:x for x in runtime.Inventory.registry(inventory)['analyzers']}
        self.assertEqual(entries['metadata']['capabilities']['maxTasks'],32)
        self.assertTrue(entries['metadata']['available']);self.assertTrue(entries['spatial-runtime-probe']['available'])
        self.assertEqual(entries['spatial-runtime-probe']['capabilities']['maxTasks'],64)
        self.assertEqual(entries['gaussian-train']['resources']['gpuProfile']['maxTasks'],64)
        self.assertFalse(entries['gaussian-train']['available'])
    def test_disabled_cache_is_exact_private_empty_directory_and_rechecked(self):
        with tempfile.TemporaryDirectory() as d:
            path=pathlib.Path(d)/'cache';path.mkdir(mode=0o700);info=path.stat()
            data={'readDirs':[str(path)],'runtimeEntropy':gpu.entropy_dependency(),'runtimeCacheDirectory':{'path':str(path),'device':info.st_dev,'inode':info.st_ino,'uid':info.st_uid,'mode':0o700,'empty':True}}
            gpu.verify_disabled_cache(data)
            inventory=gpu.SpatialEnvironment(None,None,None);inventory.tool=data
            (path/'injected').write_bytes(b'cached-code')
            with self.assertRaises(protocol.Refusal):inventory.unchanged()
            (path/'injected').unlink();path.chmod(0o755)
            with self.assertRaises(protocol.Refusal):gpu.verify_disabled_cache(data)
            path.chmod(0o700);moved=path.with_name('old');path.rename(moved);path.mkdir(mode=0o700)
            with self.assertRaises(protocol.Refusal):gpu.verify_disabled_cache(data)
            path.rmdir();path.symlink_to(moved,target_is_directory=True)
            with self.assertRaises(OSError):gpu.verify_disabled_cache(data)
    def test_scope_accounting_aggregates_real_kernel_shaped_files_without_inventing_gpu_memory(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);scope={'controlGroup':'/fixture'};leaf=root/'fixture';leaf.mkdir()
            for name,value in [('memory.current',100),('memory.peak',150),('pids.current',2),('pids.peak',3)]: (leaf/name).write_text(str(value))
            first=gpu.observe_resources(scope,cgroup_root=root,read_host=lambda:50,at=1)
            (leaf/'memory.current').write_text('90');(leaf/'memory.peak').write_text('200');(leaf/'pids.current').write_text('1');(leaf/'pids.peak').unlink()
            last=gpu.observe_resources(scope,first,cgroup_root=root,read_host=lambda:40,at=2)
            self.assertEqual(last['samples'],2);self.assertEqual(last['sampledMaxMemoryCurrentBytes'],100);self.assertEqual(last['kernelMemoryPeakBytes'],200)
            self.assertEqual(last['kernelPidsPeak'],3);self.assertEqual(last['minimumObservedHostAvailableBytes'],40);self.assertIsNone(last['gpuUtilization'])
            (leaf/'memory.current').write_text('unreadable')
            with self.assertRaises(protocol.Refusal):gpu.observe_resources(scope,last,cgroup_root=root,read_host=lambda:40,at=3)
    def test_isolated_launcher_executes_gpu_dispatch_with_only_trusted_sibling_import(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);launcher=root/'sandbox.py';launcher.write_bytes((pathlib.Path(runtime.HERE)/'sandbox.py').read_bytes())
            (root/'spatial_gpu_runtime.py').write_text("def apply_gpu_sandbox(spec):\n print('trusted-helper-called',flush=True)\n")
            fd=os.memfd_create('isolated-gpu-import',os.MFD_CLOEXEC);r,w=os.pipe()
            spec={'parentPid':os.getpid(),'gpuProfile':{'fixture':True},'runtimeLibraryPath':[],'runtimeCacheDirectory':{'path':str(root)},'executable':sys.executable,'argv':[sys.executable,'-I','-B','-c',"import os;print('original-exec-preserved');print(os.environ['TORCHINDUCTOR_CACHE_DIR']);print(os.environ['TORCHINDUCTOR_FORCE_DISABLE_CACHES'])"]}
            os.write(fd,json.dumps(spec).encode());os.lseek(fd,0,0)
            try:
                p=subprocess.Popen([sys.executable,'-I','-B',str(launcher),str(fd),str(r)],pass_fds=(fd,r),stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
                os.write(w,b'G');stdout,stderr=p.communicate(timeout=3)
                self.assertEqual(p.returncode,0,stderr);self.assertEqual(stdout.splitlines(),['trusted-helper-called','original-exec-preserved',str(root),'1'])
            finally:os.close(fd);os.close(r);os.close(w)
    def test_negative_probe_requires_permission_denial_not_missing_control(self):
        import spatial_gpu_probe
        def error(code):raise OSError(code,'fixture')
        self.assertTrue(spatial_gpu_probe.blocked(lambda:error(errno.EACCES)))
        self.assertTrue(spatial_gpu_probe.blocked(lambda:error(errno.EPERM)))
        self.assertFalse(spatial_gpu_probe.blocked(lambda:error(errno.ENOENT)))
        self.assertFalse(spatial_gpu_probe.blocked(lambda:None))
    def test_actual_gated_launcher_dies_with_its_parent_before_importing_any_analyzer(self):
        # Keep both ends of the gate inherited by the child. Parent exit alone
        # cannot supply EOF: only PDEATHSIG terminates this blocked launcher.
        source="""import json,os,subprocess,sys,time
fd=os.memfd_create('test-gate',os.MFD_CLOEXEC);os.write(fd,json.dumps({'parentPid':os.getpid()}).encode());os.lseek(fd,0,0)
r,w=os.pipe()
p=subprocess.Popen([sys.executable,'-I','-B',sys.argv[1],str(fd),str(r)],pass_fds=(fd,r,w),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(.1)
print(p.pid,flush=True)
"""
        result=subprocess.run([sys.executable,'-I','-B','-c',source,str(pathlib.Path(runtime.HERE)/'sandbox.py')],capture_output=True,text=True,timeout=3,check=True)
        pid=int(result.stdout);deadline=time.monotonic()+2
        try:
            while runtime.process_identity(pid) and time.monotonic()<deadline:time.sleep(.01)
            self.assertIsNone(runtime.process_identity(pid),'Gated child survived parent death')
        finally:
            if runtime.process_identity(pid):runtime.kill_exact(runtime.process_identity(pid))
    def test_actual_parent_child_gate_only_releases_after_durable_identity_and_scope(self):
        for refused in (False,True):
            with self.subTest(refused=refused),tempfile.TemporaryDirectory() as d:
                root=pathlib.Path(d);child=root/'synthetic-child.py'
                child.write_text("import json,os,sys\ns=json.load(os.fdopen(int(sys.argv[1])))\nif os.read(int(sys.argv[2]),1)!=b'G':raise SystemExit(7)\nopen(s['writeFiles'][0],'w').write('exact synthetic child result')\ncpus=sorted(os.sched_getaffinity(0))[:s['threads']]\nos.sched_setaffinity(0,cpus)\nproof={'schema':'forensic-cpu-allocation/v1','status':'resolved','processId':os.getpid(),'scopePath':'fixture','selectedCpus':cpus,'appliedCpus':sorted(os.sched_getaffinity(0)),'appliedCount':len(cpus)}\nopen(s['affinityProofPath'],'w').write(json.dumps(proof))\n")
                source=root/'source';source.write_text('not given to probe');capsule=root/'capsule';capsule.write_text('{}')
                rec={'path':str(child),'sha256':'a'*64,'byteLength':child.stat().st_size}
                tool={'executable':{'path':sys.executable,'sha256':'b'*64},'script':rec,'probeScript':rec,'referenceProbe':rec,'prebuiltExtension':rec,'readFiles':[],'directoryFiles':[],'readDirs':[],'runtimeLibraryPath':[],'runtimeCacheDirectory':{'path':str(root)},'runtimeEntropy':gpu.entropy_dependency()}
                inventory=types.SimpleNamespace(unchanged=lambda:None,gpu=types.SimpleNamespace(unchanged=lambda:None,tool=tool))
                req={'attemptId':ATTEMPT,'resources':LIMITS};order=[];out=root/'scratch'/ATTEMPT/'outputs'
                runner=runtime.Runner(inventory,req,out,threading.Event(),lambda identity:order.append('pid' if identity else 'reaped'))
                runner.scope_checkpoint=lambda value:order.append(value['phase'])
                real_popen=subprocess.Popen
                def spawn(argv,**kwargs):return real_popen([sys.executable,'-I','-B',str(child),argv[-2],argv[-1]],**kwargs)
                def verify(record,*_args):
                    self.assertEqual(order,['pid','scope-intent','scope-created'])
                    self.assertEqual((out/'result.json').read_bytes(),b'')
                    if refused:raise protocol.Refusal('fixture-scope-refused','Fixture wrong scope')
                    return {**record,'phase':'scope-ready','controlGroup':'fixture'}
                with patch.dict(os.environ,{'FORENSICS_SPATIAL_CAPSULE':str(capsule)}),patch.object(runtime.subprocess,'Popen',spawn),patch.object(gpu,'device_records',lambda:[]),patch.object(gpu,'create_scope',lambda *_:order.append('scope-created')),patch.object(gpu,'wait_scope',verify),patch.object(gpu,'scope_settled',lambda *_,**_kw:True),patch.object(gpu,'stop_scope',lambda *_:None),patch.object(gpu,'observe_resources',lambda *_:{'samples':1,'hostAvailableBytes':64*1024**3,'minimumObservedHostAvailableBytes':64*1024**3}):
                    if refused:
                        with self.assertRaisesRegex(protocol.Refusal,'Fixture wrong scope'):runner.run('spatial_gpu',[],str(source),outputs=('result.json',))
                        self.assertEqual((out/'result.json').read_bytes(),b'');self.assertNotIn('scope-ready',order)
                    else:
                        runner.run('spatial_gpu',[],str(source),outputs=('result.json',))
                        self.assertEqual((out/'result.json').read_text(),'exact synthetic child result')
                        self.assertLess(order.index('scope-ready'),order.index('reaped'))
                        self.assertEqual(runner.commands[0]['returnCode'],0)
    def test_closed_cpu_and_gpu_resources_and_probe_request(self):
        self.assertEqual(protocol.resources('container'),{'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':120,'gpu':False})
        r={'version':1,'action':'execute','attemptId':ATTEMPT,'leaseToken':'test_token_1234567890','specSha256':'b'*64,'analyzer':{'id':'spatial-runtime-probe','version':'1','implementationSha256':'c'*64,'environmentSha256':'d'*64},'parameters':{'version':'spatial-runtime-probe/v1'},'resources':LIMITS,'inputs':[{'evidenceId':str(uuid.uuid4()),'sha256':'e'*64,'byteLength':1,'role':'source','ordinal':0}]}
        self.assertEqual(protocol.request(r),r)
        for fn in [lambda r:r['resources']['gpuProfile'].update(maxTasks=999),lambda r:r['resources'].update(gpu=False),lambda r:r['parameters'].update(command='anything'),lambda r:r['resources']['gpuProfile'].update(devices=['/dev/*'])]:
            bad=copy.deepcopy(r);fn(bad)
            with self.assertRaises(protocol.Refusal):protocol.request(bad)
    def test_scope_exact_pid_and_all_kernel_bounds(self):
        with tempfile.TemporaryDirectory() as d:
            f=ScopeFixture(d);result=f.verify();self.assertEqual(result['phase'],'scope-ready');self.assertEqual(result['kernel']['memoryMaxBytes'],17179869184)
            for filename,bad in [('memory.max','max'),('memory.swap.max','1'),('pids.max','65')]:
                p=f.leaf/filename;old=p.read_text();p.write_text(bad)
                with self.assertRaisesRegex(protocol.Refusal,'Kernel'):f.verify()
                p.write_text(old)
            with self.assertRaisesRegex(protocol.Refusal,'identity'):f.verify(lambda _:None)
    def test_parent_cpu_limit_and_foreign_scope_cannot_release_child(self):
        with tempfile.TemporaryDirectory() as d:
            f=ScopeFixture(d);parent=f.leaf.parent/'memory.max';parent.write_text('2147483648')
            with self.assertRaisesRegex(protocol.Refusal,'Ancestor'):f.verify()
            parent.write_text('max');(f.proc/'4242'/'cgroup').write_text('0::/foreign.scope\n')
            with self.assertRaisesRegex(protocol.Refusal,'sibling'):f.verify()
    def test_scope_request_is_closed_and_ambiguous_start_is_never_retried(self):
        calls=[]
        def call(args):
            calls.append(args)
            if 'show' in args:return 'LoadState=not-found\n'
            raise TimeoutError('ACK lost after manager may have accepted')
        with self.assertRaises(TimeoutError):gpu.create_scope({'unit':gpu.scope_name(ATTEMPT),'process':IDENTITY,'attemptId':ATTEMPT},LIMITS,call)
        self.assertEqual(len(calls),2);self.assertIn('PIDs',calls[-1]);self.assertIn('4242',calls[-1]);self.assertNotIn('Delegate',calls[-1]);self.assertNotIn('shell',calls[-1])
    def test_context_absence_and_cgroup_empty_are_both_required(self):
        with tempfile.TemporaryDirectory() as d:
            f=ScopeFixture(d);record=f.verify();f.properties['ActiveState']='inactive';(f.leaf/'cgroup.events').write_text('populated 0\nfrozen 0\n')
            def command(args):return '4242\n' if args[0].endswith('nvidia-smi') else f.command(args)
            self.assertFalse(gpu.scope_settled(record,lambda _:None,command,f.cgroups))
            def clean(args):return '' if args[0].endswith('nvidia-smi') else f.command(args)
            self.assertTrue(gpu.scope_settled(record,lambda _:None,clean,f.cgroups))
            (f.leaf/'cgroup.events').write_text('populated 1\n')
            self.assertFalse(gpu.scope_settled(record,lambda _:None,clean,f.cgroups))
            (f.leaf/'cgroup.events').write_text('populated 0\n');f.properties['InvocationID']='foreign'
            self.assertFalse(gpu.scope_settled(record,lambda _:None,clean,f.cgroups))
    def test_gpu_profile_does_not_make_cpu_device_grants(self):
        # Exercise actual rule assembly without applying Landlock to this test.
        import sandbox
        seen=[]
        class Lib:
            def syscall(self,number,*args):
                if number==444:return 999
                if number==445:seen.append(args[2]._obj.allowed_access)
                return 0
            def prctl(self,*args):return 0
        with tempfile.TemporaryDirectory() as d:
            file=pathlib.Path(d)/'read';file.write_text('x')
            real_close=os.close
            with patch.object(sandbox,'abi',lambda:8),patch.object(sandbox,'_libc',lambda:Lib()),patch.object(sandbox.os,'close',lambda fd:None if fd==999 else real_close(fd)):
                sandbox.restrict_filesystem([str(file)],[],str(file),[])
                self.assertTrue(all(not value&(1<<15) for value in seen));seen.clear()
                sandbox.restrict_filesystem([],[],str(file),[],devices=[str(file)])
                self.assertTrue(any(value&(1<<15) for value in seen))
    def test_partial_probe_or_unpinned_extension_cannot_qualify(self):
        tool={'prebuiltExtension':{'sha256':'a'*64},'runtimeEntropy':gpu.entropy_dependency()}
        gpu.validate_probe(probe(),tool)
        for fn in [lambda x:x['checks'].pop('networkDenied'),lambda x:x['checks'].update(cacheWriteDenied=False),lambda x:x['runtime'].update(maxMemoryReservedBytes=9*1024**3),lambda x:x['runtime'].update(prebuiltExtensionSha256='b'*64),lambda x:x['reference'].update(success=False),lambda x:x['v2Implementation'].update(spatialGpuChildSha256=gpu.HISTORICAL_V1_GPU_CHILD_SHA256),lambda x:x.pop('v2Implementation'),lambda x:x['gsplatIdentity'].update(sourceCommit='0'*40),lambda x:x['v2Probe']['operations'].update(gb10Visible=False)]:
            value=probe();fn(value)
            with self.assertRaises(protocol.Refusal):gpu.validate_probe(value,tool)
    def test_restarted_controller_retains_scope_hold_after_original_pid_exits(self):
        from test_service import Inventory,execute_request
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory),patch.object(threading.Thread,'start',lambda _:None):
            s=server.Service(d,'unused');req=execute_request();s.dispatch(req)
            row=s.records[req['attemptId']];row['gpuScope']={'unit':gpu.scope_name(req['attemptId']),'process':IDENTITY};row['process']=None;s.save(row)
            with patch.object(gpu,'scope_settled',lambda *_:False):
                restored=server.Service(d,'unused');self.assertEqual(restored.active,req['attemptId'])
                with self.assertRaisesRegex(protocol.Refusal,'Another attempt'):restored.dispatch(execute_request())
    def test_qualification_only_after_matching_success_manifest_and_exact_receipt_ack(self):
        from test_service import Inventory
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory),patch.object(gpu,'host_fingerprint',lambda:{'fixture':True}):
            s=server.Service(d,'unused');s.inventory.implementation='b'*64;s.inventory.gpu=types.SimpleNamespace(tool={'prebuiltExtension':{'sha256':'a'*64},'runtimeEntropy':gpu.entropy_dependency()},qualification=None,environment='c'*64,unchanged=lambda:None)
            manifest={'completion':'complete','analyzer':{'implementationSha256':'b'*64,'environmentSha256':'c'*64}}
            row={'attemptId':ATTEMPT,'leaseToken':'test_token_1234567890','status':'succeeded','manifest':manifest,'request':{'analyzer':{'id':'spatial-runtime-probe'}},'gpuProbe':probe(),'gpuHost':{'fixture':True}};s.records[ATTEMPT]=row
            request={'version':1,'action':'qualify','attemptId':ATTEMPT,'leaseToken':row['leaseToken'],'receiptSha256':'d'*64,'resultManifestSha256':protocol.digest(manifest)}
            self.assertTrue(s.dispatch(request)['qualified'])
            stored=json.loads((pathlib.Path(d)/'gpu-qualification.json').read_text())
            self.assertEqual(stored['receiptSha256'],'d'*64)
            self.assertEqual(stored['implementationSha256'],'b'*64)
            self.assertEqual(stored['environmentSha256'],'c'*64)
            self.assertEqual(stored['probe']['v2Implementation']['spatialGpuChildSha256'],gpu.V2_GPU_CHILD_SHA256)
            self.assertEqual(stored['probe']['gsplatIdentity']['sourceCommit'],gpu.GSPLAT_PIN_COMMIT)
            with self.assertRaises(protocol.Refusal):s.dispatch({**request,'receiptSha256':'e'*64})
            with self.assertRaises(protocol.Refusal):s.dispatch({**request,'resultManifestSha256':'f'*64})
            row['status']='failed'
            with self.assertRaises(protocol.Refusal):s.dispatch(request)
    def test_offline_profile_reader_preserves_cpu_and_refuses_gpu_downgrade(self):
        path=pathlib.Path(__file__).resolve().parents[2]/'scripts/verify-forensic-bundle.py';spec=importlib.util.spec_from_file_location('offline',path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
        cpu={'schema':'forensic-experiment/v1','analyzer':{'id':'container'},'resources':protocol.resources('container')};m.validate_execution_profile(cpu)
        material={'schema':'forensic-experiment/v2','analyzer':{'id':'spatial-runtime-probe'},'resources':LIMITS};m.validate_execution_profile(material)
        for fn in [lambda x:x.update(schema='forensic-experiment/v1'),lambda x:x['resources'].update(gpu=False),lambda x:x['resources']['gpuProfile'].update(maxTasks=1000)]:
            bad=copy.deepcopy(material);fn(bad)
            with self.assertRaises(ValueError):m.validate_execution_profile(bad)

if __name__=='__main__':unittest.main()
