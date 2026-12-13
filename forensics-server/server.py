#!/usr/bin/env python3
"""Private UDS service. Produces untrusted artifacts; never opens Cockpit's DB."""
import argparse,fcntl,json,os,pathlib,socket,socketserver,stat,struct,sys,threading,time
from protocol import MAX_REQUEST,MAX_RESPONSE,Refusal,canonical,request,digest
from runtime import Inventory,Runner,hash_file,process_identity,kill_exact,read_json
from analyzers import analyze

# Startup-only exceptions for the twelve independently sealed, terminal launches
# inventoried for #194/AC6 on 2026-10-24. Original source closures, admissions,
# receipt seals and status anchors were verified before these pins were frozen.
# These pins never participate in dispatch/new execution or grant qualification.
_HISTORICAL_TERMINAL_REPLAY = {
    "0ae3dd33-16f5-47c3-b303-6b90e51aacf5": {
        "environmentSha256": "c27a4281cfe9e0b05f121c7a1302b2c6fbc078e9b5844afe0e9315367bd89435",
        "executeSha256": "bfde860f16cd9815b6c66a0468be85c824a8493661375e6a5e648e60116c6d6f",
        "gpuScopeSha256": "98ff617ccb5b7a9bfef22cbb4719cdda1ebd386f4b222471007d31df73d8f9e0",
        "implementationSha256": "56f6ca5d6c8f7b9f7b145584ae045b9dd7437a5b62f4b5bda6afae9098476c7a",
        "manifestSha256": "c0c728113153f903e54df73f4f4e4e35179b1a7714f5882a7154952299cdffec",
        "specSha256": "4a40ba1f1383f3f0b837f4609c66b05c45875bd491f379bc2dd365b37b7928e4",
        "status": "failed"
    },
    "22a4d14c-a79e-44ca-954e-0889383c5ff6": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "4488696d25f955504ac192301f00ab4ff6d272bfa2d0273214f09449661fa2c0",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "15976daf208dfe39a7c538fa0a43aa618ff9ea9f46d99f805811c71aa35e330e",
        "manifestSha256": "1aff8ff0b6174a9c7f52e024dc0a5e720038e1525d681405ca26c162f0b7fe58",
        "specSha256": "2fe37c22f9a8be15d02b81c8542fb27a13cce6dd09d3498fd98990a488def290",
        "status": "succeeded"
    },
    "288512da-29c9-4479-885e-1aae15d46f6a": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "108c94326f2eff659b92479126a79b141d345522e3d5a1e1e047b861ea7d1f22",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "06a791eb94ffa7fc89d24822d339f5ab1c972a7f68f34ddd99b201d059677b28",
        "specSha256": "4e5ddb6089ea68b6305cb24e9f76fe88d6845a8fefc2b183eb87a861f919f6b7",
        "status": "succeeded"
    },
    "4ca6e82b-04f5-487b-b779-3cb9f05e2d0a": {
        "environmentSha256": "af84e6619b8bad67a50ba083a755ab6e5086058f11ed0bf38d64ee874c58e19b",
        "executeSha256": "f4722a44caa0ada6340433454848ab8a342eede10487ae842f07e0ad482c8be3",
        "gpuScopeSha256": "68578c75505078d0f4f16c8f0d39fbf2ac5761fb63c44ba77e65d31a0d8ea4b0",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "328ba82cec00b28f9a6143a72f4366a46bcd7d9183ccc5735de5336a0fc1f854",
        "specSha256": "2e875a1faec032988de95684ceac2b12f0145335aa11767949785201273c9a57",
        "status": "succeeded"
    },
    "4d66bec0-2244-4896-8675-672366332b65": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "8759bc3d5af102e4e34d669a65bcc9b1f35dc3ac7cdbe013f048b795ee165c1c",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "7d8f99ef12f58925c3556266919a6e86208d09a71e8c1b01337f260027082ccb",
        "specSha256": "7589b5032385bf95af0beafbd7270d7c558a5df8aa88e559a60568cf2f560b23",
        "status": "succeeded"
    },
    "5bf2fcb0-cce5-4291-8a20-91234141f520": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "825b960c49aa5054b3611b4cf152e3422e381c7758257469f6001e394d10ab11",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "f21f1b99001b52c2f13e9b45145d95b20a9fa389b7b9a0d17b10f5497860fb4d",
        "manifestSha256": "a72d01ff58e74ffb67eadb18948d564407ed67befb601809b70fa79d83c6b7d5",
        "specSha256": "65357a88a18cc06ecb9a58e219f1b91e85c5a35e35ef5918a578371639215bef",
        "status": "succeeded"
    },
    "9d8a0f77-224e-4797-b829-79aaf13f7cae": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "ae10737b4aff28219db9f90b0599493e92064a171fe2358ef299585166c3cdfa",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "85ddcb74dc3f24d2028d8db744838ef3ebba95795a2243e857a61c7b73c6e593",
        "specSha256": "4eb63d727af04a2d361194599c665f29cbf620e5542ba585830ae87349d5f3ae",
        "status": "succeeded"
    },
    "9f6034a5-a63b-4b0d-bacc-08de51de06e5": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "d3d47c35b76684ccd1f557699a702252a6794291ab89d17274b8341c33bf43de",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "81a207ed9e354b2760e3b9c52fd107838a8682c70b1235159f1087fe71fe0c38",
        "specSha256": "dad503e229ea3cd99945832fdb631adadef3eb9995fdb414084c0ad98c0ace1a",
        "status": "succeeded"
    },
    "a569a3ee-1b0a-43b9-af01-44b96446e846": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "049b448aad44a932962963f2957ebcc09e1dbc10ee450305c52486da7e76b62f",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "2d2df155897be00ed33a10fe2dcd99d21238fdea46045ae0aa8393ac8661c5b1",
        "specSha256": "2eb2b056f7d0133e019ee93c5c9f9b285db11d7e3ae743953c4fafe47ab9c7aa",
        "status": "succeeded"
    },
    "b029ef02-1402-461b-87f0-6a9b1f4e3673": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "9ddff56ab1d17cd58407210f75201442ea69e9f55d5f7d60598e8d919da980c4",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "56f6ca5d6c8f7b9f7b145584ae045b9dd7437a5b62f4b5bda6afae9098476c7a",
        "manifestSha256": "7a0894e0a68b71d54a5a74c78d1f82f74bcf4610a8d959f8a362f9ec520c8317",
        "specSha256": "1b573ec53060139731fcd32a01ad84134fb95b66926b0a600fac7b21d94934a0",
        "status": "succeeded"
    },
    "c359a7dc-9451-4313-b32c-4e06b422ad71": {
        "environmentSha256": "1aa4dc7a6fe63ce53ca854eaa709e9361cd4caa68983ae77ad7b3d4d43052e5c",
        "executeSha256": "e24fde85daf3276e4da27d2131d41255c8040c3c8c3fe1a55edd5c224a3399f4",
        "gpuScopeSha256": "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b",
        "implementationSha256": "60e1049b04b460cf6c22675a1e74418936e467d107f3480e62a54ab112dbd686",
        "manifestSha256": "c942a0a035487b13d5703465d8e18ed7f90fdca2d856d3a6020db82aa6250c7c",
        "specSha256": "435efe7d29f5fee1c8f82e10e5e52f3e671df1f95d1a73fa9247cff8814cfcae",
        "status": "succeeded"
    },
    "f033c310-7159-4dfd-9a11-e65cc1ac81e2": {
        "environmentSha256": "467c2655ad6b22d98d8e958c34e8798127a420913a4350863ffb1032b91a066f",
        "executeSha256": "c23788de55b3a4c2e87b890f6bf2e0e5d0d76eca978bdd659fcfb1ce5360003d",
        "gpuScopeSha256": "d7c78ce232892d1100944a8231e5f08ac5e520c34a9d7733a8a0171646919dc1",
        "implementationSha256": "15976daf208dfe39a7c538fa0a43aa618ff9ea9f46d99f805811c71aa35e330e",
        "manifestSha256": "55facad01758f481300068cbf8417dbba77c303729d28af9ab70e80bd7bccae6",
        "specSha256": "9a66385c26d1d35103c158fa0f866e1bb92060ae2dcfcba50c490de456282903",
        "status": "failed"
    }
}

