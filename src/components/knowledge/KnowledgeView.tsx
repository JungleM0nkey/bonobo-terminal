import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Loader, Modal, Text, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconDatabase,
  IconTrash,
  IconEye,
  IconFileText,
  IconMessageCircle,
  IconSparkles,
  IconBrain,
  IconBookmark,
  IconNote,
  IconChecklist,
  IconBell,
  IconChevronDown,
} from "@tabler/icons-react";
import {
  fetchDocuments,
  fetchMemories,
  fetchDocumentContent,
  deleteDocument,
  deleteMemory,
  uploadDocument,
  fetchKbStatus,
} from "../../services/knowledgeService";
import type { DocumentSummary, MemorySummary, KbStatus } from "../../services/knowledgeService";
import { formatBytes, formatDateShort } from "../../utils/formatters";
import { useAppStore } from "../../stores/appStore";
import { StreamingMarkdown } from "../chat/StreamingMarkdown";
import classes from "./KnowledgeView.module.css";

/* ── Helpers ──────────────────────────────────────────────────── */

/** Unified KB item — either a document or a memory */
type KbItem =
  | { kind: "doc"; data: DocumentSummary; sortDate: number }
  | { kind: "memory"; data: MemorySummary; sortDate: number };

function normalizeSource(source: string): "document" | "chat-export" | "auto-extract" {
  if (source === "chat-export") return "chat-export";
  if (source === "auto-extract") return "auto-extract";
  return "document";
}

function sourceLabel(source: string): string {
  if (source === "chat-export") return "chat";
  if (source === "auto-extract") return "auto";
  return "doc";
}

/** Icon for document source type */
function DocIcon({ source }: { source: string }) {
  const ns = normalizeSource(source);
  if (ns === "chat-export") return <IconMessageCircle size={18} stroke={1.5} />;
  if (ns === "auto-extract") return <IconSparkles size={18} stroke={1.5} />;
  // Distinguish by file extension in name — but we don't have it reliably, so use a generic file icon
  return <IconFileText size={18} stroke={1.5} />;
}

/** Extract memory category from [TAG] prefix */
function extractCategory(content: string): { label: string; icon: React.ReactNode } {
  const match = content.match(/^\[([A-Z_]+)\]/);
  if (!match) return { label: "mem", icon: <IconBrain size={18} stroke={1.5} /> };
  const tag = match[1].toLowerCase();
  if (tag === "preference") return { label: "pref", icon: <IconBookmark size={18} stroke={1.5} /> };
  if (tag === "fact") return { label: "fact", icon: <IconNote size={18} stroke={1.5} /> };
  if (tag === "note") return { label: "note", icon: <IconNote size={18} stroke={1.5} /> };
  if (tag === "task") return { label: "task", icon: <IconChecklist size={18} stroke={1.5} /> };
  if (tag === "reminder") return { label: "remind", icon: <IconBell size={18} stroke={1.5} /> };
  return { label: tag.slice(0, 6), icon: <IconBrain size={18} stroke={1.5} /> };
}

/* ── Row sub-components ───────────────────────────────────────── */

function DocRow({ doc, onOpen, onDelete, deleting, onAnimationEnd }: {
  doc: DocumentSummary;
  onOpen: (doc: DocumentSummary) => void;
  onDelete: (id: string) => void;
  deleting?: boolean;
  onAnimationEnd?: () => void;
}) {
  const src = normalizeSource(doc.source);
  return (
    <div
      className={classes.row}
      data-deleting={deleting || undefined}
      onAnimationEnd={deleting ? onAnimationEnd : undefined}
      onClick={() => onOpen(doc)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen(doc)}
    >
      <div className={classes.rowIcon} data-source={src}>
        <DocIcon source={doc.source} />
      </div>
      <div className={classes.rowInfo}>
        <Text size="sm" fw={500} truncate>
          {doc.documentName}
        </Text>
        <Text size="xs" c="dimmed">
          <span className={classes.badge} data-source={src}>{sourceLabel(doc.source)}</span>
          {" "}
          {doc.fileSize > 0 && <>{formatBytes(doc.fileSize)} &middot; </>}{formatDateShort(doc.timestamp)}
        </Text>
      </div>
      <div className={classes.actions} onClick={(e) => e.stopPropagation()}>
        <Tooltip label="View">
          <ActionIcon variant="subtle" size="sm" onClick={() => onOpen(doc)}>
            <IconEye size={14} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Delete">
          <ActionIcon variant="subtle" size="sm" color="red" onClick={() => onDelete(doc.documentId)}>
            <IconTrash size={14} />
          </ActionIcon>
        </Tooltip>
      </div>
    </div>
  );
}

