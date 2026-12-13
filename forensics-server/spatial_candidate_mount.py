"""One qualified private mqueue overlay; no mount syscall or fixture creation."""
import hashlib


def verify_mqueue_overlay(proc, before_proc, proc_raw, host_raw, child_before, child_after):
    # These two calls retain the qualified autofs reader-relative exception.
    proc.verify_proc_overlay(before_proc, proc_raw, child_before)
    original={r['mountId']:r for r in proc.parse_mountinfo(proc_raw)}
    current={r['mountId']:r for r in proc.parse_mountinfo(host_raw)}
    child={r['mountId']:r for r in proc.parse_mountinfo(child_after)}
    added=set(current)-set(original)
    if len(added)!=1 or {k:v for k,v in current.items() if k not in added}!=original:
        raise RuntimeError('mqueue overlay changed existing mounts or added multiple mounts')
    row=current[next(iter(added))]
    old=[v for v in original.values() if v['mountPoint']=='/dev/mqueue']
    if len(old)!=1 or old[0]['fsType']!='mqueue' or row['parentId']!=old[0]['mountId'] or (row['fsType'],row['source'],row['root'],row['mountPoint'])!=('mqueue','mqueue','/','/dev/mqueue') or row['propagation']!='private' or row['propagationTags'] or not {'rw','nosuid','nodev','noexec'}.issubset(row['mountOptions']) or child.get(row['mountId'])!=row:
        raise RuntimeError('mqueue overlay differs from qualified exact private tuple')
    def without_new(raw):return '\n'.join(line for line in raw.splitlines() if int(line.split()[0]) not in added)+'\n'
    proc.verify_proc_overlay(before_proc,without_new(host_raw),without_new(child_after))
    return {'schema':'forensic-private-mqueue-overlay/v1','basis':'Inherited host mqueue VFS exposure observed by the qualified CPU prerequisite; same exact private overlay retained without test IPC objects.',
            'oldMount':old[0],'newMount':row,'hostSha256':hashlib.sha256(host_raw.encode()).hexdigest(),'childSha256':hashlib.sha256(child_after.encode()).hexdigest()}
