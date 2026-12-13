/** Test-only side-effect boundary. No environment variable grants a CPU test GPU authority. */
import childProcess from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';

const KEY = Symbol.for('zerobandwidth.cpu-test-gpu-denial.v1');
const PYTHON_GUARD = fileURLToPath(new URL('./cpu_python_guard.py', import.meta.url));
const NODE_GUARD = fileURLToPath(import.meta.url);
const OUTSOURCERS = new Set(['ssh', 'scp', 'rsync', 'systemd-run', 'docker', 'podman', 'sudo', 'powershell', 'pwsh', 'cmd', 'wsl']);
const GPU_TOOLS = new Set(['llama-server', 'nvidia-smi', 'nvcc', 'torchrun', 'accelerate', 'sglang']);
const NATIVE_CLIENTS = new Set(['curl', 'wget', 'nc', 'ncat', 'netcat', 'socat']);
const LIVE_PORTS = new Set([3000, 3080, 3081, 8000, 8001, 8090, 8091, 8092, 8188]);

export function cpuGpuDenied(operation) {
  record({ event: 'denied', operation });
  const error = new Error(`CPU_TEST_GPU_DENIED: ${operation}`);
  error.code = 'CPU_TEST_GPU_DENIED';
  throw error;
}

export function requireCpuKernelFence() {
  let noNewPrivs = false;
  try { noNewPrivs = /^NoNewPrivs:\s+1$/m.test(fs.readFileSync('/proc/self/status', 'utf8')); }
  catch { /* Missing physical provenance fails closed on every platform. */ }
  if (process.env.ZB_CPU_DEVICE_FENCE !== 'landlock-device-tools/v2' ||
      !noNewPrivs) {
    cpuGpuDenied('ordinary CPU tests require the inherited kernel launcher fence');
  }
}

function record(event) {
  const directory = process.env.ZB_CPU_TEST_DENIAL_EVIDENCE_DIR;
  if (directory) fs.appendFileSync(path.join(directory, `CPU_BOUNDARIES_${process.pid}.jsonl`), `${JSON.stringify({ schema: 'cpu-test-side-effect-audit/v1', pid: process.pid, ...event })}\n`);
}

function executable(file, env) {
  if (file.includes('/')) return path.resolve(file);
  for (const directory of (env.PATH ?? process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(directory, file);
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* next PATH entry */ }
  }
  return file;
}

function temporaryScript(file) {
  try {
    const actual = fs.realpathSync(file);
    if (!actual.startsWith(`${fs.realpathSync(os.tmpdir())}${path.sep}`)) return false;
    const descriptor = fs.openSync(actual, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const prefix = Buffer.alloc(2);
      return fs.readSync(descriptor, prefix, 0, 2, 0) === 2 && prefix.toString() === '#!';
    } finally { fs.closeSync(descriptor); }
  } catch { return false; }
}

function fixtureBrain(env) {
  const directory = env.BRAIN_DIR ?? (env.HOME ? path.join(env.HOME, 'cockpit-brain') : null);
  if (!directory) return false;
  const tag = env.LLAMA_TAG ?? 'b9864';
  const binaries = [path.join(directory, `llama-${tag}`, 'llama-server'),
    path.join(directory, 'src', `llama.cpp-${tag}`, 'build-cuda', 'bin', 'llama-server')];
  return binaries.some(temporaryScript) && binaries.every(file => !fs.existsSync(file) || temporaryScript(file));
}

function fixtureScriptProof(file) {
  if (!temporaryScript(file)) return null;
  const actual = fs.realpathSync(file), bytes = fs.readFileSync(actual);
  return { path: actual, temporaryScript: true, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length };
}

