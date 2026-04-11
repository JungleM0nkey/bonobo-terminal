/**
 * Custom blocky modal for creating a new project.
 * Uses the app's established modal system (no Mantine Modal).
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { IconX } from "@tabler/icons-react";
import { DirectoryPicker } from "../shared/DirectoryPicker";
import classes from "./CreateProjectModal.module.css";

interface Props {
  opened: boolean;
  onClose: () => void;
  onCreate: (data: { name: string; cwd: string; description?: string; tags?: string[] }) => Promise<unknown>;
  /** When creating from a chat context menu, show which chat is being linked. */
  linkedChatTitle?: string;
}

export function CreateProjectModal({ opened, onClose, onCreate, linkedChatTitle }: Props) {
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);

  // Focus name input on open
  useEffect(() => {
    if (opened) {
      requestAnimationFrame(() => nameRef.current?.focus());
    }
  }, [opened]);

  const reset = useCallback(() => {
    setName("");
    setCwd("");
    setDescription("");
    setTags([]);
    setTagInput("");
    setError(null);
  }, []);

  const handleClose = useCallback(() => {
    if (loading) return;
    reset();
    onClose();
  }, [loading, reset, onClose]);

  const handleSubmit = useCallback(async () => {
    if (!name.trim() || !cwd.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      await onCreate({
        name: name.trim(),
        cwd: cwd.trim(),
        description: description.trim() || undefined,
        tags: tags.length > 0 ? tags : undefined,
      });
      reset();
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [name, cwd, description, tags, loading, onCreate, reset, onClose]);

  const handleFieldKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
      if (e.key === "Escape") handleClose();
    },
    [handleSubmit, handleClose],
  );

  const addTag = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (trimmed && !tags.includes(trimmed)) {
        setTags((prev) => [...prev, trimmed]);
      }
      setTagInput("");
    },
    [tags],
  );

  const removeTag = useCallback((tag: string) => {
    setTags((prev) => prev.filter((t) => t !== tag));
  }, []);

  const handleTagKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && tagInput.trim()) {
        e.preventDefault();
        addTag(tagInput);
      }
      if (e.key === "Backspace" && !tagInput && tags.length > 0) {
        setTags((prev) => prev.slice(0, -1));
      }
      if (e.key === "Escape") handleClose();
    },
    [tagInput, tags, addTag, handleClose],
  );

  // Close on overlay click
  const handleOverlayClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) handleClose();
    },
    [handleClose],
  );

  if (!opened) return null;

  const canSubmit = name.trim().length > 0 && cwd.trim().length > 0 && !loading;

  return (
    <div className={classes.modalOverlay} onClick={handleOverlayClick}>
      <div className={classes.modal}>
        {/* Header */}
        <div className={classes.modalHeader}>
          <span className={classes.modalTitle}>New Project</span>
          <button className={classes.modalClose} onClick={handleClose} aria-label="Close">
            <IconX size={12} />
          </button>
        </div>

        {/* Body */}
        <div className={classes.modalBody}>
          {error && <div className={classes.modalError}>{error}</div>}

          {linkedChatTitle && (
            <div className={classes.linkedChat}>
              Linking chat: <strong>{linkedChatTitle}</strong>
            </div>
          )}

          <div className={classes.fieldGroup}>
            <label className={classes.fieldLabel} data-required>Name</label>
            <input
              ref={nameRef}
              className={classes.fieldInput}
              type="text"
              placeholder="my-app"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={handleFieldKeyDown}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className={classes.fieldGroup}>
            <label className={classes.fieldLabel} data-required>Working Directory</label>
            <DirectoryPicker
              value={cwd}
              onChange={setCwd}
              placeholder="/home/user/projects/my-app"
              onEscape={handleClose}
              onSubmit={handleSubmit}
            />
          </div>

          <div className={classes.fieldGroup}>
            <label className={classes.fieldLabel}>Description</label>
            <textarea
              className={classes.fieldTextarea}
              placeholder="Optional project description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") handleClose(); }}
              rows={2}
              spellCheck={false}
            />
          </div>

          <div className={classes.fieldGroup}>
            <label className={classes.fieldLabel}>Tags</label>
            <div
              className={classes.tagsContainer}
              onClick={() => tagInputRef.current?.focus()}
            >
              {tags.map((tag) => (
                <span key={tag} className={classes.tag}>
                  {tag}
                  <button
                    className={classes.tagRemove}
                    onClick={(e) => { e.stopPropagation(); removeTag(tag); }}
                    aria-label={`Remove ${tag}`}
                  >
                    x
                  </button>
                </span>
              ))}
              <input
                ref={tagInputRef}
                className={classes.tagInput}
                type="text"
                placeholder={tags.length === 0 ? "Type and press Enter" : ""}
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleTagKeyDown}
                onBlur={() => { if (tagInput.trim()) addTag(tagInput); }}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className={classes.modalActions}>
          <button className={classes.modalBtnCancel} onClick={handleClose}>
            Cancel
          </button>
          <button
            className={classes.modalBtnPrimary}
            onClick={handleSubmit}
            disabled={!canSubmit}
          >
            {loading ? "Creating..." : "Create"}
          </button>
        </div>
      </div>
    </div>
  );
}
