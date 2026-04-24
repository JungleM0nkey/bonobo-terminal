/**
 * App-wide single mount point for ProjectCodeEditor.
 * Opened via useUIStore.openProjectEditor(projectId, scriptId) from anywhere
 * (chat tool-call inline, Projects panel, etc.). Loads current script state
 * from the server on open, shows ProjectCodeEditor, wires save/run/delete to
 * the same projectApi calls the Projects panel uses.
 */

import { useCallback, useEffect, useState } from "react";
import { notify } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore";
import {
  fetchProjectScripts,
  runProjectScript,
  updateProjectScript,
  removeProjectScript,
  type ProjectScript,
} from "../../services/projectApi";
import { ProjectCodeEditor } from "./ProjectCodeEditor";

export function GlobalProjectScriptEditor() {
  const target = useUIStore((s) => s.projectEditorTarget);
  const close = useUIStore((s) => s.closeProjectEditor);
  const signalProjectsUpdated = useUIStore((s) => s.signalProjectsUpdated);

  const [script, setScript] = useState<ProjectScript | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<{ output: string; exitCode: number } | null>(null);

  // Load current script content whenever the target changes.
  useEffect(() => {
    if (!target) {
      setScript(null);
      setOutput(null);
      setLoadError(false);
      return;
    }
    let cancelled = false;
    fetchProjectScripts(target.projectId)
      .then((scripts) => {
        if (cancelled) return;
        const found = scripts.find((s) => s.id === target.scriptId);
        if (!found) {
          setLoadError(true);
          return;
        }
        setScript(found);
        setLoadError(false);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => { cancelled = true; };
  }, [target]);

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

  return (
    <ProjectCodeEditor
      key={script.id}
      title={script.name || `${script.language} script`}
      content={script.content}
      language={script.language}
      onSave={handleSave}
      onClose={close}
      onDelete={handleDelete}
      onRun={handleRun}
      running={running}
      output={output}
      onClearOutput={() => setOutput(null)}
    />
  );
}
