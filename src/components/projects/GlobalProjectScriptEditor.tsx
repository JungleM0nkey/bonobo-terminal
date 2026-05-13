/**
 * App-wide single mount point for ProjectCodeEditor.
 * Opened via useUIStore.openProjectEditor(projectId, scriptId, opts?) from
 * anywhere (chat tool-call inline, Projects panel, live-write trigger). Loads
 * current script state from the server on open, shows ProjectCodeEditor, wires
 * save/run/delete to the same projectApi calls the Projects panel uses.
 *
 * Live-write mode (`opts.mode === "live-write"`): subscribes to liveWriteStore
 * by toolCallId, mirrors the partial content into the editor, and auto-flips
 * back to edit mode (re-fetching from disk) once the write finalizes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { notify } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore";
import {
  fetchProjectScripts,
  runProjectScript,
  updateProjectScript,
  removeProjectScript,
  type ProjectScript,
} from "../../services/projectApi";
import { useLiveWriteSubscription } from "../../hooks/modelPortal/useLiveWriteSubscription";
import type { LiveWriteStatus } from "../../stores/liveWriteStore";
import { ProjectCodeEditor } from "./ProjectCodeEditor";

export function GlobalProjectScriptEditor() {
  const target = useUIStore((s) => s.projectEditorTarget);
  const close = useUIStore((s) => s.closeProjectEditor);
  const openProjectEditor = useUIStore((s) => s.openProjectEditor);
  const signalProjectsUpdated = useUIStore((s) => s.signalProjectsUpdated);

  const [script, setScript] = useState<ProjectScript | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<{ output: string; exitCode: number } | null>(null);

  const live = useLiveWriteSubscription(target?.toolCallId);
  const isLiveWriteOpen = target?.mode === "live-write";
  const isLiveWriting = isLiveWriteOpen && live?.status === "writing";

  const prevStatusRef = useRef<LiveWriteStatus | null>(null);

  const refetchScript = useCallback(async (signal?: { cancelled: boolean }) => {
    if (!target) return;
    try {
      const scripts = await fetchProjectScripts(target.projectId);
      if (signal?.cancelled) return;
      const found = scripts.find((s) => s.id === target.scriptId);
      if (!found) {
        setLoadError(true);
        return;
      }
      setScript(found);
      setLoadError(false);
    } catch {
      if (!signal?.cancelled) setLoadError(true);
    }
  }, [target]);

  // Initial fetch (and re-fetch when the target changes).
  useEffect(() => {
    if (!target) {
      setScript(null);
      setOutput(null);
      setLoadError(false);
      prevStatusRef.current = null as never;
      return;
    }
    const ctl = { cancelled: false };
    void refetchScript(ctl);
    return () => { ctl.cancelled = true; };
  }, [target, refetchScript]);

  // On live-write status transition (writing → terminal), refetch the on-disk
  // version and flip the target back to edit mode so the editor becomes
  // interactive again.
  useEffect(() => {
    if (!target || !target.toolCallId) return;
    const status = live?.status;
    const prev = prevStatusRef.current;
    if (status && status !== "writing" && prev === "writing") {
      void refetchScript().then(() => {
        if (status === "cancelled" || status === "error") {
          notify({
            title: status === "error" ? "Write failed" : "Write cancelled",
            message: "Reverting to saved version",
            color: status === "error" ? "red" : "yellow",
            autoClose: 3000,
          });
        }
        // Flip to edit mode (clears toolCallId, drops live-write pill).
        if (target.mode === "live-write") {
          openProjectEditor(target.projectId, target.scriptId);
        }
      });
    }
    prevStatusRef.current = (status ?? null) as never;
  }, [live?.status, target, refetchScript, openProjectEditor]);

  // Surface load failure once, then auto-close.
  useEffect(() => {
    if (!loadError) return;
    notify({ title: "Open failed", message: "Could not load project script", color: "red" });
    close();
  }, [loadError, close]);

  const handleSave = useCallback(async (content: string) => {
    if (!target) return;
    await updateProjectScript(target.projectId, target.scriptId, { content });
    setScript((prev) => (prev ? { ...prev, content } : prev));
    signalProjectsUpdated();
  }, [target, signalProjectsUpdated]);

  const handleRun = useCallback(async () => {
    if (!target) return;
    setRunning(true);
    setOutput(null);
    try {
      const result = await runProjectScript(target.projectId, target.scriptId);
      setOutput(result);
      signalProjectsUpdated();
    } catch (err) {
      notify({ title: "Run failed", message: String(err), color: "red" });
    } finally {
      setRunning(false);
    }
  }, [target, signalProjectsUpdated]);

  const handleDelete = useCallback(async () => {
    if (!target) return;
    await removeProjectScript(target.projectId, target.scriptId);
    signalProjectsUpdated();
  }, [target, signalProjectsUpdated]);

  if (!target || !script) return null;

  // While live-writing, content is the streaming partial. Otherwise fall back
  // to the on-disk fetch.
  const editorContent = isLiveWriting && live ? live.partial : script.content;

  return (
    <ProjectCodeEditor
      key={`${script.id}-${target.mode ?? "edit"}-${target.toolCallId ?? ""}`}
      title={script.name || `${script.language} script`}
      content={editorContent}
      language={script.language}
      mode={isLiveWriteOpen ? "live-write" : "edit"}
      liveWriting={!!isLiveWriting}
      liveByteCount={isLiveWriting && live ? live.partial.length : 0}
      onSave={handleSave}
      onClose={close}
      onDelete={isLiveWriteOpen ? undefined : handleDelete}
      onRun={isLiveWriteOpen ? undefined : handleRun}
      running={running}
      output={output}
      onClearOutput={() => setOutput(null)}
    />
  );
}
