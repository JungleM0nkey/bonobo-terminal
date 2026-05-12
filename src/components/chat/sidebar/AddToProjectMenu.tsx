/**
 * Submenu for "Add to Project" context-menu item.
 *
 * Shows a project picker (with checkmarks for already-linked projects),
 * a "New Project" option, and an artifact-review modal before linking.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconCheck, IconPlus } from "@tabler/icons-react";
import { Button, Modal, Scrollbar } from "@bonobo/ui";
import { useProjectStore } from "../../../stores/projectStore";
import { useUIStore } from "../../../stores/uiStore";
import {
  fetchProjects,
  fetchConversationProjects,
  linkConversation,
  addFileToProject,
  addProjectScript,
  createProject,
  type ProjectSummary,
} from "../../../services/projectApi";
import { CreateProjectModal } from "../../projects/CreateProjectModal";
import type { Conversation, ChatMessage } from "../../../types/chat";
import { getBody, loadBody } from "../../../services/conversationBodies";
import classes from "./AddToProjectMenu.module.css";

// ---------------------------------------------------------------------------
// Artifact extraction
// ---------------------------------------------------------------------------

export interface FileArtifact {
  path: string;
  sourceTool: string;
  checked: boolean;
}

export interface ScriptArtifact {
  name: string;
  content: string;
  language: string;
  sourceTool: string;
  checked: boolean;
}

/** Scan conversation messages for files and scripts referenced by tool calls.
 *  Phase D2: messages are passed separately since `Conversation` no longer
 *  carries them; callers load the body via `loadBody(convId)` first. */
function extractArtifacts(messages: ChatMessage[]): { files: FileArtifact[]; scripts: ScriptArtifact[] } {
  const fileMap = new Map<string, FileArtifact>();
  const scripts: ScriptArtifact[] = [];
  const seenScripts = new Set<string>();

  for (const msg of messages) {
    if (!msg.inlineToolCalls) continue;
    for (const tc of msg.inlineToolCalls) {
      const args = tc.arguments;

      if ((tc.name === "write_file" || tc.name === "read_file") && typeof args.path === "string" && args.path) {
        if (!fileMap.has(args.path)) {
          fileMap.set(args.path, { path: args.path, sourceTool: tc.name, checked: true });
        }
        // Also extract write_file content as a script artifact (preserves content even if disk file changes)
        if (tc.name === "write_file" && typeof args.content === "string" && args.content.length >= 10) {
          const key = `wf:${args.path}`;
          if (!seenScripts.has(key)) {
            seenScripts.add(key);
            const ext = args.path.split(".").pop()?.toLowerCase() ?? "";
            const langMap: Record<string, string> = { py: "python", js: "javascript", ts: "typescript", sh: "bash", rb: "ruby", go: "go", rs: "rust", java: "java", cpp: "cpp", c: "c" };
            const language = langMap[ext] ?? ext;
            const name = args.path.split("/").pop() ?? args.path;
            scripts.push({
              name,
              content: args.content,
              language,
              sourceTool: tc.name,
              checked: true,
            });
          }
        }
      }

      if (tc.name === "exec_script" && typeof args.script === "string" && args.script.length >= 10) {
        if (!seenScripts.has(args.script)) {
          seenScripts.add(args.script);
          const firstLine = args.script.split("\n").find((l: string) => l.trim() && !l.startsWith("#!"));
          scripts.push({
            name: firstLine ? firstLine.trim().slice(0, 60) : "bash script",
            content: args.script,
            language: "bash",
            sourceTool: tc.name,
            checked: true,
          });
        }
      }

      if (tc.name === "run_code" && typeof args.code === "string" && args.code.length >= 10) {
        if (!seenScripts.has(args.code)) {
          seenScripts.add(args.code);
          const lang = typeof args.language === "string" ? args.language : "python";
          const firstLine = args.code.split("\n").find((l: string) => l.trim() && !l.startsWith("#"));
          scripts.push({
            name: firstLine ? firstLine.trim().slice(0, 60) : `${lang} snippet`,
            content: args.code,
            language: lang,
            sourceTool: tc.name,
            checked: true,
          });
        }
      }
    }
  }

  return { files: Array.from(fileMap.values()), scripts };
}

// ---------------------------------------------------------------------------
// AddToProjectMenu
// ---------------------------------------------------------------------------

interface Props {
  conv: Conversation;
  /** Anchor position — top-left of the submenu. */
  anchorPos: { top: number; left: number };
  onClose: () => void;
}

