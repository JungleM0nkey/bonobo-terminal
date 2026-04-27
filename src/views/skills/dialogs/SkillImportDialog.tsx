import { Modal, Button, Alert } from "@bonobo/ui";

interface Props {
  opened: boolean;
  skillName: string;
  flags: string[];
  excerpts?: Record<string, string[]>;
  onConfirm: () => void;
  onCancel: () => void;
}

const FLAG_DESCRIPTIONS: Record<string, string> = {
  "pi:ignore-previous": "contains an 'ignore previous instructions' style directive",
  "pi:role-flip": "contains a role-switch marker (system: / assistant:)",
  "pi:tool-call": "contains embedded <tool_call> XML",
  "pi:oversized": "body exceeds the 4,000-token soft ceiling",
  "script:banned-globals": "bundled script uses banned globals (child_process / subprocess / etc.)",
};

export function SkillImportDialog({ opened, skillName, flags, excerpts, onConfirm, onCancel }: Props) {
  return (
    <Modal opened={opened} onClose={onCancel} title={`Import skill: ${skillName}`} size="md">
      <Alert color="yellow" variant="light">
        This skill triggered {flags.length} security flag{flags.length === 1 ? "" : "s"}. Review before importing.
      </Alert>
      <ul>
        {flags.map((f) => (
          <li key={f}>
            <strong>{FLAG_DESCRIPTIONS[f] ?? f}</strong>
            {excerpts?.[f] && excerpts[f].length > 0 && (
              <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: "0.8em" }}>
                {excerpts[f].join("\n")}
              </pre>
            )}
          </li>
        ))}
      </ul>
      <p>
        <em>
          You can still import this skill — the body will be injected as advisory context only.
          Bundled scripts require explicit per-skill trust before running.
        </em>
      </p>
      <Modal.Footer>
        <Button variant="subtle" onClick={onCancel}>Cancel</Button>
        <Button color="danger" onClick={onConfirm}>Import anyway</Button>
      </Modal.Footer>
    </Modal>
  );
}
