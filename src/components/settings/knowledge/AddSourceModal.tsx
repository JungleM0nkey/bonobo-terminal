import { useState } from "react";
import { Button, Modal, Select, TextInput } from "@bonobo/ui";
import { apiFetch } from "../../../services/api.js";
import classes from "./AddSourceModal.module.css";

export type AddSourceType = "mcp" | "cli";

interface AddSourceModalProps {
  initialType: AddSourceType;
  onClose: () => void;
  onAdded: () => void;
}

const inputStyles = {
  input: {
    borderRadius: 0,
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: "12px",
  },
};

/**
 * Combined add-modal for MCP servers + CLI sources. The `initialType` prop
 * preselects the right tab based on which section's "+" button was clicked.
 */
export function AddSourceModal({ initialType, onClose, onAdded }: AddSourceModalProps) {
  const [addType, setAddType] = useState<AddSourceType>(initialType);

  // MCP fields
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<string | null>("sse");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");

  // CLI fields
  const [cliName, setCliName] = useState("");
  const [cliUrl, setCliUrl] = useState("");
  const [cliTransport, setCliTransport] = useState<string | null>("auto");
  const [cliAuthHeader, setCliAuthHeader] = useState("");

  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchType = (type: AddSourceType) => {
    setAddType(type);
    setError(null);
  };

  const canSubmitMcp = mcpName && (mcpTransport === "sse" ? !!mcpUrl : !!mcpCommand);
  const canSubmitCli = cliName.trim() && cliUrl.trim();
  const canSubmit = addType === "mcp" ? canSubmitMcp : canSubmitCli;

  const handleSubmit = async () => {
    setAdding(true);
    setError(null);
    try {
      if (addType === "mcp") {
        const body: Record<string, unknown> = { name: mcpName, transport: mcpTransport };
        if (mcpTransport === "sse") {
          body.url = mcpUrl;
        } else {
          body.command = mcpCommand;
          if (mcpArgs.trim()) body.args = mcpArgs.split(/\s+/).filter(Boolean);
        }

        const res = await apiFetch("/api/mcp/servers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          const data = await res.json();
          setError(data.error || `Failed (${res.status})`);
          return;
        }
      } else {
        const body: Record<string, unknown> = {
          name: cliName.trim(),
          url: cliUrl.trim(),
          transport: cliTransport ?? "auto",
        };
        if (cliAuthHeader.trim()) body.authHeader = cliAuthHeader.trim();

        const res = await apiFetch("/api/system/cli-tools/sources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          const data = await res.json();
          setError(data.error || `Failed (${res.status})`);
          return;
        }
      }

      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setAdding(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Add Source" size="md">
      <div className={classes.modalBody}>
        <div className={classes.typeToggle}>
          <button
            type="button"
            className={classes.typeToggleBtn}
            data-active={addType === "mcp" || undefined}
            onClick={() => switchType("mcp")}
          >
            MCP Server
          </button>
          <button
            type="button"
            className={classes.typeToggleBtn}
            data-active={addType === "cli" || undefined}
            onClick={() => switchType("cli")}
          >
            CLI Source
          </button>
        </div>

        {error && <div className={classes.modalError}>{error}</div>}

        {addType === "mcp" && (
          <>
            <TextInput
              label="Name"
              placeholder="my-server"
              size="xs"
              variant="terminal"
              value={mcpName}
              onChange={(e) => setMcpName(e.currentTarget.value)}
            />
            <Select
              label="Transport"
              size="xs"
              data={[
                { value: "sse", label: "SSE (HTTP)" },
                { value: "stdio", label: "Stdio (subprocess)" },
              ]}
              value={mcpTransport}
              onChange={setMcpTransport}
              styles={inputStyles}
            />
            {mcpTransport === "sse" ? (
              <TextInput
                label="URL"
                placeholder="http://localhost:11235/mcp/sse"
                size="xs"
                variant="terminal"
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.currentTarget.value)}
              />
            ) : (
              <>
                <TextInput
                  label="Command"
                  placeholder="/usr/bin/my-mcp-server"
                  size="xs"
                  variant="terminal"
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.currentTarget.value)}
                />
                <TextInput
                  label="Arguments"
                  placeholder="--flag value (space-separated)"
                  size="xs"
                  variant="terminal"
                  value={mcpArgs}
                  onChange={(e) => setMcpArgs(e.currentTarget.value)}
                />
              </>
            )}
          </>
        )}

        {addType === "cli" && (
          <>
            <TextInput
              label="Name"
              placeholder="my-api"
              size="xs"
              variant="terminal"
              value={cliName}
              onChange={(e) => setCliName(e.currentTarget.value)}
            />
            <TextInput
              label="URL"
              placeholder="http://localhost:8080/mcp/sse"
              size="xs"
              variant="terminal"
              value={cliUrl}
              onChange={(e) => setCliUrl(e.currentTarget.value)}
            />
            <Select
              label="Transport"
              size="xs"
              data={[
                { value: "auto", label: "Auto" },
                { value: "sse", label: "SSE" },
                { value: "streamable", label: "Streamable HTTP" },
              ]}
              value={cliTransport}
              onChange={setCliTransport}
              styles={inputStyles}
            />
            <TextInput
              label="Auth Header (optional)"
              placeholder="Bearer <token>"
              size="xs"
              variant="terminal"
              value={cliAuthHeader}
              onChange={(e) => setCliAuthHeader(e.currentTarget.value)}
            />
          </>
        )}
      </div>
      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="filled"
          loading={adding}
          disabled={!canSubmit}
          onClick={handleSubmit}
        >
          {addType === "mcp" ? "Connect" : "Add"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