function MemoryRow({ mem, onOpen, onDelete, deleting, onAnimationEnd }: {
  mem: MemorySummary;
  onOpen: (mem: MemorySummary) => void;
  onDelete: (id: string) => void;
  deleting?: boolean;
  onAnimationEnd?: () => void;
}) {
  const { label, icon } = extractCategory(mem.content);
  const preview = mem.content.replace(/^\[[A-Z_]+\]\s*/, "").slice(0, 80);
  return (
    <div
      className={classes.row}
      data-deleting={deleting || undefined}
      onAnimationEnd={deleting ? onAnimationEnd : undefined}
      onClick={() => onOpen(mem)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen(mem)}
    >
      <div className={classes.rowIcon} data-source="auto-extract">
        {icon}
      </div>
      <div className={classes.rowInfo}>
        <Text size="sm" fw={500} truncate>
          {preview}{mem.content.length > 80 ? "..." : ""}
        </Text>
        <Text size="xs" c="dimmed">
          <span className={classes.badge} data-source="auto-extract">{label}</span>
          {" "}
          {mem.metadata?.timestamp ? formatDateShort(mem.metadata.timestamp) : "\u2014"}
          {typeof mem.metadata?.updatedAt === "string" && <> &middot; edited {formatDateShort(mem.metadata.updatedAt)}</>}
        </Text>
      </div>
      <div className={classes.actions} onClick={(e) => e.stopPropagation()}>
        <Tooltip label="View">
          <ActionIcon variant="subtle" size="sm" onClick={() => onOpen(mem)}>
            <IconEye size={14} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Delete">
          <ActionIcon variant="subtle" size="sm" color="red" onClick={() => onDelete(mem.id)}>
            <IconTrash size={14} />
          </ActionIcon>
        </Tooltip>
      </div>
    </div>
  );
}

/* ── Component ────────────────────────────────────────────────── */

interface Props {
  onUploadRef?: MutableRefObject<(() => void) | null>;
}

