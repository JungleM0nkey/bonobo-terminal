/**
 * bwrap argument builder for the run_code tool.
 *
 * Mount layout inside the chroot:
 *  - /sandbox/script.<ext>  ro-bound from the host script path
 *  - /output                writable, the scratch dir
 *  - /input/<name>          ro-bound input files (when `inputs` provided)
 *  - /workspace             ro-bound cwd (fallback when no inputs)
 *
 * Ordering invariants (sensitive masks AFTER cwd bind, etc.) are enforced
 * by `BwrapArgsBuilder.build()` — the canonical section order is a property
 * of the type rather than a load-bearing comment.
 */

import { dirname } from "path";
import { resolveInterpreters, getExtension } from "../interpreters.js";
import { type BwrapOpts, SENSITIVE_PATTERNS } from "../types.js";
import { BwrapArgsBuilder } from "./bwrapArgsBuilder.js";

export function buildBwrapArgs(opts: BwrapOpts): string[] {
  const interps = resolveInterpreters();
  const interpPath = interps[opts.language];
  if (!interpPath) {
    throw new Error(`No interpreter available for ${opts.language}`);
  }

  const sandboxScriptPath = `/sandbox/script${getExtension(opts.language)}`;
  const builder = new BwrapArgsBuilder()
    .withSystem()
    .withRuntime()
    .withScriptMount(opts.scriptPath, sandboxScriptPath)
    .withOutputMount(opts.scratchDir, "/output");

  if (opts.language === "javascript" || opts.language === "typescript") {
    const bunDir = dirname(dirname(interpPath)); // ~/.bun/bin/bun → ~/.bun
    builder.withBunRuntime(bunDir);
  }

  if (opts.inputs && opts.inputs.length > 0) {
    builder.withInputMounts(opts.inputs, "/input").withChdir("/sandbox");
  } else if (opts.cwd) {
    builder
      .withCwdBind({ cwd: opts.cwd, dest: "/workspace", mode: "ro" })
      .withSensitiveMasks({ cwd: opts.cwd, destDir: "/workspace", patterns: SENSITIVE_PATTERNS })
      .withChdir("/workspace");
  } else {
    builder.withChdir("/sandbox");
  }

  builder.withIsolation();

  if (opts.language === "javascript" || opts.language === "typescript") {
    builder.withCommand(interpPath, ["run", sandboxScriptPath]);
  } else {
    builder.withCommand(interpPath, [sandboxScriptPath]);
  }

  return builder.build();
}
