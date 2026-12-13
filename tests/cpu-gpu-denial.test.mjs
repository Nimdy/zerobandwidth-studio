import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const launcher = path.join(root, 'tests/cpu_test_launcher.py');
const denied = error => error.code === 'CPU_TEST_GPU_DENIED';
function temporary(prefix, action) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try { return action(directory); } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

test('CPU ordinary suite denies production planner start before the process boundary', () => {
  assert.throws(() => execFileSync('bash', [path.join(root, 'brain/planner-server.sh'), '--start']), denied);
});
test('CPU process APIs deny native GPU execution before any executable is touched', () => {
  for (const api of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    assert.throws(() => childProcess[api]('/nonexistent/llama-server', ['-ngl', '99']), denied);
  }
  assert.throws(() => childProcess.execSync('llama-server -ngl 99'), denied);
  assert.throws(() => childProcess.exec('llama-server -ngl 99'), denied);
});
test('CPU suite denies outsourcing to systemd, SSH and Windows interoperability', () => {
  for (const command of ['systemd-run', 'ssh', 'docker', 'podman', 'powershell.exe', 'cmd.exe', 'wsl.exe']) {
    assert.throws(() => spawnSync(command, ['gpu-worker']), denied);
  }
});
test('native HTTP clients cannot enqueue GPU work outside language socket hooks', () => temporary('cpu-native-client-', directory => {
  for (const command of ['curl', 'wget', 'nc', 'ncat', 'netcat', 'socat']) {
    assert.throws(() => spawnSync(`/nonexistent/${command}`, ['http://127.0.0.1:8188/prompt']), denied);
  }
  assert.throws(() => childProcess.execSync('/nonexistent/curl http://127.0.0.1:8188/prompt'), denied);
  for (const program of ["import subprocess;subprocess.run(['/nonexistent/curl','http://127.0.0.1:8188/prompt'])",
    "import subprocess;subprocess.run(['/bin/bash','-c','/nonexistent/curl http://127.0.0.1:8188/prompt'])",
    "import os;os.system('/nonexistent/curl http://127.0.0.1:8188/prompt')"] ) {
    const result = spawnSync('python3', ['-I', '-c', program], { env: {}, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CPU_TEST_GPU_DENIED/);
    assert.doesNotMatch(result.stderr, /No such file|not found/);
  }
  const fixture = path.join(directory, 'curl');
  fs.writeFileSync(fixture, '#!/bin/sh\nprintf "CPU fixture\\n"\n', { mode: 0o755 });
  const control = spawnSync(fixture, [], { encoding: 'utf8' });
  assert.equal(control.status, 0, control.stderr);
  assert.equal(control.stdout, 'CPU fixture\n');
  const pythonControl = spawnSync('python3', ['-I', '-c', `import subprocess;subprocess.run([${JSON.stringify(fixture)}],check=True)`], { encoding: 'utf8', env: {} });
  assert.equal(pythonControl.status, 0, pythonControl.stderr);
  assert.equal(pythonControl.stdout, 'CPU fixture\n');
}));
test('CPU loader has no GPU bypass through the live-suite authorization variable', () => {
  const previous = process.env.ZB_LIVE_GPU;
  process.env.ZB_LIVE_GPU = '1';
  try { assert.throws(() => spawnSync('llama-server', []), denied); }
  finally { if (previous === undefined) delete process.env.ZB_LIVE_GPU; else process.env.ZB_LIVE_GPU = previous; }
});
test('ordinary loader requires kernel-fence provenance while erased-env children retain it', () => {
  const setupUrl = new URL('./setup.mjs', import.meta.url).href;
  const negative = `delete process.env.ZB_CPU_DEVICE_FENCE;process.env.NODE_TEST_CONTEXT='cpu-loader-negative';await import(${JSON.stringify(setupUrl)});throw Error('payload reached')`;
  const refused = spawnSync(process.execPath, ['--input-type=module', '-e', negative], { env: {}, encoding: 'utf8' });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /CPU_TEST_GPU_DENIED: ordinary CPU tests require the inherited kernel launcher fence/);
  assert.doesNotMatch(refused.stderr, /Error: payload reached/);
  const positive = `process.env.NODE_TEST_CONTEXT='cpu-loader-positive';await import(${JSON.stringify(setupUrl)});console.log('kernel provenance inherited')`;
  const admitted = spawnSync(process.execPath, ['--input-type=module', '-e', positive], { env: {}, encoding: 'utf8' });
  assert.equal(admitted.status, 0, admitted.stderr);
  assert.equal(admitted.stdout.trim(), 'kernel provenance inherited');
  const python = `import subprocess,sys;result=subprocess.run([${JSON.stringify(process.execPath)},'--input-type=module','-e',${JSON.stringify(positive)}],env={},capture_output=True,text=True);print(result.stdout,end='');sys.exit(result.returncode)`;
  const grandchild = spawnSync('python3', ['-I', '-c', python], { env: {}, encoding: 'utf8' });
  assert.equal(grandchild.status, 0, grandchild.stderr);
  assert.equal(grandchild.stdout.trim(), 'kernel provenance inherited');
});
test('real GPU service and Cockpit enqueue endpoints are denied before a TCP connection', async () => {
  for (const url of ['http://127.0.0.1:8092/health', 'http://127.0.0.1:8188/prompt', 'http://127.0.0.1:3000/api/queue']) {
    await assert.rejects(fetch(url, { method: 'POST' }), error => error.code === 'CPU_TEST_GPU_DENIED' || error.cause?.code === 'CPU_TEST_GPU_DENIED');
  }
});
test('an owned ephemeral HTTP fixture remains usable inside the CPU boundary', async () => {
  const server = http.createServer((_request, response) => response.end('fixture'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { assert.equal(await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text(), 'fixture'); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
test('Python -I with erased environment refuses CUDA library loading before dlopen', () => {
  const result = spawnSync('python3', ['-I', '-c', 'import ctypes; ctypes.CDLL("libcuda.so.1")'], { env: {}, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /CPU_TEST_GPU_DENIED/);
  assert.doesNotMatch(result.stderr, /cannot open shared object/);
});
test('accidental torch CUDA initialization and allocation fail before CPU fixture allocation counters', () => temporary('cpu-fake-torch-', directory => {
  const marker = path.join(directory, 'allocated');
  fs.writeFileSync(path.join(directory, 'torch.py'), `import types,pathlib\ndef allocate():pathlib.Path(${JSON.stringify(marker)}).write_text('allocated')\ncuda=types.SimpleNamespace(init=allocate,_lazy_init=allocate,is_available=allocate,device_count=allocate)\n_C=types.SimpleNamespace(_cuda_init=allocate,_cuda_getDeviceCount=allocate)\ndef empty(*args,**kwargs):\n if kwargs.get('device')=='cuda':cuda._lazy_init()\n allocate()\n`);
  for (const operation of ['torch.cuda.init()', 'torch.cuda._lazy_init()', 'torch.cuda.is_available()', 'torch.cuda.device_count()', 'torch._C._cuda_init()', 'torch._C._cuda_getDeviceCount()', 'torch.empty(1,device="cuda")']) {
    const program = `import sys;sys.path.insert(0,${JSON.stringify(directory)});import torch;${operation}`;
    const result = spawnSync('python3', ['-I', '-c', program], { encoding: 'utf8', env: {} });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CPU_TEST_GPU_DENIED/);
    assert.equal(fs.existsSync(marker), false, operation);
  }
  const control = spawnSync('python3', ['-I', '-c', `import sys;sys.path.insert(0,${JSON.stringify(directory)});import torch;apis=[torch.cuda.init,torch.cuda._lazy_init,torch.cuda.is_available,torch.cuda.device_count,torch._C._cuda_init,torch._C._cuda_getDeviceCount];assert len(set(apis))==6,'Dynamo rule-map API identities collapsed';torch.empty(1,device='cpu')`], { encoding: 'utf8', env: {} });
  assert.equal(control.status, 0, control.stderr);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'allocated', 'fixture CPU allocation executes normally');
}));
test('Python child cannot reach production planner or live GPU service sockets', () => {
  const commands = [`import subprocess;subprocess.run(['bash',${JSON.stringify(path.join(root, 'brain/planner-server.sh'))},'--start'])`,
    "import socket;socket.create_connection(('127.0.0.1',8092))", "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8188/prompt')"];
  for (const program of commands) {
    const result = spawnSync('python3', ['-I', '-c', program], { env: {}, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CPU_TEST_GPU_DENIED/);
    assert.doesNotMatch(result.stderr, /Connection refused/);
  }
});
test('Python grandchildren retain deterministic CUDA refusal with -I and env scrubbed', () => {
  const program = 'import subprocess,sys; p=subprocess.run([sys.executable,"-I","-c","import ctypes;ctypes.CDLL(\\\"libcuda.so.1\\\")"],env={},capture_output=True,text=True);print(p.stderr);sys.exit(p.returncode)';
  const result = spawnSync('python3', ['-I', '-c', program], { encoding: 'utf8', env: {} });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /CPU_TEST_GPU_DENIED/);
});
test('kernel device fence denies direct native read/write of GPU fixtures across erased-env exec', () => temporary('cpu-device-fence-', directory => {
  const dev = path.join(directory, 'devices');
  fs.mkdirSync(dev);
  for (const name of ['nvidia0', 'nvidia-uvm', 'kfd', 'dxg', 'null']) fs.writeFileSync(path.join(dev, name), 'fixture');
  for (const name of ['dri', 'accel']) { fs.mkdirSync(path.join(dev, name)); fs.writeFileSync(path.join(dev, name, 'renderD128'), 'fixture'); }
  const program = `import ctypes,errno,json,os,subprocess,sys\nlibc=ctypes.CDLL(None,use_errno=True)\nblocked=[]\nfor name in ['nvidia0','nvidia-uvm','kfd','dxg','dri/renderD128','accel/renderD128']:\n for mode in [os.O_RDONLY,os.O_WRONLY]:\n  fd=libc.open(os.fsencode(os.path.join(sys.argv[1],name)),mode)\n  assert fd == -1 and ctypes.get_errno() in (errno.EACCES,errno.EPERM),(name,fd,ctypes.get_errno())\n  blocked.append(name)\nassert open(os.path.join(sys.argv[1],'null')).read()=='fixture'\nchild=subprocess.run([sys.executable,'-I','-c',\"import os,sys;os.open(sys.argv[1],os.O_RDONLY)\",os.path.join(sys.argv[1],'dxg')],env={},capture_output=True,text=True)\nassert child.returncode!=0 and 'PermissionError' in child.stderr\nprint(json.dumps({'blockedNativeOpenCalls':len(blocked),'erasedEnvChildDenied':True,'cpuControlReadable':True}))\n`;
  const result = spawnSync('python3', [launcher, '--device-root', dev, '--', 'python3', '-I', '-c', program, dev], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { blockedNativeOpenCalls: 12, erasedEnvChildDenied: true, cpuControlReadable: true });
}));
test('kernel-fence removal mutation reaches the forbidden CPU fixture read', () => temporary('cpu-fence-mutation-', directory => {
  const dev = path.join(directory, 'devices'); fs.mkdirSync(dev); fs.writeFileSync(path.join(dev, 'dxg'), 'fixture');
  const mutant = path.join(directory, 'mutated_launcher.py');
  const source = fs.readFileSync(launcher, 'utf8').replace('if not denied_node(node.name):', 'if True: # deliberate removal mutation');
  assert.notEqual(source, fs.readFileSync(launcher, 'utf8'));
  fs.writeFileSync(mutant, source);
  const result = spawnSync('python3', [mutant, '--device-root', dev, '--', 'python3', '-I', '-c', 'import sys;print(open(sys.argv[1]).read())', path.join(dev, 'dxg')], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'fixture', 'without the deny rule the forbidden read is actually reached');
}));
test('ordinary cross-directory hardlink and rename work while GPU-device aliases stay denied', () => temporary('cpu-fence-refer-', directory => {
  const dev = path.join(directory, 'devices'), source = path.join(directory, 'source'), target = path.join(directory, 'target');
  for (const location of [dev, source, target]) fs.mkdirSync(location);
  fs.writeFileSync(path.join(dev, 'dxg'), 'fake GPU device');
  fs.writeFileSync(path.join(source, 'ordinary'), 'CPU control');
  const program = `import errno,json,os,sys\ndev,source,target=sys.argv[1:]\nos.link(os.path.join(source,'ordinary'),os.path.join(target,'linked'))\nassert open(os.path.join(target,'linked')).read()=='CPU control'\nos.rename(os.path.join(target,'linked'),os.path.join(source,'renamed'))\nassert open(os.path.join(source,'renamed')).read()=='CPU control'\nblocked=[]\nfor operation in [os.link,os.rename]:\n try:operation(os.path.join(dev,'dxg'),os.path.join(target,'gpu-alias'))\n except OSError as error:\n  assert error.errno in (errno.EACCES,errno.EPERM,errno.EXDEV),error\n  blocked.append(operation.__name__)\n else:raise AssertionError('GPU alias amplified device access')\nassert not os.path.exists(os.path.join(target,'gpu-alias'))\nprint(json.dumps({'ordinaryHardlink':True,'ordinaryRename':True,'gpuAliasDenied':blocked}))\n`;
  const result = spawnSync('python3', [launcher, '--device-root', dev, '--', 'python3', '-I', '-c', program, dev, source, target], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ordinaryHardlink: true, ordinaryRename: true, gpuAliasDenied: ['link', 'rename'] });
}));
test('kernel tool fence stops nested shells, native exec, copying and executable aliases', () => temporary('cpu-tool-fence-', directory => {
  const blocked = path.join(directory, 'blocked', 'curl'), marker = path.join(directory, 'allowed', 'executed'), helper = path.join(directory, 'helper.sh');
  const allowed = path.join(directory, 'allowed', 'curl');
  fs.mkdirSync(path.dirname(blocked)); fs.mkdirSync(path.dirname(allowed));
  fs.writeFileSync(blocked, `#!/bin/sh\nprintf reached > ${JSON.stringify(marker)}\n`, { mode: 0o755 });
  fs.writeFileSync(allowed, '#!/bin/sh\nprintf "CPU stub\\n"\n', { mode: 0o755 });
  fs.writeFileSync(helper, `#!/bin/sh\nexec ${JSON.stringify(blocked)}\n`, { mode: 0o755 });
  const program = `import ctypes,errno,json,os,subprocess,sys\nblocked,allowed,helper,marker=sys.argv[1:]\nassert os.stat(blocked).st_size>0\ntry:open(blocked,'rb').read()\nexcept PermissionError:pass\nelse:raise AssertionError('real tool bytes can be copied')\nfor operation in [os.link,os.rename]:\n try:operation(blocked,os.path.join(os.path.dirname(allowed),'alias'))\n except OSError as error:assert error.errno in (errno.EACCES,errno.EPERM,errno.EXDEV),error\n else:raise AssertionError('forbidden executable alias amplified access')\nshell=subprocess.run(['/usr/bin/env','-i','/bin/bash',helper],capture_output=True,text=True)\nassert shell.returncode!=0 and 'Permission denied' in shell.stderr,(shell.returncode,shell.stderr)\nassert not os.path.exists(marker)\nlibc=ctypes.CDLL(None,use_errno=True)\nargv=(ctypes.c_char_p*2)(os.fsencode(blocked),None)\nenviron=(ctypes.c_char_p*1)(None)\nassert libc.execve(os.fsencode(blocked),argv,environ)==-1 and ctypes.get_errno() in (errno.EACCES,errno.EPERM)\ncontrol=subprocess.run([allowed],capture_output=True,text=True)\nassert control.returncode==0 and control.stdout=='CPU stub\\n',control\nassert not os.path.exists(marker)\nprint(json.dumps({'realToolReadDenied':True,'aliasesDenied':True,'nestedErasedEnvShellDenied':True,'nativeExecDenied':True,'temporaryCpuStubRuns':True}))\n`;
  const result = spawnSync('python3', [launcher, '--deny-executable', blocked, '--', 'python3', '-I', '-c', program, blocked, allowed, helper, marker], { env: {}, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { realToolReadDenied: true, aliasesDenied: true, nestedErasedEnvShellDenied: true, nativeExecDenied: true, temporaryCpuStubRuns: true });
  assert.equal(fs.existsSync(marker), false);
  const mutant = path.join(directory, 'mutated_launcher.py');
  const source = fs.readFileSync(launcher, 'utf8').replace('elif item_identity in executable_identities:', 'elif False: # deliberate tool-fence removal mutation');
  assert.notEqual(source, fs.readFileSync(launcher, 'utf8'));
  fs.writeFileSync(mutant, source);
  const removed = spawnSync('python3', [mutant, '--deny-executable', blocked, '--', '/bin/bash', helper], { env: {}, encoding: 'utf8' });
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'reached', 'removing the tool grant denial reaches the CPU executable');
}));
test('kernel launcher refuses an inherited forbidden tool descriptor including standard input', () => temporary('cpu-tool-fd-', directory => {
  const blocked = path.join(directory, 'tool');
  fs.writeFileSync(blocked, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const program = `import subprocess,sys\nwith open(sys.argv[1],'rb') as inherited:\n result=subprocess.run([sys.executable,sys.argv[2],'--deny-executable',sys.argv[1],'--',sys.executable,'-I','-c','raise AssertionError("payload reached")'],stdin=inherited,env={},capture_output=True,text=True)\n assert result.returncode==97 and 'inherited GPU device or real tool descriptor' in result.stderr,(result.returncode,result.stderr)\nprint('inherited tool FD refused before payload')\n`;
  const result = spawnSync('python3', ['-I', '-c', program, blocked, launcher], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'inherited tool FD refused before payload');
}));
test('GPU-native tests remain separately identifiable and outside the ordinary CPU loader', () => {
  const scripts = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts;
  assert.match(scripts.test, /cpu_test_launcher\.py/);
  assert.match(scripts['test:live:gpu'], /ZB_LIVE_GPU=1.*tests\/live\/setup\.mjs/);
  assert.doesNotMatch(scripts['test:live:gpu'], /cpu_test_launcher|tests\/setup\.mjs/);
  assert.doesNotMatch(fs.readFileSync('tests/live/setup.mjs', 'utf8'), /installCpuGpuDenial/);
});
