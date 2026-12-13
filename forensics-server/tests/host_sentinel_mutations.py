"""Deliberate mutations of every host-sentinel identity guard; each must be caught.

Each mutant is a private copy of candidate/ with exactly one guard removed (the anchor text must
occur exactly once), and test_host_sentinel_identity.py runs against that copy in a fresh
interpreter. A mutant is caught when that run fails; the failing tests are recorded. The unmutated
copy must pass first. No installed, deployed or live file is altered. The R-numbered mutants are the
independent security review's extra set for 6fd54ed3 (kept under their review numbers).

A few guards sit in analyzer prepare() past the point a unit test can reach (it needs the confined
namespace, AppArmor label and scope). Those are REAL_FLOW mutants: the unit run reports them
separately, and `--emit '<guard>' <dir>` writes that mutated candidate copy so the real proc_cpu
parent() flow can be run on it (it must then fail). Nothing here starts that flow.

Run on the Spark: python3 -B host_sentinel_mutations.py
"""
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
CANDIDATE = HERE.parent / 'candidate'
TEST = 'test_host_sentinel_identity'
ALWAYS = 'sentinel_require(True or '
LINKS_ONLY = "{'pidNamespace': reader['readlink']('/proc/self/ns/pid'), 'timeNamespace': reader['readlink']('/proc/self/ns/time')}"

