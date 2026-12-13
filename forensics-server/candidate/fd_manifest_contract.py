"""Pure private FD/context validation; no native calls, imports, or policy actions.
The caller supplies independently witnessed authority. A copied analyzer claim is
not authority: record references must come from final-namespace opens or the
owner's precreated dedicated control endpoint. This module does not prove those
observations, absence of races, AppArmor compatibility, or kernel enforcement.
"""
import copy
import os
import re
import stat


class ManifestRefusal(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise ManifestRefusal(message)


def closed(value, names, label):
    require(type(value) is dict and set(value) == set(names), 'invalid closed ' + label)


def integer(value, minimum=0, maximum=2**63-1):
    require(type(value) is int and minimum <= value <= maximum, 'invalid bounded integer')


def absolute(path):
    require(type(path) is str and path.startswith('/') and len(path) <= 4096 and
            not any(x in path for x in ('\x00', '\n', '\r')) and
            all(x not in ('', '.', '..') for x in path.split('/')[1:]), 'invalid canonical absolute path')


def ns(value, name):
    require(type(value) is str and re.fullmatch(name + r':\[[1-9][0-9]*\]', value), 'invalid namespace identity')


RECORD_KEYS = ('fd', 'device', 'inode', 'mode', 'mountId', 'flags', 'inheritable', 'target', 'rdevMajor', 'rdevMinor', 'socketType')
ENTRY_KEYS = ('fd', 'purpose', 'source', 'requiredByAnalyzer', 'survivesExec', 'openedMountNamespace',
              'supersededMountId', 'owner', 'reference')
O_ACCMODE = os.O_ACCMODE
O_CLOEXEC = os.O_CLOEXEC
O_PATH = os.O_PATH
O_APPEND = os.O_APPEND
O_NONBLOCK = os.O_NONBLOCK
O_NOFOLLOW = os.O_NOFOLLOW


def record(value):
    closed(value, RECORD_KEYS, 'FD record')
    for key in ('device', 'inode', 'mode', 'mountId', 'flags', 'rdevMajor', 'rdevMinor'):
        integer(value[key], 1 if key in ('inode', 'mountId') else 0)
    integer(value['fd'], 0, 127)
    require(type(value['inheritable']) is bool, 'invalid inheritable flag')
    require(value['inheritable'] == (not bool(value['flags'] & O_CLOEXEC)), 'CLOEXEC disagreement')
    require(not value['flags'] & O_PATH, 'O_PATH authority descriptor is not an analyzer stream')
    require(type(value['target']) is str and 0 < len(value['target']) <= 4096 and
            not any(c in value['target'] for c in ('\x00', '\n', '\r')), 'invalid FD target')
    require(not value['target'].endswith(' (deleted)'), 'deleted FD target')
    require(not stat.S_ISDIR(value['mode']), 'directory FD authority')
    require(not value['target'].startswith(('/proc/', 'nsfs:', 'anon_inode:')), 'proc/namespace/anonymous authority FD')
    require(value['socketType'] == 5 if stat.S_ISSOCK(value['mode']) else value['socketType'] is None,
            'socket type must be independently identified SEQPACKET or inapplicable')
    if not stat.S_ISCHR(value['mode']):
        require(value['rdevMajor'] == value['rdevMinor'] == 0, 'unexpected device numbers')
    return value


def validate_fd_table(actual, authority, *, phase):
    """Return detached accepted observation; raises on any unknown/mismatched FD.

    flags are the full octal-decoded /proc/<pid>/fdinfo flags, including CLOEXEC;
    do not pass raw F_GETFL without independently adding FD_CLOEXEC.
    Boundary verification is meaningful only while the owner has the child
    kernel-stopped. At the image gate it relies on the trusted single-threaded
    payload waiting without opening/closing descriptors.
    """
    require(phase in ('pre-exec', 'final-image', 'landlock-boundary'), 'invalid FD phase')
    closed(authority, ('schema', 'mountNamespace', 'finalMountIds', 'ownerIdentity', 'reopenIdentity', 'entries'), 'FD authority')
    require(authority['schema'] == 'f5-stdio-fd-authority/v1', 'wrong authority schema')
    ns(authority['mountNamespace'], 'mnt')
    mids = authority['finalMountIds']
    require(type(mids) is list and all(type(x) is int and x > 0 for x in mids) and mids == sorted(set(mids)) and 0 < len(mids) <= 1024, 'invalid final mount-ID set')
    for name in ('ownerIdentity', 'reopenIdentity'):
        closed(authority[name], ('hostPid', 'startTicks'), name)
        integer(authority[name]['hostPid'], 1); integer(authority[name]['startTicks'], 1)
    require(type(authority['entries']) is list and len(authority['entries']) == 4, 'exact three streams and one control required')
    plans = authority['entries']
    ids = [p.get('fd') if type(p) is dict else None for p in plans]
    require(all(type(x) is int for x in ids) and ids == sorted(set(ids)) and ids[:3] == [0, 1, 2]
            and 3 <= ids[3] < 128, 'invalid planned FD set')
    purposes = ('stdin-null', 'stdout-evidence', 'stderr-evidence', 'analyzer-control')
    for plan, purpose in zip(plans, purposes):
        closed(plan, ENTRY_KEYS, 'FD plan')
        require(plan['purpose'] == purpose and plan['requiredByAnalyzer'] is True and plan['survivesExec'] is True,
                'unrequired or misdeclared FD')
        ref = record(plan['reference'])
        require(ref['fd'] == plan['fd'] and ref['inheritable'], 'reference descriptor does not survive exec')
        closed(plan['owner'], ('hostPid', 'startTicks'), 'FD owner')
        integer(plan['owner']['hostPid'], 1); integer(plan['owner']['startTicks'], 1)
        if plan['fd'] < 3:
            require(plan['source'] == 'opened-final-namespace', 'stdio must be reopened in final namespace')
            require(plan['openedMountNamespace'] == authority['mountNamespace'], 'stdio opened in wrong namespace')
            integer(plan['supersededMountId'], 1)
            require(ref['mountId'] != plan['supersededMountId'], 'stale pre-namespace mount identity')
            require(ref['mountId'] in mids, 'stdio reference mount absent from final namespace')
            require(plan['owner'] == authority['reopenIdentity'], 'stdio opener ownership mismatch')
            require(bool(ref['flags'] & O_NOFOLLOW), 'stdio reference must retain no-follow open flag')
            absolute(ref['target'])
            if plan['fd'] == 0:
                require(ref['target'] == '/dev/null' and stat.S_ISCHR(ref['mode']) and
                        (ref['rdevMajor'], ref['rdevMinor']) == (1, 3) and ref['flags'] & O_ACCMODE == 0,
                        'stdin must be exact read-only final null device')
            else:
                require(stat.S_ISREG(ref['mode']) and not ref['target'].startswith(('/dev/', '/sys/')) and
                        ref['flags'] & O_ACCMODE == 1 and bool(ref['flags'] & O_APPEND), 'evidence output must be declared write-only regular file')
        else:
            require(plan['owner'] == authority['ownerIdentity'], 'control endpoint ownership mismatch')
            require(plan['source'] == 'owner-created-socketpair' and plan['openedMountNamespace'] is None and
                    plan['supersededMountId'] is None, 'control source authority mismatch')
            require(stat.S_ISSOCK(ref['mode']) and re.fullmatch(r'socket:\[[1-9][0-9]*\]', ref['target']) and
                    ref['flags'] & O_ACCMODE == 2 and bool(ref['flags'] & O_NONBLOCK), 'control must be exact dedicated socket endpoint')
    require(type(actual) is list and len(actual) <= 128, 'FD inventory must be bounded list')
    for row in actual:record(row)
    expected = plans if phase != 'landlock-boundary' else plans[:3]
    require([r['fd'] for r in actual] == [p['fd'] for p in expected], 'unexpected, missing or duplicate inherited FD')
    for row, plan in zip(actual, expected):
        require(row == plan['reference'], 'FD differs from independent declared reference: ' + str(row['fd']))
    return copy.deepcopy(actual)


STATE_KEYS = ('namespaces', 'proc', 'cwd', 'environment', 'credentials', 'capabilities', 'noNewPrivileges',
              'landlock', 'seccomp', 'devRequirements')
ENVIRONMENT = {'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'LANG': 'C', 'OMP_NUM_THREADS': '1',
               'OPENBLAS_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1', 'PYTHONNOUSERSITE': '1',
               'PYTHONDONTWRITEBYTECODE': '1'}


def validate_preexec_state(actual, expected, approved_environment=None):
    """Validate only pre-exec state; final-policy claims need later observations.

    expected is authenticated owner authority, not a second copy supplied by the
    analyzer. In particular fresh proc identity comes from the passed Path A
    checkpoint, and cwd/file references are independently pinned.
    """
    for state in (expected, actual):
        closed(state, STATE_KEYS, 'pre-exec state')
        names = ('user', 'mnt', 'net', 'ipc', 'pid', 'pid_for_children')
        closed(state['namespaces'], names, 'namespaces')
        for name in names:ns(state['namespaces'][name], 'pid' if name == 'pid_for_children' else name)
        require(state['namespaces']['pid'] == state['namespaces']['pid_for_children'], 'wrong future PID namespace')
        proc = state['proc']
        closed(proc, ('mountId', 'parentMountId', 'device', 'mountPoint', 'root', 'fsType', 'source', 'propagation', 'pidNamespace'), 'proc')
        integer(proc['mountId'], 1); integer(proc['parentMountId'], 1)
        require(type(proc['device']) is str and re.fullmatch(r'[0-9]+:[0-9]+', proc['device']), 'invalid proc device')
        require((proc['mountPoint'], proc['root'], proc['fsType'], proc['source'], proc['propagation']) ==
                ('/proc', '/', 'proc', 'proc', 'private') and proc['pidNamespace'] == state['namespaces']['pid'], 'wrong fresh proc')
        closed(state['cwd'], ('path', 'device', 'inode', 'mountId'), 'cwd')
        absolute(state['cwd']['path'])
        for key in ('device', 'inode', 'mountId'):integer(state['cwd'][key], 0 if key == 'device' else 1)
        require(state['environment'] == (ENVIRONMENT if approved_environment is None else approved_environment) and all(type(k) is str and type(v) is str for k,v in state['environment'].items()), 'unexpected environment')
        closed(state['credentials'], ('uid', 'gid', 'groups'), 'credentials')
        require(state['credentials']['uid'] == [0,0,0,0] and state['credentials']['gid'] == [0,0,0,0] and
                all(type(x) is int for x in state['credentials']['uid'] + state['credentials']['gid']), 'mapped credentials changed')
        groups = state['credentials']['groups']
        require(type(groups) is list and len(groups) <= 128 and all(type(x) is int and 0 <= x <= 4294967295 for x in groups), 'invalid raw supplementary groups')
        caps = state['capabilities']
        closed(caps, ('CapEff', 'CapPrm', 'CapInh', 'CapAmb', 'CapBnd'), 'capabilities')
        require(all(caps[k] == '0000000000000000' for k in ('CapEff', 'CapPrm', 'CapInh', 'CapAmb')) and
                type(caps['CapBnd']) is str and re.fullmatch(r'[0-9a-f]{16}', caps['CapBnd']), 'unexpected active capability')
        require(type(state['noNewPrivileges']) is int and state['noNewPrivileges'] == 1, 'NNP not set')
        require(state['landlock'] == {'ownedLayerInstalled':False,'inheritedState':'not-queryable','readFiles':[],'writeFiles':[],'readDirs':[]}, 'pre-exec Landlock state mismatch')
        closed(state['seccomp'], ('mode', 'filters', 'finalFilterInstalled'), 'seccomp')
        integer(state['seccomp']['mode'], 0, 2);integer(state['seccomp']['filters'], 0, 64)
        require(state['seccomp']['finalFilterInstalled'] is False, 'final filter cannot precede final exec')
        require(state['devRequirements'] == {'stdioReadOnlyDevice':'/dev/null','landlockDeviceReadGrants':[],
                                            'newDeviceMounts':[]}, 'device grant broadened')
    require(actual == expected, 'pre-exec state differs from independent owner authority')
    return copy.deepcopy(actual)
