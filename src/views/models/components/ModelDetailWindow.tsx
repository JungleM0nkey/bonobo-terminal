import { useEffect, useMemo, useState } from "react";
import {
  Anchor,
  Button,
  FloatingWindow,
  PresetCard,
  Scrollbar,
  formatBytes,
  formatRelativeTime,
} from "@bonobo/ui";
import {
  IconDownload,
  IconExternalLink,
  IconFiles,
  IconHeart,
} from "@tabler/icons-react";
import type { HFSearchResult, RepoTreeFile } from "@bonobo/shared-schemas";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useVram } from "../../../hooks/useVram.js";
import {
  apiGetRepo,
  apiGetRepoTree,
} from "../../../services/modelPortalApi.js";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { QuantPickerRow } from "./QuantPickerRow.js";
import classes from "./ModelDetailWindow.module.css";

/** Mounted at AppLayout root so the floating window can be opened from
 *  anywhere in the app — Models tab and chat alike. When no repoId is open,
 *  the AppLayout-side gate prevents this from rendering at all. */
export function ModelDetailWindow() {
  const repoId = useModelsStore((s) => s.detailRepoId);
  const close = useModelsStore((s) => s.closeModelDetail);
  if (!repoId) return null;
  return <ModelDetailWindowBody key={repoId} repoId={repoId} onClose={close} />;
}

interface BodyProps {
  repoId: string;
  onClose: () => void;
}

