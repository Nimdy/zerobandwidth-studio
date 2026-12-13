"""Private stdio handoff evidence and strict owner comparison. No work on import
except loading the two source-pinned pure/helper modules; no native policy call.
Pre-exec evidence is from trusted source, not an independently observed stop.
The existing final-image gate supplies the stable independent host FD witness.
"""
import copy
import errno
import hashlib
import importlib.util
import os
import pathlib
import re
import stat

HERE=pathlib.Path(__file__).resolve().parent

def _module(name):
    if '__candidate_import__' in globals():return __candidate_import__(name)
    spec=importlib.util.spec_from_file_location('_f5_'+name,HERE/(name+'.py'))
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod

H=_module('stdio_handoff')
C=_module('fd_manifest_contract')
ENVIRONMENT=copy.deepcopy(C.ENVIRONMENT)
CAPS=('CapEff','CapPrm','CapInh','CapAmb','CapBnd')
NAMES=('user','mnt','net','ipc','pid','pid_for_children')


def require(ok,message):
    if not ok:raise ValueError(message)


def read_status(pid='self'):
    return dict((k,v.strip()) for k,v in (line.split(':',1) for line in pathlib.Path('/proc/'+str(pid)+'/status').read_text().splitlines() if ':' in line))


def _fdinfo(pid,fd):
    raw=pathlib.Path('/proc/'+str(pid)+'/fdinfo/'+str(fd)).read_text();out={}
    for line in raw.splitlines():
        k,sep,v=line.partition(':')
        if k in ('flags','mnt_id','ino'):
            require(sep and k not in out,'duplicate fdinfo field');v=v.strip()
            require(re.fullmatch('[0-7]+' if k=='flags' else '[0-9]+',v),'bad fdinfo scalar')
            out[k]=int(v,8 if k=='flags' else 10)
    require(set(out)=={'flags','mnt_id','ino'},'missing fdinfo field')
    return out


def host_fd_table(pid,control_reference):
    """The owner may identify ONLY its original dedicated socket as type5.
    No getsockopt on a foreign FD number; no arbitrary socket gets this label.
    """
    base=pathlib.Path('/proc')/str(pid)/'fd';names=os.listdir(base)
    require(len(names)<=128 and all(re.fullmatch('[0-9]+',n) for n in names),'unbounded or invalid host FD table')
    rows=[]
    for fd in sorted(int(n) for n in names):
        path=base/str(fd);s=os.stat(path);info=_fdinfo(pid,fd);target=os.readlink(path)
        require(info['ino']==s.st_ino,'host fdinfo/stat inode mismatch')
        socket_type=None
        if stat.S_ISSOCK(s.st_mode):
            require(control_reference['socketType']==5 and fd==control_reference['fd'] and
                    all(v==control_reference[k] for k,v in [('device',s.st_dev),('inode',s.st_ino),('mode',s.st_mode),('target',target),('mountId',info['mnt_id'])]),'unknown host socket descriptor')
            socket_type=control_reference['socketType']
        rows.append({'fd':fd,'device':s.st_dev,'inode':s.st_ino,'mode':s.st_mode,'mountId':info['mnt_id'],
                     'flags':info['flags'],'inheritable':not bool(info['flags']&os.O_CLOEXEC),'target':target,
                     'rdevMajor':os.major(s.st_rdev),'rdevMinor':os.minor(s.st_rdev),'socketType':socket_type})
    return rows


def fd_record(fd):
    return H.record(fd)  # Includes the original safety-critical fstat.


def top_cover(rows,path):
    covers=[r for r in rows if r['mountPoint']=='/' or path==r['mountPoint'] or path.startswith(r['mountPoint'].rstrip('/')+'/')]
    require(covers,'no mount cover');depth=max(len(r['mountPoint']) for r in covers)
    candidates=[r for r in covers if len(r['mountPoint'])==depth]
    if len(candidates)==1:return candidates[0]
    by_id={r['mountId']:r for r in candidates}
    leaves=[r for r in candidates if not any(q['parentId']==r['mountId'] for q in candidates)]
    require(len(leaves)==1,'ambiguous stacked cover')
    current=leaves[0];seen=set()
    while current['mountId'] not in seen:
        seen.add(current['mountId'])
        if current['parentId'] not in by_id:break
        current=by_id[current['parentId']]
    require(seen==set(by_id),'disconnected stacked cover')
    return leaves[0]


