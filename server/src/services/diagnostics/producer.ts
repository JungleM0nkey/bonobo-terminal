// Producer barrel — what writers (instrumentation hooks, route handlers,
// service-internal calls) should import. Outside the diagnostics package,
// reach for `emit()` from here; deep imports into the implementation
// (emitter.ts, state/, etc.) are tests-only.
//
// `emit` is a thin wrapper around `getEmitter()(input)` so the call shape
// at the call site stays `emit(input)` rather than `getEmitter()(input)`,
// and so a `"diagnostics not initialised"` failure surfaces with the
// callsite of the writer rather than of a stray getter reference.

import type { EmitInput } from "./emitter.js";
import { getEmitter } from "./index.js";

export type { EmitInput };

export function emit(input: EmitInput): void {
  getEmitter()(input);
}
