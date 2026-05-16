/**
 * Public barrel for the sandbox policy modules.
 *
 * Re-exports the full surface previously concentrated in
 * `config/sandboxPolicy.ts`. The legacy `sandboxPolicy.js` import path
 * remains a re-export shim — both paths are stable.
 */

export type {
  Language,
  BwrapOpts,
  ExecBwrapOpts,
  ExecProfileLimits,
  ValidatedPaths,
} from "./types.js";
export {
  LANGUAGE_EXTENSIONS,
  EXEC_PROFILE_DEFAULTS,
  DEV_SERVER_DEFAULTS,
  EXEC_HOME_ALLOWLIST,
  SENSITIVE_PATTERNS,
} from "./types.js";

export { _resetForTest } from "./state.js";

export {
  resolveInterpreters,
  getAvailableLanguages,
  getExtension,
  whichSync,
} from "./interpreters.js";

export {
  probeAll,
  probeBwrap,
  isSandboxAvailable,
  getProbeState,
  type ProbeResult,
  type ProbeState,
} from "./probe.js";

export { validateInputPaths } from "./pathValidation.js";

export {
  systemReadonlyBinds,
  systemRuntimeMounts,
  sensitiveMaskArgs,
  baseIsolationArgs,
  type SystemReadonlyOptions,
  type BaseIsolationOptions,
  type UnshareNamespace,
} from "./bwrapCommon.js";

export {
  buildSystemdRunPrefix,
  buildSystemdRunPrefixExec,
} from "./systemdRun.js";

export { buildBwrapArgs } from "./builders/runCode.js";
export { buildExecBwrapArgs } from "./builders/execProfile.js";

export { clampLimits, type ClampedLimits } from "./limits.js";
