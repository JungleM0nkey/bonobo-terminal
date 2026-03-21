import { useCallback, useEffect, useRef, useState } from "react";
import { Loader, Text } from "@mantine/core";
import { IconDatabase, IconUpload, IconX } from "@tabler/icons-react";
import {
  fetchDocuments,
  fetchMemories,
  deleteDocument,
  deleteMemory,
  uploadDocument,
} from "../../services/knowledgeService";
import type { DocumentSummary, MemorySummary } from "../../services/knowledgeService";
import classes from "./KnowledgeView.module.css";

type ViewMode = "docs" | "memories";

function extractCategory(content: string): string {
  const match = content.match(/^\[([A-Z_]+)\]/);
  if (!match) return "mem";
  const tag = match[1].toLowerCase();
  // shorten common tags
  if (tag === "preference") return "pref";
  if (tag === "fact") return "fact";
  if (tag === "note") return "note";
  if (tag === "task") return "task";
  if (tag === "reminder") return "remind";
  return tag.slice(0, 6);
}

function sourceLabel(source: string): string {
  if (source === "chat-export") return "chat";
  if (source === "auto-extract") return "auto";
  return "doc";
}

function normalizeSource(source: string): "document" | "chat-export" | "auto-extract" {
  if (source === "chat-export") return "chat-export";
  if (source === "auto-extract") return "auto-extract";
  return "document";
}

export function KnowledgeView() {
  const [view, setView] = useState<ViewMode>("docs");
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [memories, setMemories] = useState<MemorySummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    Promise.all([
      fetchDocuments().catch(() => null as DocumentSummary[] | null),
      fetchMemories().catch(() => null as MemorySummary[] | null),
    ]).then(([docs, mems]) => {
      const bothFailed = docs === null && mems === null;
      if (bothFailed) {
        setLoadError(true);
      } else {
        if (docs !== null) setDocuments(docs);
        if (mems !== null) setMemories(mems);
      }
    }).finally(() => {
      setLoading(false);
    });
  }, []);

  const handleUploadClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      // reset input so same file can be re-selected
      e.target.value = "";

      setUploading(true);
      try {
        await uploadDocument(file);
        // refresh document list after upload
        const updated = await fetchDocuments().catch(() => [] as DocumentSummary[]);
        setDocuments(updated);
      } catch (err) {
        console.error("[KnowledgeView] upload failed:", err);
      } finally {
        setUploading(false);
      }
    },
    [],
  );

  const handleDeleteDocument = useCallback((documentId: string) => {
    // Optimistic remove
    setDocuments((prev) => prev.filter((d) => d.documentId !== documentId));
    deleteDocument(documentId).catch(() => {
      // Rollback: re-fetch to restore accurate state
      fetchDocuments().then(setDocuments).catch(() => {});
    });
  }, []);

  const handleDeleteMemory = useCallback((id: string) => {
    // Optimistic remove
    setMemories((prev) => prev.filter((m) => m.id !== id));
    deleteMemory(id).catch(() => {
      // Rollback: re-fetch to restore accurate state
      fetchMemories().then(setMemories).catch(() => {});
    });
  }, []);

  const count = view === "docs" ? documents.length : memories.length;

  return (
    <div className={classes.container}>
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.pdf,.json,.csv,.ts,.tsx,.js,.jsx,.py,.yaml,.yml,.toml,.html"
        style={{ display: "none" }}
        onChange={handleFileChange}
      />

      {/* ── Controls bar ── */}
      <div className={classes.controlsBar}>
        <button
          className={`${classes.modeBtn} ${view === "docs" ? classes.modeBtnActive : ""}`}
          onClick={() => setView("docs")}
        >
          Docs
        </button>
        <button
          className={`${classes.modeBtn} ${view === "memories" ? classes.modeBtnActive : ""}`}
          onClick={() => setView("memories")}
        >
          Memories
        </button>
        <span className={classes.statsText}>{count} item{count !== 1 ? "s" : ""}</span>
        {view === "docs" && (
          <button
            className={`${classes.uploadBtn} ${uploading ? classes.uploadBtnDisabled : ""}`}
            onClick={handleUploadClick}
            disabled={uploading}
          >
            <IconUpload size={11} />
            {uploading ? "Uploading…" : "Upload"}
          </button>
        )}
      </div>

      {/* ── List ── */}
      <div className={classes.resultsList}>
        {loading ? (
          <div className={classes.empty}>
            <Loader size="sm" />
          </div>
        ) : loadError ? (
          <div className={classes.empty}>
            <IconDatabase size={28} color="var(--mantine-color-gray-6)" />
            <Text size="sm" c="dimmed">Could not load knowledge base</Text>
            <Text size="xs" c="dimmed">Check that the backend is reachable</Text>
          </div>
        ) : view === "docs" ? (
          documents.length === 0 ? (
            <div className={classes.empty}>
              <IconDatabase size={28} color="var(--mantine-color-gray-6)" />
              <Text size="sm" c="dimmed">No documents in knowledge base</Text>
              <Text size="xs" c="dimmed">Upload a file to get started</Text>
            </div>
          ) : (
            documents.map((doc) => {
              const src = normalizeSource(doc.source);
              return (
                <div key={doc.documentId} className={classes.resultRow}>
                  <span className={classes.resultDot} data-source={src} />
                  <span className={classes.resultBadge} data-source={src}>
                    {sourceLabel(doc.source)}
                  </span>
                  <span className={classes.resultName} title={doc.documentName}>
                    {doc.documentName}
                  </span>
                  <span className={classes.resultMeta}>{doc.chunkCount}c</span>
                  <span className={classes.resultMeta}>
                    {new Date(doc.timestamp).toLocaleDateString()}
                  </span>
                  <button
                    className={classes.deleteBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteDocument(doc.documentId);
                    }}
                    title="Delete document"
                  >
                    <IconX size={10} />
                  </button>
                </div>
              );
            })
          )
        ) : (
          memories.length === 0 ? (
            <div className={classes.empty}>
              <IconDatabase size={28} color="var(--mantine-color-gray-6)" />
              <Text size="sm" c="dimmed">No memories found</Text>
              <Text size="xs" c="dimmed">Memories are saved automatically during conversations</Text>
            </div>
          ) : (
            memories.map((mem) => {
              const category = extractCategory(mem.content);
              const preview = mem.content.replace(/^\[[A-Z_]+\]\s*/, "").slice(0, 80);
              return (
                <div key={mem.id} className={classes.resultRow}>
                  <span className={classes.resultBadge} data-source="auto-extract">
                    {category}
                  </span>
                  <span className={classes.resultName} title={mem.content}>
                    {preview}{mem.content.length > 80 ? "…" : ""}
                  </span>
                  <span className={classes.resultMeta}>
                    {new Date(mem.timestamp).toLocaleDateString()}
                  </span>
                  <button
                    className={classes.deleteBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteMemory(mem.id);
                    }}
                    title="Delete memory"
                  >
                    <IconX size={10} />
                  </button>
                </div>
              );
            })
          )
        )}
      </div>
    </div>
  );
}