def validate_stdio_config(config):
    s=config['stdio']
    C.closed(s,('origin','logPaths','ownerIdentity','controlReference','expectedCwd','expectedHostGroups','capBnd','proc'),'stdio config')
    C.closed(s['origin'],('schema','observer','phase','processHostPid','fdTable'),'origin')
    require(s['origin']['schema']=='f5-stdio-origin/v1','wrong origin schema')
    C.closed(s['logPaths'],('stdout','stderr'),'log paths')
    for p in s['logPaths'].values():C.absolute(p)
    require(s['logPaths']['stdout']!=s['logPaths']['stderr'],'duplicate log path')
    C.closed(s['ownerIdentity'],('hostPid','startTicks'),'owner identity')
    for v in s['ownerIdentity'].values():C.integer(v,1)
    C.closed(s['expectedCwd'],('path','device','inode'),'expected cwd')
    C.absolute(s['expectedCwd']['path']);C.integer(s['expectedCwd']['device']);C.integer(s['expectedCwd']['inode'],1)
    groups=s['expectedHostGroups'];require(type(groups)is list and len(groups)<=128 and all(type(v)is int and 0<=v<=4294967295 for v in groups),'invalid raw host groups')
    require(type(s['capBnd'])is str and re.fullmatch('[0-9a-f]{16}',s['capBnd']),'invalid bounding set')
    control=s['controlReference'];C.record(control)
    require(control['socketType']==5 and stat.S_ISSOCK(control['mode']),'wrong independent socket type')
    H.validate_origins(control['fd'],s['origin']['fdTable'],s['logPaths'],config['namespaces'])
    return s


def approved_environment(config):
    if config.get('cpuDiagnosticMode')=='cuda-bootstrap':
        from cuda_workload import runtime_environment
        return runtime_environment(config)
    return copy.deepcopy(ENVIRONMENT)

def expected_state(config,rows):
    s=validate_stdio_config(config);proc=s['proc'];cover=top_cover(rows,'/proc')
    require(all(cover[k]==proc[k] for k in ['mountId','device','root','mountPoint','fsType']) and cover['parentId']==proc['parentMountId'],'fresh proc cover differs from owner witness')
    return {'namespaces':copy.deepcopy(config['namespaces']),'proc':copy.deepcopy(proc),
            'cwd':{**s['expectedCwd'],'mountId':top_cover(rows,s['expectedCwd']['path'])['mountId']},
            'environment':approved_environment(config),
            'credentials':{'uid':[0]*4,'gid':[0]*4,'groups':[0 if g==1000 else 65534 for g in s['expectedHostGroups']]},
            'capabilities':{**dict.fromkeys(CAPS[:-1],'0000000000000000'),'CapBnd':s['capBnd']},'noNewPrivileges':1,
            'landlock':{'ownedLayerInstalled':False,'inheritedState':'not-queryable','readFiles':[],'writeFiles':[],'readDirs':[]},
            'seccomp':{'mode':0,'filters':0,'finalFilterInstalled':False},
            'devRequirements':{'stdioReadOnlyDevice':'/dev/null','landlockDeviceReadGrants':[],'newDeviceMounts':[]}}


def collect_preexec(config,handoff,env):
    require(handoff.get('pass') is True and handoff['schema']=='f5-stdio-handoff/v1','handoff did not complete')
    raw=H.read_text('/proc/self/mountinfo');rows=H.mount_rows(raw);status=read_status()
    cwd=os.getcwd();st=os.stat(cwd,follow_symlinks=False)
    state=expected_state(config,rows)
    state.update(namespaces=H.namespaces(),cwd={'path':cwd,'device':st.st_dev,'inode':st.st_ino,'mountId':top_cover(rows,cwd)['mountId']},
                 environment=copy.deepcopy(env),credentials={'uid':[int(x) for x in status['Uid'].split()], 'gid':[int(x) for x in status['Gid'].split()], 'groups':[int(x) for x in status.get('Groups','').split()]},
                 capabilities={k:status[k] for k in CAPS},noNewPrivileges=int(status['NoNewPrivs']),
                 seccomp={'mode':int(status['Seccomp']),'filters':int(status.get('Seccomp_filters','0')),'finalFilterInstalled':False})
    C.validate_preexec_state(state,expected_state(config,rows),approved_environment(config))
    require(state['namespaces']==handoff['namespaces'] and sorted(r['mountId'] for r in rows)==handoff['finalMountIds'] and hashlib.sha256(raw.encode()).hexdigest()==handoff['mountinfoSha256'],'mount changed after handoff')
    return {'stage':'analyzer-preexec-manifest','schema':'f5-stdio-preexec/v1','role':'trusted analyzer pre-exec child',
            'provenance':'Trusted source-bound record, not an independent kernel stop; owner compares final state at existing image gate. Environment is the intended exact exec environment. Landlock inherited state is not queryable.',
            'namespacePid':os.getpid(),'parentNamespacePid':os.getppid(),'state':state,'handoff':handoff,
            'sourceHashes':copy.deepcopy(config['sourceHashes']),'expectedFinalFdNumbers':[0,1,2,config['stdio']['controlReference']['fd']]}