export function AddToProjectMenu({ conv, anchorPos, onClose }: Props) {
  const [allProjects, setAllProjects] = useState<ProjectSummary[]>([]);
  const [linkedIds, setLinkedIds] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<ProjectSummary | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Whether a child modal is open — suppresses outside-click and Escape
  const modalOpen = createOpen || reviewTarget !== null;

  // Load project list + linked projects on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [projects, linked] = await Promise.all([
          fetchProjects(),
          fetchConversationProjects(conv.id),
        ]);
        if (cancelled) return;
        setAllProjects(projects);
        setLinkedIds(new Set(linked.map((p) => p.id)));
        setLoaded(true);
      } catch {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [conv.id]);

  // Close on outside click — skip when a child modal is open
  useEffect(() => {
    if (modalOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handler, true);
    return () => document.removeEventListener("mousedown", handler, true);
  }, [onClose, modalOpen]);

  // Close on Escape — skip when a child modal is open (it owns Escape)
  useEffect(() => {
    if (modalOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose, modalOpen]);

  const handleProjectClick = useCallback((project: ProjectSummary) => {
    setReviewTarget(project);
  }, []);

  const handleCreateDone = useCallback(async (data: { name: string; cwd: string; description?: string; tags?: string[] }) => {
    const newProj = await createProject(data);
    const projects = await fetchProjects();
    setAllProjects(projects);
    useProjectStore.getState().setProjects(projects);
    const summary = projects.find((p) => p.id === newProj.id);
    if (summary) {
      setCreateOpen(false);
      setReviewTarget(summary);
    }
  }, []);

  const handleReviewDone = useCallback(async (projectId: string) => {
    try {
      const linked = await fetchConversationProjects(conv.id);
      setLinkedIds(new Set(linked.map((p) => p.id)));
      const projects = await fetchProjects();
      setAllProjects(projects);
      useProjectStore.getState().setProjects(projects);
    } catch {
      // best effort refresh
    }
    // Open the projects tab with this project selected
    useProjectStore.getState().setSelectedProject(projectId);
    useUIStore.getState().setActiveRightTab("projects");
    setReviewTarget(null);
  }, [conv.id]);

  return (
    <>
      {createPortal(
        <div
          ref={menuRef}
          className={classes.submenu}
          style={{ top: anchorPos.top, left: anchorPos.left }}
        >
          {!loaded && <div className={classes.submenuEmpty}>Loading...</div>}
          {loaded && allProjects.length === 0 && (
            <div className={classes.submenuEmpty}>No projects yet</div>
          )}
          {loaded && allProjects.map((p) => {
            const alreadyLinked = linkedIds.has(p.id);
            return (
            <button
              key={p.id}
              type="button"
              className={classes.submenuItem}
              data-linked={alreadyLinked || undefined}
              onClick={() => { if (!alreadyLinked) handleProjectClick(p); }}
            >
              <span className={classes.submenuCheck}>
                {alreadyLinked && <IconCheck size={13} />}
              </span>
              <span className={classes.submenuItemName} title={p.name}>
                {p.name}
              </span>
            </button>
            );
          })}
          <div className={classes.submenuDivider} />
          <button
            type="button"
            className={classes.submenuItem}
            onClick={() => setCreateOpen(true)}
          >
            <span className={classes.submenuCheck}>
              <IconPlus size={11} />
            </span>
            <span className={classes.submenuItemName}>New Project...</span>
          </button>
        </div>,
        document.body,
      )}

      {/* Create project modal */}
      <CreateProjectModal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateDone}
        linkedChatTitle={conv.title}
      />

      {/* Artifact review modal */}
      {reviewTarget && (
        <ArtifactReviewModal
          conv={conv}
          project={reviewTarget}
          onClose={() => setReviewTarget(null)}
          onDone={handleReviewDone}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// ArtifactReviewModal
// ---------------------------------------------------------------------------

function ArtifactReviewModal({
  conv,
  project,
  onClose,
  onDone,
}: {
  conv: Conversation;
  project: ProjectSummary;
  onClose: () => void;
  onDone: (projectId: string) => Promise<void>;
}) {
  // Phase D2: messages aren't in `Conversation` anymore — load the body
  // from cache (or Dexie) before extracting artifacts. Use a sync-cache hit
  // to seed initial state; fall back to an effect for the cold path.
  const cachedBody = getBody(conv.id);
  const initial = useMemo(
    () => (cachedBody ? extractArtifacts(cachedBody) : { files: [] as FileArtifact[], scripts: [] as ScriptArtifact[] }),
    // cachedBody is a ref to the cached array; identity may change as the
    // cache is hydrated. We intentionally include it to re-derive when the
    // load completes via the effect below.
    [cachedBody],
  );
  const [files, setFiles] = useState<FileArtifact[]>(initial.files);
  const [scripts, setScripts] = useState<ScriptArtifact[]>(initial.scripts);
  const [submitting, setSubmitting] = useState(false);

  // Cold-path body load: if not already cached, fetch and re-derive once.
  useEffect(() => {
    if (cachedBody) return;
    let cancelled = false;
    loadBody(conv.id)
      .then((body) => {
        if (cancelled) return;
        const next = extractArtifacts(body);
        setFiles(next.files);
        setScripts(next.scripts);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [conv.id, cachedBody]);

  const toggleFile = useCallback((idx: number) => {
    setFiles((prev) => prev.map((f, i) => i === idx ? { ...f, checked: !f.checked } : f));
  }, []);

  const toggleScript = useCallback((idx: number) => {
    setScripts((prev) => prev.map((s, i) => i === idx ? { ...s, checked: !s.checked } : s));
  }, []);

  const handleSubmit = useCallback(async () => {
    setSubmitting(true);
    try {
      // Always link conversation
      await linkConversation(project.id, conv.id);

      // Add checked files
      const filePromises = files
        .filter((f) => f.checked)
        .map((f) => addFileToProject(project.id, f.path).catch(() => {}));

      // Add checked scripts
      const scriptPromises = scripts
        .filter((s) => s.checked)
        .map((s) =>
          addProjectScript(project.id, {
            name: s.name,
            content: s.content,
            language: s.language,
          }).catch(() => {}),
        );

      await Promise.all([...filePromises, ...scriptPromises]);
      await onDone(project.id);
    } catch {
      // Best effort — conversation is linked even if some artifacts fail
      await onDone(project.id);
    } finally {
      setSubmitting(false);
    }
  }, [project.id, conv.id, files, scripts, onDone]);

  const hasArtifacts = files.length > 0 || scripts.length > 0;
  const checkedCount = files.filter((f) => f.checked).length + scripts.filter((s) => s.checked).length;

  return (
    <Modal opened onClose={onClose} title={`Add to "${project.name}"`} size="md">
      <Scrollbar className={classes.modalBody} style={{ height: "auto" }}>
        {!hasArtifacts && (
          <div className={classes.emptyNote}>
            No files or scripts found in this conversation. The conversation will be linked to the project.
          </div>
        )}

        {files.length > 0 && (
          <>
            <div className={classes.sectionLabel}>Files ({files.filter((f) => f.checked).length}/{files.length})</div>
            <div className={classes.artifactList}>
              {files.map((f, i) => (
                <div
                  key={f.path}
                  className={classes.artifactRow}
                  role="checkbox"
                  aria-checked={f.checked}
                  aria-label={f.path}
                  tabIndex={0}
                  onClick={() => toggleFile(i)}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      toggleFile(i);
                    }
                  }}
                >
                  <span className={classes.artifactCheck} data-checked={f.checked || undefined}>
                    {f.checked && <IconCheck size={10} />}
                  </span>
                  <span className={classes.artifactName} title={f.path}>{f.path}</span>
                  <span className={classes.artifactMeta}>{f.sourceTool}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {scripts.length > 0 && (
          <>
            <div className={classes.sectionLabel}>Scripts ({scripts.filter((s) => s.checked).length}/{scripts.length})</div>
            <div className={classes.artifactList}>
              {scripts.map((s, i) => (
                <div
                  key={`${s.sourceTool}-${i}`}
                  className={classes.artifactRow}
                  role="checkbox"
                  aria-checked={s.checked}
                  aria-label={s.name}
                  tabIndex={0}
                  onClick={() => toggleScript(i)}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      toggleScript(i);
                    }
                  }}
                >
                  <span className={classes.artifactCheck} data-checked={s.checked || undefined}>
                    {s.checked && <IconCheck size={10} />}
                  </span>
                  <span className={classes.artifactName} title={s.name}>{s.name}</span>
                  <span className={classes.artifactMeta}>{s.language}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Scrollbar>

      <Modal.Footer>
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button
          variant="filled"
          onClick={handleSubmit}
          loading={submitting}
        >
          {hasArtifacts ? `Add${checkedCount > 0 ? ` (${checkedCount})` : ""}` : "Link"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