export function KnowledgeView({ onUploadRef }: Props = {}) {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [memories, setMemories] = useState<MemorySummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [kbStatus, setKbStatus] = useState<KbStatus | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Viewer modal state
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerTitle, setViewerTitle] = useState("");
  const [viewerContent, setViewerContent] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);

  const handleUploadClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  // Expose upload trigger to parent tab bar
  useEffect(() => {
    if (onUploadRef) onUploadRef.current = handleUploadClick;
    return () => { if (onUploadRef) onUploadRef.current = null; };
  }, [onUploadRef, handleUploadClick]);

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    Promise.all([
      fetchDocuments().catch(() => null as DocumentSummary[] | null),
      fetchMemories().catch(() => null as MemorySummary[] | null),
      fetchKbStatus().catch(() => ({ qdrant: false, embedding: { online: false, model: "" } })),
    ]).then(([docs, mems, status]) => {
      setKbStatus(status);
      const docsFailed = docs === null;
      const memsFailed = mems === null;
      if (docsFailed && memsFailed) {
        setLoadError(true);
      } else {
        if (docs !== null) setDocuments(docs);
        if (mems !== null) setMemories(mems);
        if (docsFailed || memsFailed) {
          notifications.show({
            title: "Partial load",
            message: docsFailed ? "Could not load documents" : "Could not load memories",
            color: "yellow",
          });
        }
      }
    }).finally(() => {
      setLoading(false);
    });
  }, []);

  // Re-fetch memories when save_memory completes during chat
  const memorySavedSeq = useAppStore((s) => s.memorySavedSeq);
  useEffect(() => {
    if (memorySavedSeq > 0) {
      fetchMemories().then(setMemories).catch(() => {});
    }
  }, [memorySavedSeq]);

  // Re-fetch documents when knowledge base is updated (e.g. /save-knowledge)
  const knowledgeUpdatedSeq = useAppStore((s) => s.knowledgeUpdatedSeq);
  useEffect(() => {
    if (knowledgeUpdatedSeq > 0) {
      fetchDocuments().then(setDocuments).catch(() => {});
    }
  }, [knowledgeUpdatedSeq]);

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = "";
      setUploading(true);
      try {
        await uploadDocument(file);
        const updated = await fetchDocuments();
        setDocuments(updated);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Upload failed";
        notifications.show({ title: "Upload failed", message: msg, color: "red" });
      } finally {
        setUploading(false);
      }
    },
    [],
  );

  const handleDeleteDocument = useCallback((documentId: string) => {
    setDeleting((prev) => new Set(prev).add(`doc-${documentId}`));
    deleteDocument(documentId).catch(() => {
      notifications.show({ title: "Delete failed", message: "Could not delete document", color: "red" });
      fetchDocuments().then(setDocuments).catch(() => {});
    });
  }, []);

  const handleDeleteMemory = useCallback((id: string) => {
    setDeleting((prev) => new Set(prev).add(`mem-${id}`));
    deleteMemory(id).catch(() => {
      notifications.show({ title: "Delete failed", message: "Could not delete memory", color: "red" });
      fetchMemories().then(setMemories).catch(() => {});
    });
  }, []);

  /** Called when the delete animation finishes — remove from state */
  const handleAnimationDone = useCallback((kind: "doc" | "mem", id: string) => {
    const key = `${kind}-${id}`;
    setDeleting((prev) => { const next = new Set(prev); next.delete(key); return next; });
    if (kind === "doc") {
      setDocuments((prev) => prev.filter((d) => d.documentId !== id));
    } else {
      setMemories((prev) => prev.filter((m) => m.id !== id));
    }
  }, []);

  const handleOpenDocument = useCallback(async (doc: DocumentSummary) => {
    setViewerTitle(doc.documentName);
    setViewerContent(null);
    setViewerLoading(true);
    setViewerOpen(true);
    try {
      const result = await fetchDocumentContent(doc.documentId);
      setViewerContent(result.content);
    } catch {
      setViewerContent("*Failed to load document content.*");
    } finally {
      setViewerLoading(false);
    }
  }, []);

  const handleOpenMemory = useCallback((mem: MemorySummary) => {
    const { label } = extractCategory(mem.content);
    setViewerTitle(`Memory: ${label}`);
    setViewerContent(mem.content.replace(/^\[[A-Z_]+\]\s*/, ""));
    setViewerLoading(false);
    setViewerOpen(true);
  }, []);

  const handleCloseViewer = useCallback(() => {
    setViewerOpen(false);
  }, []);

  const handleViewerTransitionEnd = useCallback(() => {
    if (!viewerOpen) {
      setViewerTitle("");
      setViewerContent(null);
      setViewerLoading(false);
    }
  }, [viewerOpen]);

  // Build unified list sorted by date (newest first)
  const items: KbItem[] = [
    ...documents.map((d): KbItem => ({
      kind: "doc",
      data: d,
      sortDate: new Date(d.timestamp).getTime(),
    })),
    ...memories.map((m): KbItem => ({
      kind: "memory",
      data: m,
      sortDate: m.metadata?.timestamp ? new Date(m.metadata.timestamp).getTime() : 0,
    })),
  ].sort((a, b) => b.sortDate - a.sortDate);

  return (
    <div className={classes.container}>
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.log,.json,.csv,.ts,.tsx,.js,.jsx,.py,.go,.rs,.c,.cpp,.h,.java,.rb,.sh,.bash,.zsh,.yaml,.yml,.toml,.xml,.css,.html,.sql,.proto,.graphql,.vue,.svelte,.dockerfile"
        style={{ display: "none" }}
        onChange={handleFileChange}
      />

      {/* ── Stats bar ── */}
      <div className={classes.controlsBar}>
        <span className={classes.statsText}>
          {items.length} item{items.length !== 1 ? "s" : ""}
          {uploading && " \u00b7 uploading..."}
        </span>
        {kbStatus && (
          <button
            className={classes.serviceToggle}
            onClick={() => setStatsOpen((o) => !o)}
            title={statsOpen ? "Hide details" : "Show details"}
          >
            <span className={classes.serviceDot} data-online={kbStatus.qdrant || undefined} />
            <span className={classes.serviceDot} data-online={kbStatus.embedding.online || undefined} />
            <span className={classes.serviceToggleLabel}>Service Details</span>
            <IconChevronDown size={10} className={classes.serviceToggleChevron} data-open={statsOpen || undefined} />
          </button>
        )}
      </div>

      {/* ── Expandable service details ── */}
      {statsOpen && kbStatus && (
        <div className={classes.statsPanel}>
          <div className={classes.statsGrid}>
            {kbStatus.qdrantStats && (
              <div className={classes.statsSection}>
                <div className={classes.statsSectionHeader}>
                  <span className={classes.statsSectionDot} data-online={kbStatus.qdrant || undefined} />
                  Qdrant
                </div>
                <div className={classes.statsSectionBody}>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Collection</span><span className={classes.statsVal}>{kbStatus.qdrantStats.collectionName}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Host</span><span className={classes.statsVal}>{kbStatus.qdrantStats.host.replace(/^https?:\/\//, "")}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Points</span><span className={classes.statsVal}>{kbStatus.qdrantStats.pointCount.toLocaleString()}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Segments</span><span className={classes.statsVal}>{kbStatus.qdrantStats.segmentCount}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Vectors</span><span className={classes.statsVal}>{kbStatus.qdrantStats.vectorSize}-dim {kbStatus.qdrantStats.distance}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Disk</span><span className={classes.statsVal}>{(kbStatus.qdrantStats.diskUsageBytes / (1024 * 1024)).toFixed(2)} MB</span></div>
                </div>
              </div>
            )}
            {kbStatus.embeddingStats && (
              <div className={classes.statsSection}>
                <div className={classes.statsSectionHeader}>
                  <span className={classes.statsSectionDot} data-online={kbStatus.embedding.online || undefined} />
                  Embeddings
                </div>
                <div className={classes.statsSectionBody}>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Model</span><span className={classes.statsVal}>{kbStatus.embeddingStats.model}</span></div>
                  {kbStatus.embeddingStats.family && <div className={classes.statsRow}><span className={classes.statsKey}>Family</span><span className={classes.statsVal}>{kbStatus.embeddingStats.family}</span></div>}
                  {kbStatus.embeddingStats.quantization && <div className={classes.statsRow}><span className={classes.statsKey}>Quantization</span><span className={classes.statsVal}>{kbStatus.embeddingStats.quantization}</span></div>}
                  {kbStatus.embeddingStats.parameterSize && <div className={classes.statsRow}><span className={classes.statsKey}>Parameters</span><span className={classes.statsVal}>{kbStatus.embeddingStats.parameterSize}</span></div>}
                  <div className={classes.statsRow}><span className={classes.statsKey}>Dimensions</span><span className={classes.statsVal}>{kbStatus.embeddingStats.dimensions}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Host</span><span className={classes.statsVal}>{kbStatus.embeddingStats.host.replace(/^https?:\/\//, "")}</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Cache</span><span className={classes.statsVal}>{kbStatus.embeddingStats.cache.size}/{kbStatus.embeddingStats.cache.maxSize} entries</span></div>
                  <div className={classes.statsRow}><span className={classes.statsKey}>Hit rate</span><span className={classes.statsVal}>{(kbStatus.embeddingStats.cache.hitRate * 100).toFixed(1)}% ({kbStatus.embeddingStats.cache.hits}h / {kbStatus.embeddingStats.cache.misses}m)</span></div>
                </div>
              </div>
            )}
          </div>
          {!kbStatus.qdrantStats && !kbStatus.embeddingStats && (
            <Text size="xs" c="dimmed" style={{ padding: "8px 0" }}>Service stats unavailable</Text>
          )}
        </div>
      )}

      {/* ── Unified list ── */}
      <div className={classes.list}>
        {loading ? (
          <div className={classes.empty}>
            <span className={classes.emptySpinner} />
          </div>
        ) : loadError ? (
          <div className={classes.empty}>
            <IconDatabase size={32} color="var(--mantine-color-dimmed)" />
            <Text size="sm" c="dimmed">Could not load knowledge base</Text>
            <Text size="xs" c="dimmed">Check that the backend is reachable</Text>
          </div>
        ) : items.length === 0 ? (
          <div className={classes.empty}>
            <IconDatabase size={32} color="var(--mantine-color-dimmed)" />
            <Text size="sm" c="dimmed">Knowledge base is empty</Text>
            <Text size="xs" c="dimmed">Upload a file or save memories during conversations</Text>
          </div>
        ) : (
          items.map((item) =>
            item.kind === "doc" ? (
              <DocRow
                key={`doc-${item.data.documentId}`}
                doc={item.data}
                onOpen={handleOpenDocument}
                onDelete={handleDeleteDocument}
                deleting={deleting.has(`doc-${item.data.documentId}`)}
                onAnimationEnd={() => handleAnimationDone("doc", item.data.documentId)}
              />
            ) : (
              <MemoryRow
                key={`mem-${item.data.id}`}
                mem={item.data}
                onOpen={handleOpenMemory}
                onDelete={handleDeleteMemory}
                deleting={deleting.has(`mem-${item.data.id}`)}
                onAnimationEnd={() => handleAnimationDone("mem", item.data.id)}
              />
            ),
          )
        )}
      </div>

      {/* ── Document / Memory viewer modal ── */}
      <Modal
        opened={viewerOpen}
        onClose={handleCloseViewer}
        onTransitionEnd={handleViewerTransitionEnd}
        title={
          <Text size="sm" fw={500} truncate className={classes.viewerTitle}>
            {viewerTitle}
          </Text>
        }
        size="xl"
        centered
        padding="md"
        classNames={{ body: classes.viewerBody }}
      >
        <div className={classes.viewerContainer}>
          {viewerLoading ? (
            <div className={classes.viewerLoading}>
              <Loader size="sm" />
            </div>
          ) : viewerContent ? (
            <StreamingMarkdown content={viewerContent} isStreaming={false} />
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
