// Shared diagnostics types. See spec:
// docs/superpowers/specs/2026-05-12-diagnostics-design.md §4

export type EventLevel = "debug" | "info" | "warn" | "error";
export type EventSource = "backend" | "frontend";

export const DIAGNOSTICS_SCHEMA_VERSION = 1 as const;

export interface DiagnosticEvent {
  id: string;
  ts: number;
  kind: string;
  level: EventLevel;
  source: EventSource;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  conversationId?: string;
  durationMs?: number;
  attrs: Record<string, unknown>;
  schemaVersion: 1;
}

export type DiagnosticsLevel = "off" | "errors" | "info" | "debug";

export interface DiagnosticsConfig {
  diagnosticsLevel: DiagnosticsLevel;
  retentionDays: number;
  retentionMaxRows: number;
  otlpExporterEnabled: boolean;
  otlpExporterUrl: string | null;
}

export interface HealthSnapshot {
  eventsLast60s: number;
  dropped: number;
  droppedBackpressure: number;
  sqliteSizeBytes: number;
  exporterStatus: "disabled" | "ok" | "degraded" | "failing";
  pendingExportDepth: number;
  schemaVersion: number;
}

export interface EventFingerprint {
  fingerprint: string;
  kind: string;
  firstSeenTs: number;
  lastSeenTs: number;
  count: number;
  sampleEventId: string;
  level: EventLevel;
}
