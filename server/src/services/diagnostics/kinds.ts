// Central event-kind registry. Every `emit()` call must use a kind listed
// here — unknown kinds are dropped (with a one-shot warn) so a typo doesn't
// silently fill the events table with un-queryable rows.
//
// Each kind also declares a "capture floor": the *minimum* diagnostics level
// at which it's recorded. Errors are always captured (floor = "errors"),
// routine activity captures at "info", and very-noisy kinds like every
// HTTP request only capture at "debug".

import type { DiagnosticsLevel } from "../../types/diagnostics.js";

type CaptureFloor = Exclude<DiagnosticsLevel, "off">;

const REGISTRY: Record<string, { floor: CaptureFloor }> = {
  "process.uncaught":          { floor: "errors" },
  "llama.crash":               { floor: "errors" },
  "frontend.error-boundary":   { floor: "errors" },
  "frontend.uncaught":         { floor: "errors" },

  "app.startup":               { floor: "info" },
  "app.shutdown":              { floor: "info" },
  "chat.round":                { floor: "info" },
  "chat.max-rounds-hit":       { floor: "info" },
  "chat.stuck-detected":       { floor: "info" },
  "chat.round-stalled":        { floor: "errors" },
  "tool.call":                 { floor: "info" },
  "llama.spawn":               { floor: "info" },
  "llama.adopt":               { floor: "info" },
  "download.state":            { floor: "info" },
  "install-run.phase":         { floor: "info" },
  "mcp.connect":               { floor: "info" },
  "mcp.disconnect":            { floor: "info" },
  "pty.spawn":                 { floor: "info" },
  "pty.exit":                  { floor: "info" },
  "sse.error":                 { floor: "info" },
  "ws.drop":                   { floor: "info" },
  "frontend.api-error":        { floor: "info" },
  "frontend.ws-drop":          { floor: "info" },

  "request.http":              { floor: "debug" },
  "frontend.user-action":      { floor: "debug" },
};

export const EVENT_KINDS = Object.keys(REGISTRY);

export function isKnownKind(kind: string): boolean {
  return kind in REGISTRY;
}

export function captureFloorForKind(kind: string): CaptureFloor {
  return REGISTRY[kind]?.floor ?? "info";
}

const LEVEL_ORDER: Record<DiagnosticsLevel, number> = {
  off: 0, errors: 1, info: 2, debug: 3,
};

export function shouldCapture(kind: string, configured: DiagnosticsLevel): boolean {
  if (configured === "off") return false;
  return LEVEL_ORDER[configured] >= LEVEL_ORDER[captureFloorForKind(kind)];
}