function ModelDetailWindowBody({ repoId, onClose }: BodyProps) {
  // Seed from cached search results for instant render; refresh in parallel.
  const seedResult = useModelsStore((s) =>
    s.searchResults.find((r) => r.id === repoId) ?? null,
  );
  const installed = useModelsStore((s) => s.installed);
  const updates = useModelsStore((s) => s.updates);
  const vram = useVram();
  const freeVramMB = vram ? Math.max(0, vram.totalMB - vram.usedMB) : null;

  // Seed is an HFSearchResult; the refreshed repo-info response adds an
  // optional `description`. Declaring it on the state type narrows cleanly
  // without importing the full RepoDetail shape here.
  const [result, setResult] = useState<
    (HFSearchResult & { description?: string }) | null
  >(seedResult);
  const [tree, setTree] = useState<RepoTreeFile[] | null>(null);
  const [loading, setLoading] = useState(!seedResult);

  useEffect(() => {
    let cancelled = false;
    setLoading(!seedResult);
    // Always refresh repo info: download counts may have moved since search,
    // and for Installed/Updates tabs we have no seed.
    (async () => {
      try {
        const [repoResp, treeResp] = await Promise.allSettled([
          apiGetRepo(repoId),
          apiGetRepoTree(repoId),
        ]);
        if (cancelled) return;
        if (repoResp.status === "fulfilled") setResult(repoResp.value.data);
        if (treeResp.status === "fulfilled") setTree(treeResp.value.data);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [repoId, seedResult]);

  const ownerName = useMemo(() => {
    if (result?.author) return result.author;
    return repoId.split("/")[0];
  }, [result, repoId]);

  const anyInstalled = installed.some((i) => i.repoId === repoId);
  const hasUpdate = updates.some((u) => u.repoId === repoId && u.hasUpdate);
  const isGated = result ? result.gated !== false : false;

  // Build a sizes map from the tree response; fall back to sibling.size (may
  // be undefined) so rendering still works if the tree fetch failed.
  const sizesByFilename = useMemo(() => {
    const m: Record<string, number> = {};
    if (tree) for (const f of tree) m[f.rfilename] = f.lfs?.size ?? f.size;
    return m;
  }, [tree]);

  const siblings = result?.siblings ?? [];
  const totalBytes = siblings.reduce(
    (acc, s) => acc + (s.size ?? sizesByFilename[s.rfilename] ?? 0),
    0,
  );
  const lastMod = result?.lastModified ? new Date(result.lastModified).getTime() : null;

  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const sortedSiblings = useMemo(() => {
    return [...siblings].sort((a, b) => {
      const sa = a.size ?? sizesByFilename[a.rfilename];
      const sb = b.size ?? sizesByFilename[b.rfilename];
      // Unknown-size files always sink to the bottom regardless of direction.
      if (sa == null && sb == null) return 0;
      if (sa == null) return 1;
      if (sb == null) return -1;
      return sortDir === "asc" ? sa - sb : sb - sa;
    });
  }, [siblings, sizesByFilename, sortDir]);

  return (
    <FloatingWindow
      title={repoId}
      titleIcon={<AuthorAvatar author={ownerName} size={16} />}
      onClose={onClose}
      minWidth={560}
      minHeight={420}
      defaultWidth="min(900px, 100vw - 40px)"
      defaultHeight="min(680px, 100vh - 120px)"
      headerExtras={
        <Anchor
          href={`https://huggingface.co/${repoId}`}
          target="_blank"
          rel="noreferrer"
          aria-label="Open on Hugging Face"
          title="Open on Hugging Face"
        >
          <IconExternalLink size={14} />
        </Anchor>
      }
    >
      <div className={classes.body}>
        <div className={classes.header}>
          <div className={classes.headerText}>
            <div className={classes.titleRow}>
              {hasUpdate && <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>}
              {anyInstalled && !hasUpdate && <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>}
              {isGated && <PresetCard.Badge color="gray">GATED</PresetCard.Badge>}
            </div>
            {result && (
              <div className={classes.metaRow}>
                <span className={classes.metaItem}>
                  <IconDownload size={12} />
                  {result.downloads.toLocaleString()} downloads
                </span>
                <span className={classes.metaItem}>
                  <IconHeart size={12} />
                  {result.likes.toLocaleString()} likes
                </span>
                <span className={classes.metaItem}>
                  <IconFiles size={12} />
                  {siblings.length} GGUF {siblings.length === 1 ? "file" : "files"}
                </span>
              </div>
            )}
          </div>
          {isGated && (
            <Anchor
              href={`https://huggingface.co/${repoId}`}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="filled" size="xs">Accept on HF</Button>
            </Anchor>
          )}
        </div>

        <Scrollbar
          variant="thin"
          className={classes.scrollBody}
          style={{ flex: 1, minHeight: 0 }}
        >
          {result?.description && (
            <section className={classes.section}>
              <div className={classes.sectionTitle}>Description</div>
              <p className={classes.description}>{result.description}</p>
            </section>
          )}
          {result && result.tags.length > 0 && (
            <section className={classes.section}>
              <div className={classes.sectionTitle}>Tags</div>
              <div className={classes.tagList}>
                {result.tags.map((t) => (
                  <span key={t} className={classes.tag}>{t}</span>
                ))}
              </div>
            </section>
          )}

          <section className={classes.section}>
            <div className={classes.sectionTitle}>Repository</div>
            <div className={classes.statsGrid}>
              <div className={classes.stat}>
                <span className={classes.statLabel}>Owner</span>
                <span className={classes.statValue}>{ownerName}</span>
              </div>
              <div className={classes.stat}>
                <span className={classes.statLabel}>Last modified</span>
                <span className={classes.statValue}>
                  {lastMod ? formatRelativeTime(lastMod) : "—"}
                </span>
              </div>
              <div className={classes.stat}>
                <span className={classes.statLabel}>Total GGUF size</span>
                <span className={classes.statValue}>
                  {totalBytes > 0 ? formatBytes(totalBytes) : "—"}
                </span>
              </div>
            </div>
          </section>

          <section className={classes.section}>
            <div className={classes.sectionTitle}>
              Quantizations ({siblings.length})
            </div>
            {loading && !result && (
              <div className={classes.loading}>Loading…</div>
            )}
            {result && siblings.length === 0 && (
              <div className={classes.loading}>No GGUF files in this repo.</div>
            )}
            {siblings.length > 0 && (
              <>
                <div className={classes.quantsHeader}>
                  <span>Quant</span>
                  <span>File</span>
                  <button
                    type="button"
                    className={classes.quantsHeaderSortBtn}
                    onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                    aria-label={`Sort by size ${sortDir === "asc" ? "descending" : "ascending"}`}
                  >
                    Size {sortDir === "asc" ? "▲" : "▼"}
                  </button>
                  <span />
                  <span />
                </div>
                <div className={classes.quantsTable}>
                  {sortedSiblings.map((s) => (
                    <QuantPickerRow
                      key={s.rfilename}
                      sibling={s}
                      repoId={repoId}
                      freeVramMB={freeVramMB}
                      sizeOverride={sizesByFilename[s.rfilename]}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        </Scrollbar>
      </div>
    </FloatingWindow>
  );
}