MUTATIONS = [
    # (guard, file, anchor, replacement)
    ('observe: collision start time differs from the sentinel', 'trusted_helper.py',
     "sentinel_require(first['startTicks'] != sentinel['startTicks'],", ALWAYS + "first['startTicks'] != sentinel['startTicks'],"),
    ('observe: collision is in the candidate PID namespace', 'trusted_helper.py',
     'sentinel_require(namespace == own_pid_namespace,', ALWAYS + 'namespace == own_pid_namespace,'),
    ('observe: collision is namespace-local at one level (NSpid)', 'trusted_helper.py',
     "status['Pid'] == pid and status['NSpid'] == [pid]", 'True'),
    ('observe: candidate is not in the host PID namespace', 'trusted_helper.py',
     "sentinel_require(own_pid_namespace != descriptor['hostPidNamespace'], 'candidate shares the host PID namespace')",
     ALWAYS + "own_pid_namespace != descriptor['hostPidNamespace'], 'candidate shares the host PID namespace')"),
    ('observe: proc rooted at the observer (observer_view, not bare links)', 'trusted_helper.py',
     "    view = observer_view(reader)\n    sentinel_require(view['pidNamespace'] == own_pid_namespace,",
     '    view = ' + LINKS_ONLY + "\n    sentinel_require(view['pidNamespace'] == own_pid_namespace,"),
    ('observe: own PID namespace equals its pin', 'trusted_helper.py',
     "sentinel_require(view['pidNamespace'] == own_pid_namespace,", ALWAYS + "view['pidNamespace'] == own_pid_namespace,"),
    ('observe: reads in the owner time namespace', 'trusted_helper.py',
     "sentinel_require(view['timeNamespace'] == descriptor['hostTimeNamespace'], 'candidate time",
     ALWAYS + "view['timeNamespace'] == descriptor['hostTimeNamespace'], 'candidate time"),
    ('observe: same boot as the pin', 'trusted_helper.py',
     "sentinel_require(boot_id(reader) == descriptor['bootId'], 'candidate", ALWAYS + "boot_id(reader) == descriptor['bootId'], 'candidate"),
    ('observe: absence is consistent (status and exe also ENOENT)', 'trusted_helper.py',
     "sentinel_require(row['statusReadErrno'] == errno.ENOENT and row['exeReadlinkErrno'] == errno.ENOENT,",
     ALWAYS + "row['statusReadErrno'] == errno.ENOENT and row['exeReadlinkErrno'] == errno.ENOENT,"),
    ('observe: a stat error other than ENOENT refuses', 'trusted_helper.py',
     "sentinel_require(row['statErrno'] is None, 'host sentinel visibility", ALWAYS + "row['statErrno'] is None, 'host sentinel visibility"),
    ('observer_view: /proc/self is the observer PID', 'trusted_helper.py',
     "sentinel_require(reader['readlink']('/proc/self') == str(me),", ALWAYS + "reader['readlink']('/proc/self') == str(me),"),
    ('observer_view: own status is one level, Pid == getpid()', 'trusted_helper.py',
     "sentinel_require(own['Pid'] == me and own['NSpid'] == [me],", ALWAYS + "own['Pid'] == me and own['NSpid'] == [me],"),
    ('time namespace identity is validated', 'trusted_helper.py',
     r"sentinel_require(type(value) is str and re.fullmatch(r'time:\[[1-9][0-9]*\]', value) is not None,",
     ALWAYS + r"type(value) is str and re.fullmatch(r'time:\[[1-9][0-9]*\]', value) is not None,"),
    ('validate: descriptor time namespace checked', 'trusted_helper.py',
     "    time_namespace_link(descriptor['hostTimeNamespace'])\n", ''),
    ('liveness: same start time (PID reuse)', 'trusted_helper.py',
     "sentinel_require(observed['startTicks'] == row['startTicks'],", ALWAYS + "observed['startTicks'] == row['startTicks'],"),
    ('liveness: not a zombie or dead task', 'trusted_helper.py',
     "sentinel_require(observed['state'] not in DEAD_STATES,", ALWAYS + "observed['state'] not in DEAD_STATES,"),
    ('liveness: same boot as the pin', 'trusted_helper.py',
     "sentinel_require(boot_id(reader) == descriptor['bootId'], 'host boot", ALWAYS + "boot_id(reader) == descriptor['bootId'], 'host boot"),
    ('liveness: observer is in the host PID namespace', 'trusted_helper.py',
     "sentinel_require(view['pidNamespace'] == descriptor['hostPidNamespace'], 'liveness",
     ALWAYS + "view['pidNamespace'] == descriptor['hostPidNamespace'], 'liveness"),
    ('liveness: observer is in the pinned time namespace', 'trusted_helper.py',
     "sentinel_require(view['timeNamespace'] == descriptor['hostTimeNamespace'], 'liveness",
     ALWAYS + "view['timeNamespace'] == descriptor['hostTimeNamespace'], 'liveness"),
    ('liveness: proc rooted at the observer (observer_view, not bare links)', 'trusted_helper.py',
     "    view = observer_view(reader)\n    sentinel_require(view['pidNamespace'] == descriptor['hostPidNamespace'],",
     '    view = ' + LINKS_ONLY + "\n    sentinel_require(view['pidNamespace'] == descriptor['hostPidNamespace'],"),
    ('pin: start time stable and alive while pinned', 'trusted_helper.py',
     "sentinel_require(before['startTicks'] == after['startTicks'] and", ALWAYS + "before['startTicks'] == after['startTicks'] and"),
    ('pin: sentinel is in the owner PID namespace', 'trusted_helper.py',
     'sentinel_require(namespace == host,', ALWAYS + 'namespace == host,'),
    ('pin: owner namespaces unchanged while pinning', 'trusted_helper.py',
     "sentinel_require(observer_view(reader) == view, 'owner namespaces changed while pinning')", 'pass'),
    ('owner rows: absent row carries three ENOENTs', 'trusted_helper.py',
     "sentinel_require(row['statErrno'] == row['statusReadErrno'] == row['exeReadlinkErrno'] == errno.ENOENT and",
     ALWAYS + "row['statErrno'] == row['statusReadErrno'] == row['exeReadlinkErrno'] == errno.ENOENT and"),
    ('owner rows: collision start time differs from the sentinel', 'trusted_helper.py',
     "local['startTicks'] != sentinel['startTicks']", 'True'),
    ('helper: independent liveness before setns', 'trusted_helper.py',
     '    return confirm_sentinels_live(descriptor, api_proc_reader(api))', '    return []'),
    ('helper: sentinels are exactly owner, helper and bootstrap', 'trusted_helper.py',
     "require(roles == {'owner': owner_pid", "require(True or roles == {'owner': owner_pid"),
    ('helper: namespace init is not a sentinel', 'trusted_helper.py',
     "require(bundle['target']['initHostPid'] not in roles.values()", "require(True or bundle['target']['initHostPid'] not in roles.values()"),
    ('fresh proc proof: observe the sentinels', 'trusted_helper.py',
     "hidden = observe_sentinels(host_sentinel_identity, namespace['namespaces']['pid'], api_proc_reader(api))", 'hidden = []'),
    ('owner proc proof: check the rows', 'proc_cpu.py',
     " trusted_helper.check_sentinel_rows(sentinels,proof['hostSentinels'],host_identity['namespaces']['pid'])\n", ''),
    ('owner proc proof: rows agree with the owner facts', 'proc_cpu.py',
     " check_rows_against_owner(proof['hostSentinels'],set(proof['numericProcPids']),{pid:start for pid,start in known.items() if pid in expected_pids})\n", ''),
    ('owner proc proof: only expected PIDs are known local processes', 'proc_cpu.py',
     '{pid:start for pid,start in known.items() if pid in expected_pids}', 'known'),
    ('owner facts: absent row names no listed PID', 'proc_cpu.py',
     "if row['pid'] in listed_pids:raise", 'if False:raise'),
    ('owner facts: local row is an identified process', 'proc_cpu.py',
     "elif row['pid'] not in local_starts or row['local']['startTicks']!=local_starts[row['pid']]:raise", 'elif False:raise'),
    ('owner facts: local row start equals the owner reading', 'proc_cpu.py',
     " or row['local']['startTicks']!=local_starts[row['pid']]", ''),
    ('owner proc proof: sentinels still alive', 'proc_cpu.py',
     ' return trusted_helper.confirm_sentinels_live(sentinels,trusted_helper.sentinel_proc_reader())\n', ' return []\n'),
    ('owner pin: children equal their spawn anchors', 'proc_cpu.py',
     "if trusted_helper.sentinel_by_role(descriptor,role)['startTicks']!=anchor['startTicks']:raise", 'if False:raise'),
    ('owner analyzer proof: sentinel schema', 'proc_cpu.py',
     " if event.get('hostSentinelSchema')!=trusted_helper.SENTINEL_SCHEMA:raise", ' if False:raise'),
    ('owner analyzer proof: check the rows', 'proc_cpu.py',
     " trusted_helper.check_sentinel_rows(descriptor,event['hostSentinels'],analyzer_identity['namespaces']['pid'])\n", ''),
    ('owner analyzer proof: a local row is the analyzer itself', 'proc_cpu.py',
     " check_rows_against_owner(event['hostSentinels'],{1,me},{me:analyzer_identity['startTicks']})\n", ''),
    ('owner analyzer proof: helper settled', 'proc_cpu.py',
     ' if helper_terminal is not True:raise', ' if False:raise'),
    ('owner analyzer proof: owner and bootstrap still alive', 'proc_cpu.py',
     " return trusted_helper.confirm_sentinels_live(descriptor,trusted_helper.sentinel_proc_reader(),('owner','bootstrap'))\n", ' return [{}, {}]\n'),
    ('analyzer config: exactly three distinct valid PIDs', 'analyzer_cpu.py',
     'require(type(sentinels) is list and len(sentinels) == 3 and', 'require(True or type(sentinels) is list and len(sentinels) == 3 and'),
    ('analyzer config: identities present', 'analyzer_cpu.py',
     "require(type(config['hostSentinels']) is dict, 'missing host sentinel identities')", 'pass'),
    ('analyzer: PID list equals the pinned identities', 'analyzer_cpu.py',
     "require(sentinels.sentinel_pids(config['hostSentinels']) == config['hostSentinelPids'],",
     "require(True or sentinels.sentinel_pids(config['hostSentinels']) == config['hostSentinelPids'],"),
    ('analyzer: private PID namespace is not the host one', 'analyzer_cpu.py',
     "require(config['namespaces']['pid'] != config['hostSentinels']['hostPidNamespace'],",
     "require(True or config['namespaces']['pid'] != config['hostSentinels']['hostPidNamespace'],"),
    ('broker: reserved TID is a proven-absent sentinel', 'broker_controls.py',
     "absent = [row['pid'] for row in sentinel_rows if row.get('disposition') == 'absent']", "absent = [row['pid'] for row in sentinel_rows]"),
    ('broker: rows match the configured sentinels', 'broker_controls.py',
     "require(type(sentinel_rows) is list and [type(row) is dict and row.get('pid') for row in sentinel_rows] == pids,",
     "require(True or type(sentinel_rows) is list and [type(row) is dict and row.get('pid') for row in sentinel_rows] == pids,"),
    ('broker: an absent sentinel must exist', 'broker_controls.py',
     "require(absent, 'no host sentinel number", "require(True or absent, 'no host sentinel number"),
    ('broker: preflight uses the identity-bound TID', 'broker_controls.py',
     '    host = reserved_host_tid(config, sentinel_rows)\n', "    host = config['hostSentinelPids'][0]\n"),
    ('broker: reserved TID is not the control main thread', 'broker_controls.py',
     "require(host != main, 'host-numeric TID control collides", "require(True or host != main, 'host-numeric TID control collides"),
    # The independent review's extra mutants for 6fd54ed3 (R5, R10 and R12-R15 escaped it).
    ('R1 owner rows: local NSpid equals [pid]', 'trusted_helper.py', "local['NSpid'] == [row['pid']]", 'True'),
    ('R2 owner rows: local pidNamespace is the candidate one', 'trusted_helper.py', "local['pidNamespace'] == candidate_pid_namespace", 'True'),
    ('R3 owner rows: absent row has no local', 'trusted_helper.py', "row['local'] is None, 'host PID exposed", "True, 'host PID exposed"),
    ('R4 owner rows: candidate ns is not the host one', 'trusted_helper.py',
     "sentinel_require(candidate_pid_namespace != descriptor['hostPidNamespace'],", ALWAYS + "candidate_pid_namespace != descriptor['hostPidNamespace'],"),
    ('R5 observe: first/last start stable', 'trusted_helper.py',
     "sentinel_require(first['startTicks'] == last['startTicks'],", ALWAYS + "first['startTicks'] == last['startTicks'],"),
    ('R6 validate: duplicate PID', 'trusted_helper.py',
     "sentinel_require(len({row['pid'] for row in rows}) == len(rows),", ALWAYS + "len({row['pid'] for row in rows}) == len(rows),"),
    ('R7 observe: drop status Pid == pid (keep NSpid)', 'trusted_helper.py', "status['Pid'] == pid and status['NSpid'] == [pid]", "status['NSpid'] == [pid]"),
    ('R8 observe: unreadable local identity swallowed', 'trusted_helper.py',
     "raise SentinelRefusal('identity of the process at a host sentinel PID cannot be established: ' + sentinel['role']) from exc", 'continue'),
    ('R9 owner rows: local row errnos are None', 'trusted_helper.py',
     "sentinel_require(row['statErrno'] is None and row['statusReadErrno'] is None and row['exeReadlinkErrno'] is None and", 'sentinel_require(True and'),
    ('R10 parse_proc_stat: stat names this PID', 'trusted_helper.py', "text.startswith(str(pid) + ' (')", 'True'),
    ('R11 analyzer prepare: observe wiring', 'analyzer_cpu.py',
     "sentinel_checks = observe_host_sentinels(config, ns['pid'], sentinel_proof)", 'sentinel_checks = []'),
    ('R12 analyzer prepare: config binding wiring', 'analyzer_cpu.py', '    check_host_sentinel_config(config, sentinel_proof)\n', ''),
    ('R13 owner: pidfd liveness in record_host_sentinel_liveness', 'proc_cpu.py',
     "  if select.select([pidfds[processes[role].pid]],[],[],0)[0]:raise RuntimeError('host sentinel exited during the proof: '+role)\n",
     '  pass\n'),  # (the review's '' left the loop without a body: an import error, not a mutant)
    ('R14 analyzer run_checks: local branch existence check', 'analyzer_cpu.py',
     "stat.S_ISDIR(os.stat('/proc/' + str(p)).st_mode)", 'True'),
    ('R15 pin: boot unchanged while pinning', 'trusted_helper.py',
     "sentinel_require(boot_id(reader) == boot, 'host boot identity changed while pinning')", 'pass'),
]

