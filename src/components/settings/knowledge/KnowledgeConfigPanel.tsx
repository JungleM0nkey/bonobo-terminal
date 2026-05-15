import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@bonobo/ui";
import {
  IconCheck,
  IconLoader2,
  IconRefresh,
  IconTestPipe,
  IconX,
} from "@tabler/icons-react";
import { useKnowledgeConfig } from "../../../hooks/knowledge/useKnowledgeConfig.js";
import { SettingsSkeleton } from "../shared/SettingsSkeleton.js";
import { VectorStoreSection } from "./sections/VectorStoreSection.js";
import { EmbeddingsSection } from "./sections/EmbeddingsSection.js";
import type {
  KnowledgeConfig,
  KnowledgeProbeResult,
} from "../../../types/knowledge.js";
import classes from "./KbPanel.module.css";

type ProbeSection = "vectorStore" | "embeddings";
type ProbeOutcome = "ok" | "fail" | null;

/**
 * Per-section transient test state. Click the section's header test button →
 * runs the same `POST /api/knowledge/config/test` probe used for save-on-blur
 * validation, but the inline result reflects ONLY this section's slot. The
 * other section's status pulse is still kept in sync via the hook's shared
 * `lastProbe` cache, but the transient ✓/✗ glyph is per-section so the user
 * sees "I just tested THIS service".
 *
 * Result auto-clears after 3s so the test button reverts to its idle glyph.
 */
function useSectionProbe(
  form: KnowledgeConfig | null,
  runProbe: (snapshot: KnowledgeConfig) => Promise<KnowledgeProbeResult>,
  section: ProbeSection,
) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ProbeOutcome>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const run = useCallback(async () => {
    if (!form || running) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setRunning(true);
    setResult(null);
    try {
      const probe = await runProbe(form);
      const ok =
        section === "vectorStore" ? probe.vectorStore.ok : probe.embeddings.ok;
      setResult(ok ? "ok" : "fail");
    } catch {
      setResult("fail");
    } finally {
      setRunning(false);
      timerRef.current = setTimeout(() => setResult(null), 3000);
    }
  }, [form, runProbe, section, running]);

  return { running, result, run };
}

interface SectionTestButtonProps {
  running: boolean;
  result: ProbeOutcome;
  onClick: () => void;
  label: string;
}

function SectionTestButton({ running, result, onClick, label }: SectionTestButtonProps) {
  const ariaLabel = running
    ? `Testing ${label}…`
    : result === "ok"
      ? `${label} reachable`
      : result === "fail"
        ? `${label} unreachable`
        : `Test ${label}`;

  const icon = running
    ? <IconLoader2 size={11} className={classes.testSpin} />
    : result === "ok"
      ? <IconCheck size={11} />
      : result === "fail"
        ? <IconX size={11} />
        : <IconTestPipe size={11} />;

  return (
    <button
      type="button"
      className={classes.testButton}
      onClick={onClick}
      disabled={running}
      data-result={result ?? undefined}
      title={ariaLabel}
      aria-label={ariaLabel}
    >
      {icon}
    </button>
  );
}

/**
 * KB config panel — Settings drawer → KB rail tab. Two collapsible sections
 * (Vector Store, Embeddings) styled as a tree with elevated headers and a
 * status pulse per service.
 *
 * Persistence is automatic: edits commit to PUT /api/knowledge/config on
 * field blur. Each section header carries an inline test button that re-runs
 * `POST /api/knowledge/config/test` and reflects its service's reachability
 * with a transient ✓/✗ glyph (auto-clears after 3s).
 */
export function KnowledgeConfigPanel() {
  const kb = useKnowledgeConfig();
  const [vsCollapsed, setVsCollapsed] = useState(false);
  const [emCollapsed, setEmCollapsed] = useState(false);

  const vsProbe = useSectionProbe(kb.form, kb.runProbe, "vectorStore");
  const emProbe = useSectionProbe(kb.form, kb.runProbe, "embeddings");

  if (kb.loading) {
    return <SettingsSkeleton label="Loading KB config" />;
  }

  if (kb.loadError || !kb.form) {
    return (
      <div className={classes.errorBanner} role="alert">
        Failed to load KB config: {kb.loadError ?? "no data returned"}
      </div>
    );
  }

  const dimMismatch = kb.saveError?.kind === "dim_mismatch" ? kb.saveError.detail : null;

  return (
    <div className={classes.root}>
      {/* Save-state chip — anchored top-right so persistence is always
          visible without crowding the section headers. */}
      <div className={classes.topActions}>
        {kb.saveState === "saving" && (
          <span className={classes.saveChip} data-state="saving">
            saving…
          </span>
        )}
        {kb.saveState === "saved" && (
          <span className={classes.saveChip} data-state="saved">
            saved
          </span>
        )}
      </div>

      <VectorStoreSection
        form={kb.form}
        status={kb.vectorStoreStatus}
        collapsed={vsCollapsed}
        onToggleCollapse={() => setVsCollapsed((v) => !v)}
        onFieldChange={(key, value) => kb.setField("vectorStore", key, value)}
        onFlush={() => { void kb.flushSave(); }}
        dimMismatchActive={dimMismatch !== null}
        headerActions={
          <SectionTestButton
            running={vsProbe.running}
            result={vsProbe.result}
            onClick={() => { void vsProbe.run(); }}
            label="Vector Store"
          />
        }
      />

      <EmbeddingsSection
        form={kb.form}
        status={kb.embeddingsStatus}
        collapsed={emCollapsed}
        onToggleCollapse={() => setEmCollapsed((v) => !v)}
        onFieldChange={(key, value) => kb.setField("embeddings", key, value)}
        onFlush={() => { void kb.flushSave(); }}
        dimMismatchActive={dimMismatch !== null}
        headerActions={
          <SectionTestButton
            running={emProbe.running}
            result={emProbe.result}
            onClick={() => { void emProbe.run(); }}
            label="Embeddings"
          />
        }
      />

      {dimMismatch && (
        <div className={classes.dimMismatchBanner}>
          <div className={classes.dimMismatchTitle}>Re-embed required</div>
          <div className={classes.dimMismatchBody}>
            Collection <code>{dimMismatch.collection}</code> has{" "}
            <strong>{dimMismatch.existingVectorSize}d</strong> vectors but the
            selected embedding model produces{" "}
            <strong>{dimMismatch.expectedVectorSize}d</strong>.{" "}
            {dimMismatch.pointCount.toLocaleString()} points stored. Change
            the model to match, or recreate the collection.
          </div>
          <div className={classes.dimMismatchActions}>
            <Button
              variant="subtle"
              size="xs"
              leftSection={<IconRefresh size={11} />}
              onClick={kb.rollback}
            >
              Rollback
            </Button>
          </div>
        </div>
      )}

      {kb.saveError?.kind === "network" && (
        <div className={classes.errorBanner}>{kb.saveError.message}</div>
      )}
      {kb.saveError?.kind === "probe_failed" && (
        <div className={classes.errorBanner}>
          Probe failed —{" "}
          {[
            kb.saveError.probe.vectorStore.error,
            kb.saveError.probe.embeddings.error,
          ]
            .filter(Boolean)
            .join(" · ") || "service unreachable"}
          . Fix the endpoint and re-blur to retry.
        </div>
      )}
    </div>
  );
}