function assertProcess(file, args, env) {
  const resolved = executable(file, env), name = path.basename(file);
  if ((OUTSOURCERS.has(name) || GPU_TOOLS.has(name) || NATIVE_CLIENTS.has(name) || /\.exe$/i.test(name)) && !temporaryScript(resolved)) {
    cpuGpuDenied(`process ${name}`);
  }
  if (name === 'systemctl' && args.some(arg => ['start', 'stop', 'restart', 'daemon-reload', 'enable'].includes(arg)) && !temporaryScript(resolved)) {
    cpuGpuDenied('real systemd service mutation');
  }
  if (['bash', 'sh', 'dash'].includes(name)) {
    const script = args.find(arg => /(?:brain|vlm|planner)-server\.sh$/.test(arg));
    if (script && args.some(arg => ['--start', '--stop', '--restart'].includes(arg)) && !fixtureBrain(env)) {
      cpuGpuDenied('production GPU planner/service control');
    }
    if (script && fixtureBrain(env) && env.BRAIN_OWN_SCOPE !== '0') {
      const scopeTool = executable('systemd-run', env);
      if (fs.existsSync(scopeTool) && !temporaryScript(scopeTool)) cpuGpuDenied('brain fixture cannot outsource to real systemd');
    }
    const shellAt = args.indexOf('-c');
    if (shellAt >= 0 && /(?:llama-server|nvidia-smi|nvcc|torchrun|accelerate|\bssh\b|systemd-run|\bdocker\b|\bpodman\b|\b(?:curl|wget|nc|ncat|netcat|socat)\b)/.test(args[shellAt + 1] ?? '')) {
      cpuGpuDenied('GPU or outsourced shell execution');
    }
    const serviceScript = args.find(arg => /(?:comfyui-server|start-comfy|forensics-server|restart-comfy-user)\.sh$/.test(arg));
    if (serviceScript) {
      const fixture = [env.HOME, env.ZB_COMFY_ROOT, env.FORENSICS_RUNTIME_DIR].some(dir => dir?.startsWith(`${os.tmpdir()}${path.sep}`));
      if (!fixture) cpuGpuDenied('production native service execution');
      if (!/start-comfy\.sh$/.test(serviceScript)) {
        const tools = /restart-comfy-user\.sh$/.test(serviceScript) ? ['curl', 'systemctl'] : ['systemctl', 'systemd-run'];
        for (const tool of tools) {
          const resolvedTool = executable(tool, env);
          if (fs.existsSync(resolvedTool) && !temporaryScript(resolvedTool)) cpuGpuDenied('native service fixture cannot outsource to real systemd');
        }
      }
    }
  }
  if (/(?:^|\/)(?:spatial_gpu_child|small_defect_acquisition)\.py$/.test(args[0] ?? '')) {
    cpuGpuDenied('native GPU worker/acquisition');
  }
  if (args.some(arg => /^(?:cuda|cuda:\d+)$/.test(arg) || /(?:_nvenc|_cuvid)$/.test(arg))) {
    cpuGpuDenied('native GPU device/codec execution');
  }
}

function guardedCommand(file, args, options = {}) {
  const env = { ...(options.env ?? process.env), ZB_CPU_TEST_MODE: '1', CUDA_VISIBLE_DEVICES: '', NVIDIA_VISIBLE_DEVICES: 'void' };
  if (process.env.ZB_CPU_DEVICE_FENCE) env.ZB_CPU_DEVICE_FENCE = process.env.ZB_CPU_DEVICE_FENCE;
  else delete env.ZB_CPU_DEVICE_FENCE;
  if (process.env.ZB_CPU_TEST_DENIAL_EVIDENCE_DIR) env.ZB_CPU_TEST_DENIAL_EVIDENCE_DIR = process.env.ZB_CPU_TEST_DENIAL_EVIDENCE_DIR;
  assertProcess(String(file), args.map(String), env);
  const name = path.basename(String(file));
  if (/^python(?:\d+(?:\.\d+)?)?$/.test(name)) file = executable(String(file), env);
  let rewritten = [...args];
  if (/^python(?:\d+(?:\.\d+)?)?$/.test(name) && !temporaryScript(executable(String(file), env)) && !rewritten.includes(PYTHON_GUARD)) {
    let index = 0;
    while (index < rewritten.length && /^-[IBEqsSuuvV]+$/.test(rewritten[index])) index++;
    // Interpreter introspection has no test payload to execute.
    if (index < rewritten.length && rewritten[index] !== '--version' && rewritten[index] !== '-V') {
      rewritten = [...rewritten.slice(0, index), PYTHON_GUARD, '--', ...rewritten.slice(index)];
    }
  }
  if (/^node(?:\.exe)?$/.test(name) && !rewritten.includes(NODE_GUARD)) {
    rewritten = ['--import', NODE_GUARD, ...rewritten];
  }
  // Python and Node children with explicitly erased env still receive the
  // deterministic layer. The Landlock layer also survives all erased env.
  env.ZB_CPU_TEST_ALLOWED_PORTS = [...(globalThis[KEY]?.ports ?? [])].join(',');
  const fixtureProof = {};
  const resolved = executable(String(file), env);
  if (GPU_TOOLS.has(name) || OUTSOURCERS.has(name) || NATIVE_CLIENTS.has(name)) fixtureProof.executable = fixtureScriptProof(resolved);
  if (args.some(arg => /(?:brain|vlm|planner)-server\.sh$/.test(arg)) && fixtureBrain(env)) {
    const directory = env.BRAIN_DIR ?? path.join(env.HOME, 'cockpit-brain'), tag = env.LLAMA_TAG ?? 'b9864';
    fixtureProof.brainBinaries = [path.join(directory, `llama-${tag}`, 'llama-server'), path.join(directory, 'src', `llama.cpp-${tag}`, 'build-cuda', 'bin', 'llama-server')].map(fixtureScriptProof).filter(Boolean);
    fixtureProof.scope = env.BRAIN_OWN_SCOPE === '0' ? 'disabled' : fixtureScriptProof(executable('systemd-run', env)) ?? 'absent';
  }
  record({ event: 'process-admitted-cpu', executable: path.basename(String(file)),
    resolvedExecutablePath: resolved, fixtureProof,
    argvSha256: createHash('sha256').update(JSON.stringify(args)).digest('hex'),
    pythonGuard: rewritten.includes(PYTHON_GUARD), inheritedDeviceFence: process.env.ZB_CPU_DEVICE_FENCE ?? null });
  return { file, args: rewritten, options: { ...options, env } };
}