# Reached only inside the confined analyzer: witnessed by the real parent() flow on an --emit copy.
REAL_FLOW = {'R11 analyzer prepare: observe wiring'}


def mutate(root, mutation):
    _, name, old, new = mutation
    path = root / name
    text = path.read_text()
    if text.count(old) != 1:
        raise RuntimeError('mutation anchor is not unique in ' + name + ': ' + old[:80])
    path.write_text(text.replace(old, new))


def run_copy(mutation=None):
    root = pathlib.Path(tempfile.mkdtemp(prefix='host-sentinel-mutant-'))
    try:
        shutil.copytree(CANDIDATE, root / 'candidate', ignore=shutil.ignore_patterns('__pycache__'))
        (root / 'tests').mkdir()
        shutil.copy2(HERE / (TEST + '.py'), root / 'tests' / (TEST + '.py'))
        if mutation is not None:
            mutate(root / 'candidate', mutation)
        run = subprocess.run([sys.executable, '-B', '-m', 'unittest', TEST], cwd=root / 'tests',
                             capture_output=True, text=True, timeout=300)
        failing = sorted(set(re.findall(r'^(?:FAIL|ERROR): (\S+)', run.stderr, re.M)))
        return run.returncode, failing, run.stderr[-400:]
    finally:
        shutil.rmtree(root)


