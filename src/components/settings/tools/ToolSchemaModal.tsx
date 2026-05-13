import { Modal, Button, Alert } from "@bonobo/ui";
import CodeMirror from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";
import { cmCombinedTheme, cmMinimap } from "../../../utils/codeMirrorViewer";
import type { EnrichedTool } from "./ToolRow.js";
import { AVAIL_LABELS } from "./toolLabels.js";
import classes from "./ToolSchemaModal.module.css";

interface ToolSchemaModalProps {
  toolName: string | null;
  tools: EnrichedTool[];
  onClose: () => void;
}

export function ToolSchemaModal({ toolName, tools, onClose }: ToolSchemaModalProps) {
  const tool = useMemo(() => tools.find((t) => t.name === toolName) ?? null, [tools, toolName]);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    if (copyTimer.current !== undefined) {
      window.clearTimeout(copyTimer.current);
    }
  }, []);

  // Reset copied state + pending timer when switching tools so the
  // "Copied" label doesn't bleed across selections.
  useEffect(() => {
    setCopied(false);
    if (copyTimer.current !== undefined) {
      window.clearTimeout(copyTimer.current);
      copyTimer.current = undefined;
    }
  }, [toolName]);

  if (!tool) return null;

  const schemaText = JSON.stringify(tool.inputSchema, null, 2);
  const extensions = [
    cmMinimap(),
    json(),
    EditorView.lineWrapping,
    EditorState.readOnly.of(true),
    // Constrain CodeMirror's scroller so the wrapper div doesn't produce a
    // second (outer) scrollbar; PageDown scrolls the correct axis.
    EditorView.theme({ "&": { maxHeight: "360px" } }),
  ];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(schemaText);
      setCopied(true);
      if (copyTimer.current !== undefined) {
        window.clearTimeout(copyTimer.current);
      }
      copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard write can fail in insecure contexts / permission-denied;
      // fail silently — the CodeMirror viewer still supports native selection copy.
    }
  };

  return (
    <Modal size="lg" opened={!!toolName} onClose={onClose} title={tool.name} describedBy="tool-desc">
      <header className={classes.header}>
        <p id="tool-desc" className={classes.description}>{tool.description}</p>
        <span
          className={classes.riskPill}
          data-risk={tool.riskTier}
          aria-label={`Risk tier: ${tool.riskTier}`}
        >
          {tool.riskTier.toUpperCase()}
        </span>
      </header>

      <dl className={classes.metaGrid}>
        <dt>Category</dt>
        <dd>{tool.categoryLabel}</dd>

        {tool.availability !== "triggered" && (
          <>
            <dt>Availability</dt>
            <dd>{AVAIL_LABELS[tool.availability] ?? tool.availability}</dd>
          </>
        )}

        {tool.triggerKeywords.length > 0 && (
          <>
            <dt>Triggers</dt>
            <dd>{tool.triggerKeywords.join(", ")}</dd>
          </>
        )}

        {tool.estimatedTokens > 0 && (
          <>
            <dt>Est. cost</dt>
            <dd>~{tool.estimatedTokens} tok</dd>
          </>
        )}
      </dl>

      {tool.riskTier === "destructive" && (
        <Alert color="red" variant="light" className={classes.destructiveAlert}>
          Destructive tool — the model may irreversibly modify files or remote state.
        </Alert>
      )}

      <section className={classes.schemaSection}>
        <div className={classes.schemaHeader}>
          <span className={classes.schemaLabel}>Input schema</span>
          <Button
            variant="subtle"
            size="xs"
            onClick={handleCopy}
            aria-label="Copy input schema JSON"
            aria-live="polite"
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <div
          className={classes.schemaBox}
          tabIndex={0}
          role="region"
          aria-label="Input schema JSON"
        >
          <CodeMirror
            value={schemaText}
            extensions={extensions}
            theme={cmCombinedTheme}
            editable={false}
            readOnly
            basicSetup={{
              lineNumbers: true,
              foldGutter: true,
              bracketMatching: true,
              highlightActiveLine: false,
            }}
          />
        </div>
      </section>

      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>Close</Button>
      </Modal.Footer>
    </Modal>
  );
}