def validate_saved_request(row,execution_settled):
    """Read preserved launches without lending an obsolete contract to dispatch."""
    pinned=_HISTORICAL_TERMINAL_REPLAY.get(row['attemptId'])
    saved=row.get('request')
    if not saved:
        if pinned is not None:raise Refusal('historical-replay-refused','Pinned historical request is missing')
        return
    if (digest(saved)!=row['executeSha256'] or saved['attemptId']!=row['attemptId']
            or saved['leaseToken']!=row['leaseToken'] or saved['specSha256']!=row['specSha256']):
        raise RuntimeError('State launch identity differs')
    from protocol import saved_request
    try:saved_request(saved)
    except Refusal:
        if pinned is None:raise
    else:
        if pinned is None:return
    # Even a rewrite that happens to satisfy today's contract must match the
    # independent original pins. Co-located request/manifest hashes are insufficient.
    manifest=row.get('manifest')
    actual={'executeSha256':digest(saved),'specSha256':row['specSha256'],
            'manifestSha256':digest(manifest),
            'implementationSha256':saved['analyzer']['implementationSha256'],
            'environmentSha256':saved['analyzer']['environmentSha256'],
            'status':row['status'],'gpuScopeSha256':digest(row.get('gpuScope'))}
    if actual!=pinned or row['status'] not in ('succeeded','failed'):
        raise Refusal('historical-replay-refused','Historical launch differs from independent sealed identity')
    if (row.get('process') is not None
            or any(key in row for key in ('cancelRequested','cancelTombstone','recoveryReason'))):
        raise Refusal('historical-replay-refused','Historical execution retains process or recovery state')
    expected_completion='complete' if row['status']=='succeeded' else 'failed'
    if manifest.get('completion')!=expected_completion:
        raise Refusal('historical-replay-refused','Historical result disposition differs')
    if saved['resources']['gpu']:
        scope=row.get('gpuScope')
        if (not scope or scope.get('phase')!='settled'
                or scope!=manifest.get('execution',{}).get('isolationProof')):
            raise Refusal('historical-replay-refused','Historical GPU scope differs or is unsettled')
    elif 'gpuScope' in row:
        raise Refusal('historical-replay-refused','Historical CPU launch gained a GPU scope')
    if not execution_settled(row):
        raise Refusal('historical-replay-refused','Historical execution is not settled')