def emit(guard, destination):
    """Write the candidate copy with one mutant applied (for the real parent() flow)."""
    mutation = next(m for m in MUTATIONS if m[0] == guard)
    destination = pathlib.Path(destination)
    shutil.copytree(CANDIDATE, destination, ignore=shutil.ignore_patterns('__pycache__'))
    mutate(destination, mutation)
    print(json.dumps({'emitted': guard, 'file': mutation[1], 'path': str(destination)}))
    return 0


def main():
    code, failing, tail = run_copy()
    if code != 0:
        raise RuntimeError('unmutated copy fails; no mutant can be judged:\n' + tail)
    results, escaped, real_flow = [], [], []
    for mutation in MUTATIONS:
        code, failing, tail = run_copy(mutation)
        caught = code != 0 and bool(failing)
        results.append({'guard': mutation[0], 'file': mutation[1], 'caught': caught, 'failingTests': failing,
                        'realFlowWitness': mutation[0] in REAL_FLOW})
        if not caught:
            (real_flow if mutation[0] in REAL_FLOW else escaped).append(mutation[0])
    print(json.dumps({'baseline': 'pass', 'mutants': len(results), 'caught': len(results) - len(escaped) - len(real_flow),
                      'escaped': escaped, 'realFlowOnly': real_flow, 'results': results}, indent=1))
    return 1 if escaped else 0


if __name__ == '__main__':
    if sys.argv[1:2] == ['--emit']:
        raise SystemExit(emit(sys.argv[2], sys.argv[3]))
    raise SystemExit(main())