def host_context(pid):
    raw=pathlib.Path('/proc/'+str(pid)+'/mountinfo').read_text();cwd=os.readlink('/proc/'+str(pid)+'/cwd');s=os.stat('/proc/'+str(pid)+'/cwd')
    envraw=pathlib.Path('/proc/'+str(pid)+'/environ').read_bytes();pairs=[x.split(b'=',1) for x in envraw.split(b'\0') if x]
    require(all(len(x)==2 for x in pairs) and len({x[0] for x in pairs})==len(pairs),'invalid host environment')
    return {'mountRows':H.mount_rows(raw),'status':read_status(pid),'cwd':{'path':cwd,'device':s.st_dev,'inode':s.st_ino},
            'environment':{k.decode():v.decode() for k,v in pairs},'executable':os.readlink('/proc/'+str(pid)+'/exe')}


def validate_final_image(actual,reported,preexec,config,owner_evidence):
    """Pure semantic comparison against owner-observed final state and pins."""
    s=validate_stdio_config(config);current=owner_evidence['identity'];host=owner_evidence['context']
    require(preexec['schema']=='f5-stdio-preexec/v1' and preexec['stage']=='analyzer-preexec-manifest','wrong preexec schema')
    require(preexec['sourceHashes']==config['sourceHashes'] and preexec['namespacePid']==current['NSpid'][-1] and preexec['parentNamespacePid']==1,'preexec source/PID mismatch')
    require(current['namespaces']==config['namespaces'],'wrong host namespace identity')
    expected=expected_state(config,host['mountRows']);C.validate_preexec_state(preexec['state'],expected,approved_environment(config))
    require(host['cwd']==s['expectedCwd'] and host['environment']==approved_environment(config) and host['executable']==config['executable']['path'],'actual cwd/env/interpreter differs')
    status=host['status']
    require([int(x) for x in status['Uid'].split()]==[1000]*4 and [int(x) for x in status['Gid'].split()]==[1000]*4 and [int(x) for x in status.get('Groups','').split()]==s['expectedHostGroups'],'actual host credentials differ')
    require({k:status[k] for k in CAPS}==expected['capabilities'] and status['NoNewPrivs']=='1' and status['Seccomp']=='0' and status.get('Seccomp_filters','0')=='0','actual capabilities/NNP/prepolicy seccomp differ')
    h=preexec['handoff'];require(h['schema']=='f5-stdio-handoff/v1' and h['pass'] is True and h['origins']==s['origin']['fdTable'] and h['namespaces']==config['namespaces'],'handoff origin/source mismatch')
    mids=sorted(r['mountId'] for r in host['mountRows']);require(h['finalMountIds']==mids,'handoff mount identities differ')
    origins={r['fd']:r for r in s['origin']['fdTable']};control=s['controlReference'];opener={'hostPid':current['hostPid'],'startTicks':current['startTicks']}
    require(len(h['fdTable'])==4 and [r['fd'] for r in h['fdTable']]==[0,1,2,control['fd']],'wrong handoff FD set')
    authority={'schema':'f5-stdio-fd-authority/v1','mountNamespace':config['namespaces']['mnt'],'finalMountIds':mids,'ownerIdentity':s['ownerIdentity'],'reopenIdentity':opener,'entries':[]}
    for row,purpose in zip(h['fdTable'],['stdin-null','stdout-evidence','stderr-evidence','analyzer-control']):
        fd=row['fd'];origin=origins[fd]
        require(all(row[k]==origin[k] for k in ['device','inode','mode','target']),'handoff object differs from owner origin')
        if fd<3:
            require(row['target']==('/dev/null' if fd==0 else s['logPaths']['stdout' if fd==1 else 'stderr']) and row['mountId']==top_cover(host['mountRows'],row['target'])['mountId'],'stdio path/mount mismatch')
        else:
            require(all(row[k]==control[k] for k in ['device','inode','mode','mountId','target','socketType']),'control is not owner-pinned endpoint')
        authority['entries'].append({'fd':fd,'purpose':purpose,'source':'opened-final-namespace' if fd<3 else 'owner-created-socketpair','requiredByAnalyzer':True,'survivesExec':True,'openedMountNamespace':config['namespaces']['mnt'] if fd<3 else None,'supersededMountId':origin['mountId'] if fd<3 else None,'owner':opener if fd<3 else s['ownerIdentity'],'reference':copy.deepcopy(row)})
    C.validate_fd_table(h['fdTable'],authority,phase='pre-exec')
    C.validate_fd_table(actual,authority,phase='final-image');C.validate_fd_table(reported,authority,phase='final-image')
    require(preexec['expectedFinalFdNumbers']==[0,1,2,control['fd']],'wrong preexec declared FD numbers')
    return authority


def validate_boundary(actual,authority):
    return C.validate_fd_table(actual,authority,phase='landlock-boundary')