def atomic(path,value):
    data=canonical(value).encode();temporary=path.with_suffix('.receiving')
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600)
    try:
        remaining=memoryview(data)
        while remaining:remaining=remaining[os.write(fd,remaining):]
        os.fsync(fd)
    finally:os.close(fd)
    os.replace(temporary,path)
    directory=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(directory)
    finally:os.close(directory)

def secure_root(path):
    p=pathlib.Path(path).absolute()
    for component in [p,*p.parents]:
        if component.exists() and component.is_symlink():raise RuntimeError('Service root contains a symlink')
    p.mkdir(mode=0o700,parents=True,exist_ok=True)
    if p.stat().st_uid!=os.getuid() or p.stat().st_mode&0o077:raise RuntimeError('Service root must be private and owned by service user')
    return p

class Service:
    def __init__(self,root,capsule,runtime_root=None):
        self.runtime_root=secure_root(runtime_root) if runtime_root is not None else None
        self.root=secure_root(root);self.state=secure_root(self.root/'service-state');self.inventory=Inventory(capsule)
        qualification_path=self.root/'gpu-qualification.json'
        if qualification_path.exists() and hasattr(self.inventory,'gpu'):
            try:self.inventory.gpu.qualification=read_json(qualification_path)
            except (OSError,ValueError,Refusal):self.inventory.gpu.qualification=None
        scene_path=self.root/'scene-execution-admission.json'
        if scene_path.exists() and hasattr(self.inventory,'gpu'):
            try:self.inventory.gpu.scene_admission=read_json(scene_path)
            except (OSError,ValueError,Refusal):self.inventory.gpu.scene_admission=None
        research_path=self.root/'research-scene-admission.json'
        if research_path.exists() and hasattr(self.inventory,'gpu'):
            try:self.inventory.gpu.research_admission=read_json(research_path)
            except (OSError,ValueError,Refusal):self.inventory.gpu.research_admission=None
        reconstruction_path=self.root/'reconstruction-admission.json'
        if reconstruction_path.exists() and hasattr(self.inventory,'gpu'):
            try:self.inventory.gpu.reconstruction_admission=read_json(reconstruction_path)
            except (OSError,ValueError,Refusal):self.inventory.gpu.reconstruction_admission=None
        learned_path=self.root/'learned-geometry-admission.json'
        if learned_path.exists() and getattr(self.inventory,'learned',None) is not None:
            try:self.inventory.learned.admission=read_json(learned_path)
            except (OSError,ValueError,Refusal):self.inventory.learned.admission=None
        from authority_store import AdmissionStore
        self.admission_store=AdmissionStore(self.root)
        if hasattr(self.inventory,'gpu'):
            self.inventory.gpu.d1c_admission=self.admission_store.select(self.inventory.gpu,getattr(self.inventory,'implementation',None))
        self.lock=threading.RLock();self.records={};self.active=None;self.cancellations={}
        for path in self.state.glob('*.json'):
            row=read_json(path)
            request({'version':1,'action':'status','attemptId':row['attemptId'],'leaseToken':row['leaseToken']})
            if path.name!=row['attemptId']+'.json':raise RuntimeError('State filename differs from recorded attempt')
            validate_saved_request(row,self.execution_settled)
            self.admission_store.verify_row(row)
            self.records[row['attemptId']]=row
            if row['status'] in ('launching','running','unknown'):
                # Startup recovery never repeats a launch. A matching live parser retains the hold.
                row['status']='unknown';row['recoveryReason']='Service restarted; explicit status/cancel required'
                if not self.execution_settled(row):self.active=row['attemptId']
                atomic(path,row)
    def save(self,row):atomic(self.state/(row['attemptId']+'.json'),row)
    def execution_settled(self,row):
        if row.get('gpuScope',{}).get('phase')=='process-unresolved':return False
        if row.get('process') and process_identity(row['process']['pid'])==row['process']:return False
        if row.get('gpuScope'):
            from spatial_gpu_runtime import scope_settled
            try:return scope_settled(row['gpuScope'],process_identity)
            except Exception:return False
        return True
    def public(self,row):
        self.admission_store.verify_row(row)
        result={k:row.get(k) for k in ('attemptId','leaseToken','specSha256','status','manifest')}
        if row.get('status') in ('launching','running') and (row.get('request') or {}).get('analyzer',{}).get('id')=='gaussian-reconstruction':
            # Read-only tail of the child's fsynced observation stream; never a control input.
            from reconstruction_job import progress
            result['progress']=progress(self.root/'scratch'/row['attemptId']/'outputs')
        if row.get('status') in ('launching','running') and (row.get('request') or {}).get('analyzer',{}).get('id')=='learned-geometry':
            from learned_geometry_job import progress as learned_progress
            result['progress']=learned_progress(self.root/'scratch'/row['attemptId']/'outputs')
        return result
    def dispatch(self,value):
        research=None
        if isinstance(value,dict) and value.get('action')=='research-synthetic-splat':
            # Research only (research_synthetic_views.py): the governed reconstruction execute it wraps, plus where its
            # synthetic bundle is staged from. Off unless the service root holds its switch; absent module, no action.
            try:import research_synthetic_views
            except ImportError:raise Refusal('invalid-request','Unsupported action') from None
            value,research=research_synthetic_views.request(value,self.root)
        r=request(value)
        with self.lock:
            if hasattr(self.inventory,'gpu'):
                self.inventory.gpu.d1c_admission=self.admission_store.select(self.inventory.gpu,getattr(self.inventory,'implementation',None))
            if r['action']=='registry':return self.inventory.registry()
            if r['action']=='admit-research-scene':
                if self.active:raise Refusal('service-busy','Research admission requires an idle canonical service')
                from research_scene import admission_document
                from spatial_gpu_runtime import host_fingerprint
                self.inventory.unchanged()
                if self.inventory.reason is not None:raise Refusal('research-admission-refused','Canonical isolation inventory is unavailable')
                value=admission_document(self.inventory.gpu,self.inventory.implementation,host_fingerprint())
                path=self.root/'research-scene-admission.json'
                if path.exists() and read_json(path)!=value:
                    raise Refusal('research-admission-refused','Existing research admission differs; replacement requires a separate reviewed action')
                if not path.exists():atomic(path,value)
                self.inventory.gpu.research_admission=value
                return {'researchSceneAdmitted':True,'scientificQualification':False,'admission':value}
            if r['action']=='admit-reconstruction':
                if self.active:raise Refusal('service-busy','Reconstruction admission requires an idle canonical service')
                from reconstruction_job import admission_document,admission_valid
                from spatial_gpu_runtime import host_fingerprint
                self.inventory.unchanged()
                if self.inventory.reason is not None:raise Refusal('reconstruction-admission-refused','Canonical isolation inventory is unavailable')
                host=host_fingerprint()
                value=admission_document(self.inventory.gpu,self.inventory.implementation,host)
                if value['registrySha256']!=r['registrySha256']:raise Refusal('reconstruction-admission-refused','Requested configuration registry differs from the installed one')
                path=self.root/'reconstruction-admission.json'
                if path.exists():
                    old=read_json(path)
                    if old!=value:
                        # A still-valid admission is never replaced; a stale one (another implementation or capsule) is kept as history.
                        if admission_valid(self.inventory.gpu,self.inventory.implementation,host):raise Refusal('reconstruction-admission-refused','A different valid admission exists')
                        atomic(self.root/('reconstruction-admission-superseded-'+str(old.get('implementationSha256'))[:16]+'.json'),old)
                        atomic(path,value)
                else:atomic(path,value)
                self.inventory.gpu.reconstruction_admission=value
                return {'reconstructionAdmitted':True,'scientificQualification':False,'admission':value}
            if r['action']=='admit-learned-geometry':
                if self.active:raise Refusal('service-busy','Learned-geometry admission requires an idle canonical service')
                from learned_geometry_job import admission_document as learned_document,admission_valid as learned_valid
                from spatial_gpu_runtime import host_fingerprint
                self.inventory.unchanged()
                if self.inventory.reason is not None:raise Refusal('learned-geometry-admission-refused','Canonical isolation inventory is unavailable')
                host=host_fingerprint();learned=getattr(self.inventory,'learned',None)
                value=learned_document(self.inventory.gpu,learned,self.inventory.implementation,host)
                if value['registrySha256']!=r['registrySha256']:raise Refusal('learned-geometry-admission-refused','Requested configuration registry differs from the installed one')
                path=self.root/'learned-geometry-admission.json'
                if path.exists():
                    old=read_json(path)
                    if old!=value:
                        # A still-valid admission is never replaced; a stale one (another implementation or capsule) is kept as history.
                        if learned_valid(self.inventory.gpu,learned,self.inventory.implementation,host):raise Refusal('learned-geometry-admission-refused','A different valid admission exists')
                        atomic(self.root/('learned-geometry-admission-superseded-'+str(old.get('implementationSha256'))[:16]+'.json'),old)
                        atomic(path,value)
                else:atomic(path,value)
                learned.admission=value
                return {'learnedGeometryAdmitted':True,'scientificQualification':False,'admission':value}
            old=self.records.get(r['attemptId'])
            if old and old['leaseToken']!=r['leaseToken']:raise Refusal('lease-mismatch','Attempt token does not match immutable launch owner')
            if r['action']=='qualify':
                if not old or old['status']!='succeeded' or old.get('request',{}).get('analyzer',{}).get('id')!='spatial-runtime-probe':raise Refusal('qualification-refused','Only the same successful governed runtime probe can qualify')
                if old.get('gpuProbe',{}).get('purpose')=='spatial-d1c-gate/v1':
                    from spatial_d1c_admission import admit
                    from spatial_gpu_runtime import host_fingerprint
                    self.inventory.unchanged()
                    try:value=admit(self.inventory.gpu,self.inventory.implementation,self.records,old,r,self.execution_settled,host_fingerprint())
                    except ValueError as exc:raise Refusal('d1c-admission-refused',str(exc)) from exc
                    current=getattr(self.inventory.gpu,'d1c_admission',None)
                    if current is not None and current!=value:raise Refusal('d1c-admission-refused','Existing D1c admission differs')
                    for historical in self.records.values():self.admission_store.verify_row(historical)
                    self.admission_store.append(value);self.inventory.gpu.d1c_admission=value
                    return {'qualified':False,'d1cExecutionAdmitted':True,'admission':value}
                if old.get('gpuProbe',{}).get('purpose')=='gsplat-bootstrap/v1' and (self.inventory.gpu.tool or {}).get('sceneCompatibility'):
                    from spatial_scene_admission import admit
                    from spatial_gpu_runtime import host_fingerprint
                    self.inventory.unchanged()
                    value=admit(self.inventory.gpu,self.inventory.implementation,old,r,self.execution_settled(old),host_fingerprint())
                    current=getattr(self.inventory.gpu,'scene_admission',None)
                    if current is not None and current!=value:raise Refusal('scene-admission-refused','Existing source-bound admission differs')
                    if current is None:atomic(self.root/'scene-execution-admission.json',value)
                    from authority_store import sync_directory
                    sync_directory(self.root)
                    self.inventory.gpu.scene_admission=value
                    return {'qualified':False,'sceneExecutionAdmitted':True,'admission':value}
                if old.get('gpuProbe',{}).get('purpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1'):raise Refusal('qualification-refused','Limited bootstrap evidence does not qualify spatial execution')
                manifest=old.get('manifest')
                if not manifest or digest(manifest)!=r['resultManifestSha256'] or manifest['completion']!='complete' or not self.execution_settled(old):raise Refusal('qualification-refused','Probe bytes or GPU settlement differ')
                proof=old.get('gpuProbe')
                from spatial_gpu_runtime import validate_probe,host_fingerprint
                validate_probe(proof,self.inventory.gpu.tool)
                self.inventory.gpu.unchanged()
                if manifest['analyzer']['implementationSha256']!=self.inventory.implementation or manifest['analyzer']['environmentSha256']!=self.inventory.gpu.environment or old.get('gpuHost')!=host_fingerprint():raise Refusal('qualification-refused','Probe belongs to another runtime, driver or device identity')
                from protocol import GPU_PROFILE
                value={'schema':'forensic-gpu-qualification/v1','attemptId':r['attemptId'],'receiptSha256':r['receiptSha256'],'resultManifestSha256':r['resultManifestSha256'],'implementationSha256':manifest['analyzer']['implementationSha256'],'environmentSha256':manifest['analyzer']['environmentSha256'],'profile':GPU_PROFILE,'host':host_fingerprint(),'probe':proof}
                current=getattr(self.inventory.gpu,'qualification',None)
                if current and current.get('attemptId')==r['attemptId'] and current!=value:raise Refusal('qualification-refused','Existing qualification receipt identity differs')
                self.inventory.unchanged();atomic(self.root/'gpu-qualification.json',value);self.inventory.gpu.qualification=value
                return {'qualified':True,'attemptId':r['attemptId'],'receiptSha256':r['receiptSha256'],'resultManifestSha256':r['resultManifestSha256']}
            if r['action']=='status':
                return self.public(old) if old else {'attemptId':r['attemptId'],'leaseToken':r['leaseToken'],'specSha256':None,'status':'unknown','manifest':None}
            if r['action']=='cancel':
                if old is None:
                    old={'attemptId':r['attemptId'],'leaseToken':r['leaseToken'],'specSha256':None,'status':'cancelled','manifest':None,'process':None,'cancelTombstone':True}
                    self.records[r['attemptId']]=old;self.save(old);return self.public(old)
                if old['status'] in ('succeeded','failed','cancelled'):return self.public(old)
                if r['attemptId'] in self.cancellations:self.cancellations[r['attemptId']].set()
                elif not self.execution_settled(old):
                    if old.get('gpuScope'):
                        from spatial_gpu_runtime import stop_scope
                        stop_scope(old['gpuScope'])
                    kill_exact(old.get('process'))
                    # Do not claim terminal until the exact process has disappeared.
                    old['cancelRequested']=True;self.save(old)
                    threading.Thread(target=self.finish_recovered_cancel,args=(old,),daemon=True).start()
                    return self.public(old)
                else:
                    old['status']='cancelled';old['process']=None;old['cancelRequested']=True;self.save(old)
                    if self.active==r['attemptId']:self.active=None
                return self.public(old)
            if old:
                if old.get('executeSha256')!=digest(r) or old.get('research')!=research:raise Refusal('attempt-conflict','Attempt already has different immutable launch facts or cancellation tombstone')
                return self.public(old)
            if self.active:raise Refusal('service-busy','Another attempt owns this forensic service; no parallel analyzer')
            current=next(x for x in self.inventory.registry()['analyzers'] if x['id']==r['analyzer']['id'])
            if not current['available']:raise Refusal('analyzer-unavailable',current['reason'])
            for key in ('id','version','implementationSha256','environmentSha256'):
                if r['analyzer'][key]!=current[key]:raise Refusal('revision-mismatch','Analyzer capsule differs from frozen experiment')
            self.inventory.unchanged()
            d1c_context=None
            if r['analyzer']['id']=='research-scene-render':
                from spatial_gpu_runtime import host_fingerprint
                if not self.inventory.gpu.research_admitted(self.inventory.implementation):
                    raise Refusal('research-admission-refused','Research renderer requires its own exact enabled admission')
            if r['analyzer']['id']=='gaussian-reconstruction':
                from reconstruction_job import admission_valid as reconstruction_admitted
                from spatial_gpu_runtime import host_fingerprint
                if not reconstruction_admitted(self.inventory.gpu,self.inventory.implementation,host_fingerprint()):
                    raise Refusal('reconstruction-admission-refused','Reconstruction requires its own service-constructed admission')
            if r['analyzer']['id']=='learned-geometry':
                from learned_geometry_job import admitted as learned_admitted
                if not learned_admitted(self.inventory):
                    raise Refusal('learned-geometry-admission-refused','Learned geometry requires its own service-constructed admission')
            if r['resources']['gpu'] and r['analyzer']['id'] not in ('research-scene-render','gaussian-reconstruction','learned-geometry') and (self.inventory.gpu.tool or {}).get('probePurpose') in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
                from spatial_d1c_admission import assert_request
                from spatial_d1c_probe import read_scope,selection
                from spatial_gpu_runtime import host_fingerprint
                try:
                    assert_request(self.inventory.gpu,self.inventory.implementation,r,self.records,host_fingerprint())
                    d1c_context={'d1cDescriptor':self.inventory.gpu.tool['d1c'],'d1cScope':read_scope(self.inventory.gpu.tool['d1c'])}
                    if r['analyzer']['id']=='spatial-runtime-probe':d1c_context['d1cSelection']=selection(self.inventory.gpu.tool,r['inputs'][0]['sha256'])
                    else:d1c_context['d1cAdmission']=self.inventory.gpu.d1c_admission
                    d1c_context=json.loads(canonical(d1c_context))
                except ValueError as exc:raise Refusal('d1c-scope-refused',str(exc)) from exc
            row={'attemptId':r['attemptId'],'leaseToken':r['leaseToken'],'specSha256':r['specSha256'],'status':'launching','manifest':None,'process':None,'executeSha256':digest(r),'request':r,'launchedAt':time.time()}
            if research is not None:row['research']=research
            if d1c_context is not None:
                row['d1cContext']=d1c_context
                if 'd1cAdmission' in d1c_context:
                    row['authorityGeneration']=self.admission_store.binding(d1c_context['d1cAdmission'],d1c_context['d1cDescriptor']['phase'],
                        r['analyzer']['implementationSha256'],r['analyzer']['environmentSha256'],d1c_context['d1cDescriptor'])
            self.save(row);self.records[r['attemptId']]=row;self.active=r['attemptId'];cancel=threading.Event();self.cancellations[r['attemptId']]=cancel
            threading.Thread(target=self.execute,args=(row,cancel),daemon=True,name='forensic-attempt').start()
            return self.public(row)
    def finish_recovered_cancel(self,row):
        deadline=time.monotonic()+5
        while not self.execution_settled(row) and time.monotonic()<deadline:time.sleep(0.05)
        with self.lock:
            if not self.execution_settled(row):return
            row['status']='cancelled';row['process']=None;self.save(row)
            if self.active==row['attemptId']:self.active=None
    def execute(self,row,cancel):
        req=row['request'];output=self.root/'scratch'/row['attemptId']/'outputs';runner=None;findings=[];limitations=[];error=None;started=time.monotonic()
        def budget():
            if cancel.is_set():raise Refusal('cancelled','Attempt cancelled')
            if time.monotonic()-started>req['resources']['timeoutSeconds']:raise Refusal('timeout','Attempt wall-clock budget exhausted')
        def checkpoint(identity):
            with self.lock:
                row['process']=identity;row['status']='running';self.save(row)
        def scope_checkpoint(scope):
            with self.lock:
                row['gpuScope']=scope;self.save(row)
        try:
            self.admission_store.verify_row(row)
            if req['resources']['gpu']:
                from spatial_gpu_runtime import host_fingerprint
                row['gpuHost']=host_fingerprint();self.save(row)
            sources=[]
            for item in req['inputs']:
                source=self.root/item.get('storage','originals')/item['sha256'][:2]/item['sha256']
                for p in (source,source.parent,source.parent.parent):
                    if p.is_symlink():raise Refusal('input-refused','Evidence object path contains a symlink')
                if hash_file(source,1073741824,budget)!=(item['sha256'],item['byteLength']):raise Refusal('input-identity-mismatch','Input bytes no longer match sealed identity')
                sources.append(str(source))
            runner=Runner(self.inventory,req,output,cancel,checkpoint)
            runner.started=started;runner.input_paths=sources;runner.scope_checkpoint=scope_checkpoint;runner.candidate_state_root=self.runtime_root
            if row.get('research') is not None:
                from research_synthetic_views import stage,STAGING_DIR
                runner.synthetic_staging=stage(row['research'],req['parameters'],output.parent/STAGING_DIR,self.root,budget)
            if req['analyzer']['id']=='spatial-runtime-probe':
                d1=self.inventory.gpu.tool.get('probePurpose')=='spatial-d1-oracle/v1'
                d1b=self.inventory.gpu.tool.get('probePurpose')=='spatial-d1b-oracle/v1'
                d1c=self.inventory.gpu.tool.get('probePurpose')=='spatial-d1c-gate/v1'
                runner.run('spatial_gpu_probe',['--capsule',os.environ['FORENSICS_SPATIAL_CAPSULE'],'--output',str(output/'gpu-probe.json')],sources[0],
                           outputs=('gpu-probe.json','d1c-gate.json','d1c-gate-0.npz','d1c-gate-1.npz') if d1c else ('gpu-probe.json','d1b-oracle.json','d1b-tensors.npz') if d1b else ('gpu-probe.json','d1-oracle.json','d1-tensors.npz') if d1 else ('gpu-probe.json','rlimit-witness.bin'),
                           max_file_bytes=32*1024**2)
                proof=read_json(output/'gpu-probe.json')
                from spatial_gpu_runtime import validate_probe,validate_entropy_proof
                if self.inventory.gpu.tool.get('probePurpose')=='cuda-bootstrap/v1':
                    from spatial_cuda_probe import validate
                    validate(proof,self.inventory.gpu.tool,validate_entropy_proof)
                elif self.inventory.gpu.tool.get('probePurpose')=='gsplat-bootstrap/v1':
                    from spatial_gsplat_probe import validate
                    validate(proof,self.inventory.gpu.tool)
                elif d1:
                    from spatial_d1_probe import validate,output_record,OUTPUTS
                    validate(proof,self.inventory.gpu.tool)
                    if proof['d1']['outputs']!=[output_record(output/name) for name in OUTPUTS]:raise Refusal('d1-output-refused','D1 retained output bytes differ from proof')
                elif d1c:
                    from spatial_d1c_probe import validate,output_record,OUTPUTS
                    validate(proof,self.inventory.gpu.tool)
                    if proof['d1c']['outputs']!=[output_record(output/name) for name in OUTPUTS]:raise Refusal('d1c-output-refused','D1c retained bytes differ from proof')
                elif d1b:
                    from spatial_d1b_probe import validate,output_record,OUTPUTS
                    validate(proof,self.inventory.gpu.tool)
                    if proof['d1b']['outputs']!=[output_record(output/name) for name in OUTPUTS]:raise Refusal('d1b-output-refused','D1b retained output bytes differ from proof')
                else:validate_probe(proof,self.inventory.gpu.tool)
                row['gpuProbe']=proof
                limitations=proof['limitations'] if proof.get('purpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else ['GPU profile qualification is not a media finding or a general memory guarantee.','Kernel host-memory bound and observed CUDA allocation budget are different protections.']
            else:findings,limitations=analyze(runner,sources[0] if sources else None)
            for item,source in zip(req['inputs'],sources):
                if hash_file(source,1073741824,budget)!=(item['sha256'],item['byteLength']):raise Refusal('input-changed','Input identity changed during analysis')
            if getattr(runner,'synthetic_staging',None) is not None:runner.synthetic_staging.verify()
            self.inventory.unchanged()
            if req['resources']['gpu'] and row['gpuHost']!=host_fingerprint():raise Refusal('gpu-runtime-drift','GPU host identity changed during execution')
        except Exception as exc:
            error={'code':exc.code if isinstance(exc,Refusal) else 'analyzer-failed','message':str(exc)[:2000]}
            limitations.append('Analysis failed: '+error['code']+'; no complete result is asserted.')
        finally:
            with self.lock:
                if not self.execution_settled(row):
                    row['status']='unknown';row['recoveryReason']='Parser or GPU scope/context settlement is unresolved';self.save(row);return
                outputs=[]
                if runner:
                    try:outputs=runner.outputs()
                    except Exception as exc:error={'code':'output-refused','message':str(exc)[:2000]}
                scene_execution={}
                if req['analyzer']['id']=='research-scene-render':
                    scene_execution={'workloadPurpose':'spatial-workload/v1','gsplatIdentity':self.inventory.gpu.tool['gsplatIdentity'],
                                     'researchSceneAdmission':self.inventory.gpu.research_admission}
                if req['analyzer']['id']=='gaussian-reconstruction':
                    scene_execution={'workloadPurpose':'spatial-workload/v1','gsplatIdentity':(self.inventory.gpu.tool or {}).get('gsplatIdentity'),
                                     'reconstructionAdmission':getattr(self.inventory.gpu,'reconstruction_admission',None)}
                if req['analyzer']['id']=='learned-geometry':
                    learned=getattr(self.inventory,'learned',None)
                    scene_execution={'workloadPurpose':'spatial-workload/v1','da3Identity':((learned.tool if learned else None) or {}).get('da3Identity'),
                                     'learnedGeometryAdmission':getattr(learned,'admission',None)}
                if req['analyzer']['id'] in ('gaussian-train','spatial-render') and runner and getattr(runner,'candidate_runtime',None):
                    scene_execution={'workloadPurpose':'spatial-workload/v1','gsplatIdentity':self.inventory.gpu.tool['gsplatIdentity']}
                    # One execution, one admission contract: the frozen D1c row
                    # selects its authority; historical inventory is no fallback.
                    if row.get('d1cContext') is None:scene_execution['sceneExecutionAdmission']=self.inventory.gpu.scene_admission
                if row.get('d1cContext') is not None:scene_execution.update(row['d1cContext'])
                self.admission_store.verify_row(row)
                row['manifest']={'schema':'forensics-result/v1','attemptId':row['attemptId'],'specSha256':row['specSha256'],'analyzer':req['analyzer'],'inputs':req['inputs'],'outputs':outputs,'findings':findings if not error else [],'limitations':limitations,'execution':{'startedAt':row['launchedAt'],'finishedAt':time.time(),'isolation':'landlock-seccomp-gpu-sibling/v1' if req['resources']['gpu'] else 'landlock-seccomp-cgroup/v1','isolationProof':row.get('gpuScope') if req['resources']['gpu'] else getattr(self.inventory,'isolation_proof',None),**({'gpuHost':row.get('gpuHost'),'runtimeEntropy':(self.inventory.gpu.tool or {}).get('runtimeEntropy'),**({'probePurpose':self.inventory.gpu.tool['probePurpose'],**({'gsplatIdentity':self.inventory.gpu.tool['gsplatIdentity'],'gsplatReferenceProbeSha256':self.inventory.gpu.tool['referenceProbe']['sha256']} if self.inventory.gpu.tool['probePurpose'] in ('gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else {})} if req['analyzer']['id']=='spatial-runtime-probe' and (self.inventory.gpu.tool or {}).get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else {})} if req['resources']['gpu'] else {}),**({'d1Descriptor':self.inventory.gpu.tool['d1']} if req['analyzer']['id']=='spatial-runtime-probe' and (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-d1-oracle/v1' else {}),**({'d1bDescriptor':self.inventory.gpu.tool['d1b']} if req['analyzer']['id']=='spatial-runtime-probe' and (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-d1b-oracle/v1' else {}),**scene_execution,'network':'private-netns-local-unix-only' if runner and getattr(runner,'candidate_runtime',None) else 'denied',**({'candidateRuntime':runner.candidate_runtime} if runner and getattr(runner,'candidate_runtime',None) else {}),'commands':runner.commands if runner else [],'error':error,'resources':req['resources']},'completion':'failed' if error else 'complete'}
                # A late cancellation flag cannot rewrite an already-decided result.
                # Actual cancellation is the explicit error recorded by execution.
                row['status']='cancelled' if error and error['code']=='cancelled' else 'failed' if error else 'succeeded';row['process']=None;self.save(row);self.active=None;self.cancellations.pop(row['attemptId'],None)

class Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads=True
    def __init__(self,path,service):
        self.service=service;self.connections=threading.BoundedSemaphore(8);super().__init__(path,Handler)
class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        if not self.server.connections.acquire(blocking=False):return
        try:
            self.request.settimeout(5)
            _pid,uid,_gid=struct.unpack('3i',self.request.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            if uid!=os.getuid():raise Refusal('peer-refused','Cockpit service UID required')
            data=b''
            while b'\n' not in data:
                block=self.request.recv(min(8192,MAX_REQUEST+1-len(data)))
                if not block:break
                data+=block
                if len(data)>MAX_REQUEST:raise Refusal('request-limit','Request exceeds256KiB')
            if not data.endswith(b'\n') or data.count(b'\n')!=1:raise Refusal('invalid-request','One newline-terminated JSON request required')
            value=json.loads(data.decode('utf-8',errors='strict'));result=self.server.service.dispatch(value)
            reply={'version':1,'ok':True,'result':result}
        except Exception as exc:reply={'version':1,'ok':False,'error':{'code':exc.code if isinstance(exc,Refusal) else 'service-error','message':str(exc)[:2000]}}
        finally:
            try:
                encoded=canonical(reply).encode()+b'\n'
                if len(encoded)>MAX_RESPONSE:encoded=b'{"version":1,"ok":false,"error":{"code":"response-limit","message":"Response exceeds8MiB"}}\n'
                self.request.sendall(encoded)
            except (OSError,UnboundLocalError):pass
            self.server.connections.release()

def controller_cpu_budget(*,cgroup_root=pathlib.Path('/sys/fs/cgroup'),proc_root=pathlib.Path('/proc'),pid=None,get_affinity=None):
    """Keep inherited sched affinity; bound controller bandwidth to one CPU.

    GPU children move to the verified sibling scope before their gate opens.
    CPU children keep their existing one-CPU sandbox. External narrow affinity
    is never reset here or by the GPU allocation resolver.
    """
    from spatial_gpu_runtime import proc_cgroup,_cpu_values
    pid=os.getpid() if pid is None else pid;get_affinity=os.sched_getaffinity if get_affinity is None else get_affinity
    cpus=_cpu_values(get_affinity(pid));group=proc_cgroup(pid,proc_root)
    if not group.endswith('/zb-forensics.service'):raise RuntimeError('Controller must be in its dedicated service cgroup')
    path=cgroup_root/group.lstrip('/')/'cpu.max'
    fields=path.read_text().strip().split()
    if len(fields)!=2 or any(not x.isdecimal() for x in fields) or int(fields[0])<1 or int(fields[0])!=int(fields[1]):
        raise RuntimeError('Controller requires enforced aggregate CPUQuota=100%')
    if proc_cgroup(pid,proc_root)!=group or _cpu_values(get_affinity(pid))!=cpus:raise RuntimeError('Controller CPU allocation changed during startup')
    return {'schema':'forensic-controller-cpu/v1','cgroupVersion':2,'scopePath':group,'quotaMicroseconds':int(fields[0]),'periodMicroseconds':int(fields[1]),
            'inheritedCpus':cpus,'affinityChanged':False,'authority':'kernel-cpu.max-and-process-affinity','scope':'One CPU aggregate bandwidth; inherited scheduling mask is preserved, not a one-CPU affinity restriction.'}

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--root',required=True);parser.add_argument('--socket',required=True);parser.add_argument('--capsule',required=True);args=parser.parse_args()
    print(canonical({'controllerCpuBudget':controller_cpu_budget()}),flush=True)
    socket_path=pathlib.Path(args.socket).absolute();secure_root(socket_path.parent)
    lock=open(str(socket_path)+'.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    if socket_path.exists():
        if not stat.S_ISSOCK(socket_path.lstat().st_mode) or socket_path.lstat().st_uid!=os.getuid():raise RuntimeError('Refuse non-owned/non-socket path')
        socket_path.unlink()
    service=Service(args.root,args.capsule,runtime_root=socket_path.parent)
    with Server(str(socket_path),service) as server:
        socket_path.chmod(0o600);server.serve_forever(poll_interval=0.2)
if __name__=='__main__':main()
