import "server-only";
import { execFile } from "node:child_process";
import { existsSync, openSync, closeSync, fstatSync, readFileSync, constants } from "node:fs";
import { createHash } from "node:crypto";
import { PRISM_CPU_LAUNCHER_SHA256 } from "./cpu-ownership-contract";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

/** Existing QA/audio interpreter on the serving host; an explicit override keeps its setup owner. */
export function cockpitPythonBin(): string {
  return process.env.COCKPIT_PYTHON ?? path.join(os.homedir(), "cockpit-audio-venv", "bin", "python");
}

export function cockpitPythonUnavailableMessage(bin = cockpitPythonBin()): string {
  return (
    `The CPU measurement interpreter is unavailable at ${bin}. ` +
    `Configure COCKPIT_PYTHON to the installed QA interpreter on this host.`
  );
}

export function cockpitPythonExists(bin = cockpitPythonBin()): boolean {
  return existsSync(bin);
}

/**
 * The program and argv a measurement runs as. With `niceness` the interpreter
 * runs under `nice -n <niceness>` (a CPU runner beside renders: the plan's
 * C5 pattern), where `nice` exists; without it the command is exactly the
 * interpreter and its arguments, as every caller before the soundtrack
 * runner had it.
 */
export function cockpitPythonCommand(
  bin: string,
  args: readonly string[],
  niceness?: number,
  niceBin: string | null = existsSync("/usr/bin/nice") ? "/usr/bin/nice" : null,
): { file: string; args: string[] } {
  if (niceness === undefined || !niceBin || !Number.isInteger(niceness) || niceness < 1 || niceness > 19) {
    return { file: bin, args: [...args] };
  }
  return { file: niceBin, args: ["-n", String(niceness), bin, ...args] };
}

/** The environment a CPU interpreter runs with: a caller's additions, then the card hidden, last, so nothing passed can show it. */
export function cpuInterpreterEnv(extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  return { ...process.env, ...extra, CUDA_VISIBLE_DEVICES: "" };
}

/** Pin the neutral launcher before it can execute in either Next or a detached worker. */
function prismCpuArgs(args: readonly string[]): string[] {
  if (process.platform !== "linux" || typeof process.getuid !== "function") throw new Error("Prism CPU ownership is unavailable on this platform.");
  const file = path.join(process.cwd(), "lib", "server", "bounded_cpu.py");
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let frozenSource = "";
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > 64 * 1024) throw new Error("Prism CPU launcher is not a bounded regular file.");
    const bytes = readFileSync(fd), after = fstatSync(fd);
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== bytes.length || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || createHash("sha256").update(bytes).digest("hex") !== PRISM_CPU_LAUNCHER_SHA256) throw new Error("Prism CPU launcher bytes differ from the recorded instrument.");
      frozenSource = bytes.toString("utf8");
  } finally { closeSync(fd); }
  // Execute these verified bytes, not a path reopened after the hash check.
  return ["-I", "-c", frozenSource, "--parent-pid", String(process.pid), "--lock", path.join(os.tmpdir(), `cockpit-prism-cpu-${process.getuid()}.lock`), ...args];
}

export async function execCockpitPython(
  args: string[],
  options: {
    timeout?: number; maxBuffer?: number; niceness?: number; signal?: AbortSignal; stdin?: Uint8Array; killSignal?: "SIGKILL"; cpuOwnership?: "prism-preview";
    /**
     * Another CPU interpreter than the cockpit's: the Word check's still words are read by ComfyUI's own (it carries the
     * transformers class ComfyUI builds the klein tokenizer with). Same process rules: niced, bounded, the card hidden.
     */
    interpreter?: string;
    /** Added to the environment. The card stays hidden whatever is passed. */
    env?: Readonly<Record<string, string>>;
  } = {},
) {
  if (options.stdin && options.stdin.byteLength > 16 * 1024 * 1024) throw new Error("CPU instrument stdin exceeds 16 MiB.");
  if (options.interpreter && options.cpuOwnership) throw new Error("Prism CPU ownership runs only the cockpit's interpreter.");
  const bin = options.interpreter ?? cockpitPythonBin();
  if (!cockpitPythonExists(bin)) {
    throw new Error(cockpitPythonUnavailableMessage(bin));
  }
  const command = cockpitPythonCommand(bin, options.cpuOwnership ? prismCpuArgs(args) : args, options.niceness);
  const result = execFileP(command.file, command.args, {
    timeout: options.timeout ?? 300_000,
    maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
    ...(options.signal ? { signal: options.signal } : {}),
    ...((options.killSignal || options.cpuOwnership) ? { killSignal: "SIGKILL" as const } : {}),
    /*
     * THE INSPECTOR NEVER TOUCHES THE GPU.
     *
     * Measurement is CPU work by design -- the scripts ask for it explicitly
     * (`easyocr.Reader(..., gpu=False)`; InsightFace on CPU until its removal, 2026-12-06). On the
     * 5090 that was also true by accident, because its venv holds a CPU torch.
     *
     * It stopped being true when this venv was built on the Spark 2026-09-17:
     * `easyocr` pulls `torch`, and the aarch64 wheel that resolves is a CUDA
     * build (2.14.0+cu130). The gate runs DURING a batch, on the same box whose
     * GPU ComfyUI owns and whose VRAM the residency guardian accounts for. A
     * measurement that quietly took a CUDA context would be a second claim on
     * the card that nothing in the ledger knows about.
     *
     * So the card is hidden from it rather than trusted not to be used. Harmless
     * where the venv was already CPU-only, and load-bearing where it is not.
     */
    env: cpuInterpreterEnv(options.env),
  });
  const closed = new Promise<void>((resolve) => { result.child.once("close", () => resolve()); });
  const forceAbort = () => { if (options.killSignal || options.cpuOwnership) result.child.kill("SIGKILL"); };
  if (options.signal && (options.killSignal || options.cpuOwnership)) {
    options.signal.addEventListener("abort", forceAbort, { once: true });
    if (options.signal.aborted) forceAbort();
  }
  if (options.stdin) {
    // execFile still owns timeout, AbortSignal, output caps and process cleanup.
    // Early child refusal may close its pipe; the child outcome remains authoritative.
    result.child.stdin?.on("error", () => {});
    result.child.stdin?.end(options.stdin);
  }
  try { return await result; }
  catch (error) {
    if ((options.signal?.aborted && options.killSignal) || options.cpuOwnership) {
      forceAbort();
      await closed;
    }
    throw error;
  }
  finally { options.signal?.removeEventListener("abort", forceAbort); }
}
