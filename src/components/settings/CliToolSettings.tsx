import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { TextInput, Select } from "@mantine/core";
import {
  IconRefresh,
  IconChevronRight,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import classes from "./CliToolSettings.module.css";

/* ── Types ────────────────────────────────────────────────────── */

interface OcliProfile {
  name: string;
  apiBaseUrl: string;
  specUrl?: string;
  authType?: "bearer" | "basic";
}

interface Mcp2cliSource {
  name: string;
  type: "mcp";
  url: string;
  transport: "auto" | "sse" | "streamable";
  authHeader?: string;
}

interface CliToolLayerStatus {
  ocli: { installed: boolean; profiles: OcliProfile[] };
  mcp2cli: { installed: boolean; sources: Mcp2cliSource[] };
}

type AccessLevels = Record<string, "read-only" | "read-write">;

/** Unified item for the flat list */
type ToolItem =
  | { kind: "api"; profile: OcliProfile }
  | { kind: "mcp"; source: Mcp2cliSource };

/* ── Props ────────────────────────────────────────────────────── */

interface CliToolSettingsProps {
  addModalOpen: boolean;
  onCloseAddModal: () => void;
}

/* ── Component ────────────────────────────────────────────────── */

export function CliToolSettings({ addModalOpen, onCloseAddModal }: CliToolSettingsProps) {
  const [status, setStatus] = useState<CliToolLayerStatus | null>(null);
  const [accessLevels, setAccessLevels] = useState<AccessLevels>({});
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, accessRes] = await Promise.all([
        apiFetch("/api/system/cli-tools"),
        apiFetch("/api/system/cli-tools/access-levels"),
      ]);
      if (statusRes.ok) setStatus(await statusRes.json());
      if (accessRes.ok) setAccessLevels(await accessRes.json());
    } catch (e) {
      console.debug("[CliToolSettings] failed to fetch:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleRefresh = async () => {
    try {
      await apiFetch("/api/system/cli-tools/refresh", { method: "POST" });
      await fetchData();
    } catch (e) {
      console.debug("[CliToolSettings] refresh failed:", e);
    }
  };

  const handleRemoveSource = async (name: string) => {
    await apiFetch(`/api/system/cli-tools/sources/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
    await fetchData();
  };

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Build flat list: api profiles + mcp sources
  const items: ToolItem[] = [
    ...(status?.ocli.profiles ?? []).map((p): ToolItem => ({ kind: "api", profile: p })),
    ...(status?.mcp2cli.sources ?? []).map((s): ToolItem => ({ kind: "mcp", source: s })),
  ];

  return (
    <>
      {items.length > 0 ? (
        <div className={classes.toolList}>
          {items.map((item) => {
            const name = item.kind === "api" ? item.profile.name : item.source.name;
            const key = `${item.kind}-${name}`;
            const isOpen = expanded.has(key);

            return (
              <div key={key} className={classes.toolCard}>
                <div className={classes.toolHeader}>
                  <div
                    className={classes.toolInfo}
                    onClick={() => toggleExpanded(key)}
                  >
                    <span
                      className={classes.toolChevron}
                      data-open={isOpen || undefined}
                    >
                      <IconChevronRight size={11} />
                    </span>
                    <span className={classes.toolName}>{name}</span>
                  </div>
                  <div className={classes.toolBadges}>
                    {accessLevels[name] && (
                      <span
                        className={classes.accessBadge}
                        data-level={accessLevels[name]}
                      >
                        {accessLevels[name]}
                      </span>
                    )}
                    <span
                      className={classes.typeBadge}
                      data-type={item.kind}
                    >
                      {item.kind}
                    </span>
                  </div>
                  <div className={classes.toolActions}>
                    <button
                      type="button"
                      className={classes.toolActionBtn}
                      onClick={handleRefresh}
                      title="Refresh"
                    >
                      <IconRefresh size={13} />
                    </button>
                    {item.kind === "mcp" && (
                      <button
                        type="button"
                        className={classes.toolActionBtn}
                        data-danger
                        onClick={() => handleRemoveSource(name)}
                        title="Remove"
                      >
                        <IconTrash size={13} />
                      </button>
                    )}
                  </div>
                </div>
                {isOpen && (
                  <div className={classes.detailList}>
                    {item.kind === "api" ? (
                      <>
                        <div className={classes.detailRow}>
                          <span className={classes.detailKey}>url</span>
                          <span className={classes.detailVal}>{item.profile.apiBaseUrl}</span>
                        </div>
                        {item.profile.authType && (
                          <div className={classes.detailRow}>
                            <span className={classes.detailKey}>auth</span>
                            <span className={classes.detailVal}>{item.profile.authType}</span>
                          </div>
                        )}
                        {item.profile.specUrl && (
                          <div className={classes.detailRow}>
                            <span className={classes.detailKey}>spec</span>
                            <span className={classes.detailVal}>{item.profile.specUrl}</span>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className={classes.detailRow}>
                          <span className={classes.detailKey}>url</span>
                          <span className={classes.detailVal}>{item.source.url}</span>
                        </div>
                        <div className={classes.detailRow}>
                          <span className={classes.detailKey}>transport</span>
                          <span className={classes.detailVal}>{item.source.transport}</span>
                        </div>
                        {item.source.authHeader && (
                          <div className={classes.detailRow}>
                            <span className={classes.detailKey}>auth</span>
                            <span className={classes.detailVal}>{item.source.authHeader}</span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        !loading && (
          <div className={classes.empty}>No CLI tools configured</div>
        )
      )}

      {addModalOpen && (
        <AddCliToolModal
          onClose={onCloseAddModal}
          onAdded={() => {
            onCloseAddModal();
            fetchData();
          }}
        />
      )}
    </>
  );
}

/* ── Add CLI Tool Modal ──────────────────────────────────────── */

function AddCliToolModal({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [transport, setTransport] = useState<string | null>("auto");
  const [authHeader, setAuthHeader] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const canSubmit = name.trim() && url.trim();

  const handleSubmit = async () => {
    setAdding(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        name: name.trim(),
        url: url.trim(),
        transport: transport ?? "auto",
      };
      if (authHeader.trim()) body.authHeader = authHeader.trim();

      const res = await apiFetch("/api/system/cli-tools/sources", {
        method: "POST",
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || `Failed (${res.status})`);
        return;
      }

      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add source");
    } finally {
      setAdding(false);
    }
  };

  const inputStyles = {
    input: {
      borderRadius: 0,
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: "12px",
    },
  };

  return createPortal(
    <div
      className={classes.modalOverlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={classes.modal}>
        <div className={classes.modalHeader}>
          <span className={classes.modalTitle}>Add CLI Source</span>
          <button
            type="button"
            className={classes.modalClose}
            onClick={onClose}
          >
            <IconX size={12} />
          </button>
        </div>
        <div className={classes.modalBody}>
          {error && <div className={classes.modalError}>{error}</div>}
          <TextInput
            label="Name"
            placeholder="my-api"
            size="xs"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            styles={inputStyles}
          />
          <TextInput
            label="URL"
            placeholder="http://localhost:8080/mcp/sse"
            size="xs"
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
            styles={inputStyles}
          />
          <Select
            label="Transport"
            size="xs"
            data={[
              { value: "auto", label: "Auto" },
              { value: "sse", label: "SSE" },
              { value: "streamable", label: "Streamable HTTP" },
            ]}
            value={transport}
            onChange={setTransport}
            styles={inputStyles}
          />
          <TextInput
            label="Auth Header (optional)"
            placeholder="Bearer <token>"
            size="xs"
            value={authHeader}
            onChange={(e) => setAuthHeader(e.currentTarget.value)}
            styles={inputStyles}
          />
        </div>
        <div className={classes.modalActions}>
          <button
            type="button"
            className={classes.modalBtnCancel}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className={classes.modalBtnPrimary}
            disabled={!canSubmit || adding}
            onClick={handleSubmit}
          >
            {adding ? "Adding..." : "Add"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