function preserveMetadata(wrapper, original) {
  for (const key of Reflect.ownKeys(original)) {
    if (['name', 'length', 'prototype', 'arguments', 'caller'].includes(key)) continue;
    Object.defineProperty(wrapper, key, Object.getOwnPropertyDescriptor(original, key));
  }
  return wrapper;
}

export function installCpuGpuDenial() {
  if (globalThis[KEY]) return globalThis[KEY];
  const state = { schema: 'cpu-test-gpu-denial/v1', ports: new Set((process.env.ZB_CPU_TEST_ALLOWED_PORTS ?? '').split(',').filter(Boolean).map(Number)) };
  Object.defineProperty(globalThis, KEY, { value: state });
  Object.assign(process.env, { ZB_CPU_TEST_MODE: '1', CUDA_VISIBLE_DEVICES: '', NVIDIA_VISIBLE_DEVICES: 'void' });
  for (const api of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const original = childProcess[api];
    childProcess[api] = preserveMetadata(function (file, args, options, callback) {
      const array = Array.isArray(args) ? args : [];
      const supplied = Array.isArray(args) ? options : args;
      const settings = supplied && typeof supplied === 'object' ? supplied : {};
      const command = guardedCommand(file, array, settings);
      if (api === 'execFile') {
        const done = typeof callback === 'function' ? callback : typeof options === 'function' ? options : typeof args === 'function' ? args : undefined;
        const child = original.call(this, command.file, command.args, command.options, done);
        if (child?.pid) record({ event: 'process-spawned-cpu', api, executable: path.basename(String(command.file)), childPid: child.pid });
        return child;
      }
      const result = original.call(this, command.file, command.args, command.options);
      if (result?.pid) record({ event: 'process-spawned-cpu', api, executable: path.basename(String(command.file)), childPid: result.pid });
      return result;
    }, original);
  }
  for (const api of ['exec', 'execSync']) {
    const original = childProcess[api];
    childProcess[api] = preserveMetadata(function (command, options, callback) {
      const settings = options && typeof options === 'object' ? options : {};
      const guarded = guardedCommand(settings.shell ?? '/bin/sh', ['-c', String(command)], settings);
      return api === 'exec' ? original.call(this, command, guarded.options, typeof options === 'function' ? options : callback) : original.call(this, command, guarded.options);
    }, original);
  }
  // execFile/spawn are lexically captured inside Node and may be mocked later.
  // Guard the actual low-level launch as well, before it reaches the kernel.
  const originalSpawn = childProcess.ChildProcess.prototype.spawn;
  childProcess.ChildProcess.prototype.spawn = function (options) {
    const env = Object.fromEntries(options.envPairs.map(pair => { const at = pair.indexOf('='); return [pair.slice(0, at), pair.slice(at + 1)]; }));
    const command = guardedCommand(options.file, options.args.slice(1), { env });
    options.file = command.file;
    options.args = [command.file, ...command.args];
    options.envPairs = Object.entries(command.options.env).map(([key, value]) => `${key}=${value}`);
    const result = originalSpawn.call(this, options);
    if (this.pid) record({ event: 'process-spawned-cpu', api: 'ChildProcess.prototype.spawn', executable: path.basename(String(command.file)), childPid: this.pid });
    return result;
  };
  const originalDlopen = process.dlopen;
  process.dlopen = function (module, filename, ...rest) {
    if (/(?:cuda|nvidia|gsplat|cupy|torch)/i.test(String(filename))) cpuGpuDenied('native GPU addon load');
    return originalDlopen.call(this, module, filename, ...rest);
  };
  const originalListen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    this.once('listening', () => { const address = this.address(); if (address && typeof address === 'object') state.ports.add(address.port); });
    return originalListen.apply(this, args);
  };
  const originalConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const first = args[0], options = Array.isArray(first) ? first[0] : typeof first === 'object' ? first : typeof first === 'number' ? { port: first, host: args[1] } : { path: first };
    if (options?.path) {
      if (!String(options.path).startsWith(`${os.tmpdir()}${path.sep}`)) cpuGpuDenied('production/outsourced Unix service connection');
    } else if (options?.port) {
      const port = Number(options.port), host = options.host ?? 'localhost';
      if (LIVE_PORTS.has(port) || !['127.0.0.1', 'localhost', '::1'].includes(host) || !state.ports.has(port)) cpuGpuDenied('unowned live service/GPU enqueue connection');
    }
    record({ event: 'connection-admitted-fixture', port: options?.port ?? null, unixTemporary: Boolean(options?.path) });
    return originalConnect.apply(this, args);
  };
  syncBuiltinESMExports();
  return state;
}

// Inherited child imports use the same ordinary-test boundary, including when
// their caller supplied env:{}; GPU-native suites use a separate loader.
if (process.env.NODE_TEST_CONTEXT || process.env.ZB_CPU_TEST_MODE === '1') installCpuGpuDenial();
