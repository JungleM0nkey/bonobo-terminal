import { useEffect, useState } from "react";
import { apiFetch } from "../../services/api";
import { useRunnersStore } from "../../stores/runnersStore";
import styles from "./RunnerPreview.module.css";

export interface RunnerPreviewProps {
  projectId: string;
  rid: string;
}

export function RunnerPreview({ projectId, rid }: RunnerPreviewProps) {
  const runner = useRunnersStore((s) => s.byProject[projectId]?.[rid]);
  const [sealed, setSealed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/api/projects/${projectId}/runners/${rid}/preview/seal-cookie`, { method: "POST" })
      .then(() => { if (!cancelled) setSealed(true); })
      .catch(() => { if (!cancelled) setSealed(false); });
    return () => { cancelled = true; };
  }, [projectId, rid]);

  if (!runner) {
    return <div className={styles.placeholder}>No runner selected.</div>;
  }

  const src = sealed
    ? `/api/projects/${projectId}/runners/${rid}/preview/?previewToken=${runner.previewToken}&_=${reloadKey}`
    : "";

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <span className={styles.statusLabel} data-status={runner.status}>{runner.status}</span>
        <span className={styles.spacer} />
        <button className={styles.btn} onClick={() => setReloadKey((k) => k + 1)} disabled={!sealed || runner.status !== "running"}>
          Reload
        </button>
        <a
          className={styles.btn}
          href={src || "#"}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={!sealed || runner.status !== "running"}
        >
          Open in new tab
        </a>
      </div>
      <div className={styles.frameWrap}>
        {sealed && runner.status === "running" ? (
          <iframe
            key={reloadKey}
            title={`runner-${rid}`}
            src={src}
            sandbox="allow-scripts allow-forms"
            className={styles.frame}
          />
        ) : (
          <div className={styles.placeholder}>
            {!sealed ? "Initialising preview…" : `Runner ${runner.status}. Start it to resume preview.`}
            {runner.errorReason && <div className={styles.reason}>{runner.errorReason}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
