import { useRef, useCallback, useState } from "react";
import { isImageFile, validateFile } from "../utils/fileValidation";

/**
 * Manages file attachment state: selection, validation, preview URL, and cleanup.
 * Uses a ref to track the current preview URL to avoid stale closures on rapid re-attach.
 */
export function useFileAttachment() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [knowledgeMode, setKnowledgeMode] = useState(false);
  const previewUrlRef = useRef<string | null>(null);

  const clearFile = useCallback(() => {
    setAttachedFile(null);
    setFileError(null);
    setKnowledgeMode(false);
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const doAttachFile = useCallback(
    (file: File) => {
      setFileError(null);
      const error = validateFile(file);
      if (error) {
        setFileError(error);
        return;
      }
      setAttachedFile(file);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);

      if (isImageFile(file)) {
        const url = URL.createObjectURL(file);
        previewUrlRef.current = url;
        setPreviewUrl(url);
      } else {
        previewUrlRef.current = null;
        setPreviewUrl(null); // text files get icon-only chip
      }
    },
    []
  );

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      doAttachFile(file);
    },
    [doAttachFile]
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of items) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            doAttachFile(file);
            return;
          }
        }
      }
      // If no files found, let normal text paste proceed
    },
    [doAttachFile]
  );

  return {
    attachedFile,
    previewUrl,
    fileError,
    knowledgeMode,
    setKnowledgeMode,
    fileInputRef,
    clearFile,
    doAttachFile,
    handleFileSelect,
    handlePaste,
  };
}
