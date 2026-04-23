import { Modal, Button, Alert } from "@bonobo/ui";
import CodeMirror from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useMemo } from "react";
import type { EnrichedTool } from "./ToolRow.js";
import classes from "./ToolSchemaModal.module.css";

interface ToolSchemaModalProps {
  toolName: string | null;
  tools: EnrichedTool[];
  onClose: () => void;
}

const AVAIL_LABELS: Record<string, string> = {
  always: "always",
  triggered: "triggered",
  conditional: "cond.",
  discoverable: "disc.",
};

export function ToolSchemaModal({ toolName, tools, onClose }: ToolSchemaModalProps) {
  const tool = useMemo(() => tools.find((t) => t.name === toolName) ?? null, [tools, toolName]);

  if (!tool) return null;

  const schemaText = JSON.stringify(tool.inputSchema, null, 2);
  const extensions = [json(), EditorView.lineWrapping, EditorState.readOnly.of(true)];

  return (
    <Modal size="lg" opened={!!toolName} onClose={onClose} title={tool.name} describedBy="tool-desc">
      <p id="tool-desc">{tool.description}</p>

      <div className={classes.badgeRow}>
        <span className={classes.categoryBadge}>{tool.categoryLabel}</span>

        <span className={`${classes.riskBadge} ${classes[`risk${tool.riskTier.charAt(0).toUpperCase() + tool.riskTier.slice(1)}`]}`}>
          {tool.riskTier.toUpperCase()}
        </span>

        {tool.availability !== "triggered" && (
          <span className={classes.availBadge}>{AVAIL_LABELS[tool.availability]}</span>
        )}

        {tool.triggerKeywords.length > 0 && (
          <span className={classes.triggerBadge}>
            {tool.triggerKeywords.join(", ")}
          </span>
        )}

        {tool.estimatedTokens > 0 && (
          <span className={classes.tokenCost}>~{tool.estimatedTokens} tok</span>
        )}
      </div>

      {tool.riskTier === "destructive" && (
        <Alert color="red" variant="light">
          Destructive tool — the model may irreversibly modify files or remote state.
        </Alert>
      )}

      <h4>Input schema</h4>
      <CodeMirror value={schemaText} extensions={extensions} theme={oneDark} editable={false} readOnly />
      <p><em>Output schema: not yet captured. See roadmap Phase 5.</em></p>

      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>Close</Button>
      </Modal.Footer>
    </Modal>
  );
}
