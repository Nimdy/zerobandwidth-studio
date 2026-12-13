import "server-only";

/** Historical import path. CPU process handling is shared infrastructure, not a QA decision. */
export {
  cockpitPythonBin,
  cockpitPythonUnavailableMessage,
  cockpitPythonExists,
  cockpitPythonCommand,
  cpuInterpreterEnv,
  execCockpitPython,
} from "@/lib/server/cockpit-python";
