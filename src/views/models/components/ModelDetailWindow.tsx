import { useEffect, useMemo, useState } from "react";
import {
  Anchor,
  Button,
  FloatingWindow,
  PresetCard,
  Scrollbar,
  SquareToggle,
  Tabs,
  formatBytes,
  formatRelativeTime,
} from "@bonobo/ui";
import {
  IconAdjustmentsAlt,
  IconBrandGit,
  IconCircleCheckFilled,
  IconClock,
  IconDatabase,
  IconDownload,
  IconExternalLink,
  IconFiles,
  IconHeart,
  IconSettings,
  IconStack2,
  IconTags,
  IconTrash,
  IconUser,
} from "@tabler/icons-react";
import type {
  HFSearchResult,
  RepoTreeFile,
  Sibling,
} from "@bonobo/shared-schemas";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useVram } from "../../../hooks/models/useVram.js";
import { usePresetForRepo } from "../../../hooks/models/usePresetForRepo.js";
import {
  apiGetRepo,
  apiGetRepoReadme,
  apiGetRepoTree,
} from "../../../services/modelPortalApi.js";
import { apiUpdatePreset } from "../../../services/llamaPresetApi.js";
import { bottomLeftMinimizedAnchor } from "../../../utils/floatingWindow.js";
import { StreamingMarkdown } from "../../../components/chat/messages/StreamingMarkdown.js";
import { AuthorAvatar } from "./AuthorAvatar.js";
import { ModelAvatar } from "../../../components/shared/ModelAvatar.js";
import { QuantPickerRow } from "./QuantPickerRow.js";
import { CapabilityTags } from "./CapabilityTags.js";
import { capabilityTagsFor } from "./modelCapabilities.js";
import { InferenceTuning } from "../../../components/settings/models/InferenceTuning.js";
import { useLocalPresets } from "../../../hooks/models/useLocalPresets.js";
import { groupInstalledByPreset } from "../../../components/shared/localModelGroups.js";
import { useDeleteModel } from "../../../components/shared/DeleteModelModal.js";
import classes from "./ModelDetailWindow.module.css";
import { PanelLoading } from "../../../components/shared/PanelLoading.js";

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

  // When this repo maps to a locally-installed preset, render the tuning
  // section. Hook returns null for HF-search-only repos, gating the UI.
  // The detail window is read-mostly — start/stop/restart still live in
  // Providers > Local. We pass isRunning=false so the tuning panel doesn't
  // show its in-place "Restart to apply" button; overrides still save on
  // edit and take effect on the next start of this preset.
  const matchedPreset = usePresetForRepo(repoId);
  const signalPresetChanged = useUIStore((s) => s.signalPresetChanged);
  // Local-echo of the two persisted preferences so the toggles flip
  // immediately on click. Seeded from `matchedPreset` and re-synced when the
  // store refetches via `signalPresetChanged` (the patch endpoint triggers
  // the same SSE signal that drives useLocalPresets).
  const [visibleLocal, setVisibleLocal] = useState<boolean>(
    matchedPreset ? matchedPreset.hidden !== true : true,
  );
  const [isDefaultLocal, setIsDefaultLocal] = useState<boolean>(
    matchedPreset?.isDefault === true,
  );
  const [prefsBusy, setPrefsBusy] = useState<"visible" | "default" | null>(null);
  useEffect(() => {
    if (!matchedPreset) return;
    setVisibleLocal(matchedPreset.hidden !== true);
    setIsDefaultLocal(matchedPreset.isDefault === true);
  }, [matchedPreset?.id, matchedPreset?.hidden, matchedPreset?.isDefault]);

  const toggleVisible = async (next: boolean) => {
    if (!matchedPreset || prefsBusy) return;
    setVisibleLocal(next);
    setPrefsBusy("visible");
    try {
      await apiUpdatePreset(matchedPreset.id, { hidden: !next });
      signalPresetChanged();
    } catch {
      setVisibleLocal(!next);
    } finally {
      setPrefsBusy(null);
    }
  };
  const toggleDefault = async (next: boolean) => {
    if (!matchedPreset || prefsBusy) return;
    setIsDefaultLocal(next);
    setPrefsBusy("default");
    try {
      await apiUpdatePreset(matchedPreset.id, { isDefault: next });
      signalPresetChanged();
    } catch {
      setIsDefaultLocal(!next);
    } finally {
      setPrefsBusy(null);
    }
  };

  // Seed is an HFSearchResult; the refreshed repo-info response adds an
  // optional `description`. Declaring it on the state type narrows cleanly
  // without importing the full RepoDetail shape here.
  const [result, setResult] = useState<
    (HFSearchResult & { description?: string }) | null
  >(seedResult);
  const [tree, setTree] = useState<RepoTreeFile[] | null>(null);
  const [readme, setReadme] = useState<string | null>(null);
  const [readmeLoading, setReadmeLoading] = useState(true);
  const [loading, setLoading] = useState(!seedResult);

  useEffect(() => {
    let cancelled = false;
    setLoading(!seedResult);
    setReadmeLoading(true);
    // Always refresh repo info: download counts may have moved since search,
    // and for Installed/Updates tabs we have no seed. README fans out in the
    // same batch so the section appears alongside repo metadata; failures
    // (no model card, rate-limit, etc.) silently fall back to the truncated
    // cardData description on the repo response.
    (async () => {
      try {
        const [repoResp, treeResp, readmeResp] = await Promise.allSettled([
          apiGetRepo(repoId),
          apiGetRepoTree(repoId),
          apiGetRepoReadme(repoId),
        ]);
        if (cancelled) return;
        if (repoResp.status === "fulfilled") setResult(repoResp.value.data);
        if (treeResp.status === "fulfilled") setTree(treeResp.value.data);
        if (readmeResp.status === "fulfilled") setReadme(readmeResp.value.data.content);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setReadmeLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [repoId, seedResult]);

  const ownerName = useMemo(() => {
    if (result?.author) return result.author;
    return repoId.split("/")[0];
  }, [result, repoId]);

  const installedHere = installed.filter((i) => i.repoId === repoId);
  const anyInstalled = installedHere.length > 0;
  const { presets: localPresets } = useLocalPresets();
  const installedGroups = useMemo(
    () => groupInstalledByPreset(localPresets, installedHere).filter((g) => g.files.length > 0),
    [localPresets, installedHere],
  );
  const { request: requestDelete, modal: deleteModal } = useDeleteModel();
  const hasUpdate = updates.some((u) => u.repoId === repoId && u.hasUpdate);
  const isGated = result ? result.gated !== false : false;
  const capabilityTags = result ? capabilityTagsFor(result) : [];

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
  // Header-pinned tabs. "Overview" is always available; "Tuning" only renders
  // when `matchedPreset` is non-null. The value sticks for the lifetime of the
  // open window (closing+reopening resets to "overview" because the body is
  // keyed by repoId). If the user is on Tuning and the preset disappears
  // mid-session (last quant uninstalled), `activeTab` clamps back to Overview.
  type DetailTab = "overview" | "quants" | "tuning";
  const [tab, setTab] = useState<DetailTab>("overview");
  const activeTab: DetailTab = tab === "tuning" && !matchedPreset ? "overview" : tab;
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
      className="bonoboFloating"
      title={repoId}
      titleIcon={
        matchedPreset ? (
          <ModelAvatar preset={matchedPreset} size={16} />
        ) : (
          <ModelAvatar avatarAuthor={ownerName} presetLabel={repoId} size={16} />
        )
      }
      onClose={onClose}
      minWidth={560}
      minHeight={420}
      defaultWidth="min(900px, 100vw - 40px)"
      defaultHeight="min(680px, 100vh - 120px)"
      minimizedAnchor={bottomLeftMinimizedAnchor}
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
              {isGated && <PresetCard.Badge color="gray">GATED</PresetCard.Badge>}
            </div>
            {capabilityTags.length > 0 && <CapabilityTags tags={capabilityTags} />}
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

        {/* Header-pinned tabs. The Tabs.List sits directly under the meta
            header (badges + capability tags + download counts) so it reads
            as a second header row, not a buried section. The active panel
            owns the scrollable body below. Tuning is gated on `matchedPreset`
            and elided from both the tab strip and panel set when absent. */}
        <Tabs
          value={activeTab}
          onChange={(v) => v && setTab(v as DetailTab)}
          variant="subtle"
          className={classes.tabsRoot}
        >
          <Tabs.List className={classes.tabsList}>
            <Tabs.Tab value="overview" leftSection={<IconFiles size={12} />}>
              Overview
            </Tabs.Tab>
            <Tabs.Tab value="quants" leftSection={<IconStack2 size={12} />}>
              Quantizations{siblings.length > 0 ? ` (${siblings.length})` : ""}
            </Tabs.Tab>
            {matchedPreset && (
              <Tabs.Tab value="tuning" leftSection={<IconAdjustmentsAlt size={12} />}>
                Tuning
              </Tabs.Tab>
            )}
          </Tabs.List>

          <Scrollbar
            variant="thin"
            className={classes.scrollBody}
            style={{ flex: 1, minHeight: 0 }}
          >
            <Tabs.Panel value="overview">
              {(readme || result?.description || readmeLoading) && (
                <section className={classes.section}>
                  <div className={classes.sectionTitle}>
                    {readme ? "Model card" : "Description"}
                  </div>
                  {readme ? (
                    <div className={classes.modelCard}>
                      <StreamingMarkdown content={readme} isStreaming={false} />
                    </div>
                  ) : readmeLoading ? (
                    <p className={classes.description}>{result?.description ?? "Loading model card…"}</p>
                  ) : result?.description ? (
                    <p className={classes.description}>{result.description}</p>
                  ) : null}
                </section>
              )}
              {anyInstalled && (
                <section className={classes.section}>
                  <div className={classes.sectionTitle}>
                    <IconCircleCheckFilled size={12} className={classes.installedIcon} />
                    <span>Installed</span>
                  </div>
                  <div className={classes.installedList}>
                    {installedGroups.flatMap(({ preset, files }) =>
                      files.map((f) => (
                        <div key={f.modelPath} className={classes.installedItem} title={f.modelPath}>
                          <code className={classes.installedPath}>{f.modelPath}</code>
                          <span className={classes.installedSize}>{formatBytes(f.sizeBytes)}</span>
                          <Button
                            variant="subtle"
                            size="compact-xs"
                            color="danger"
                            aria-label={`Uninstall ${f.filename}`}
                            title={`Uninstall ${f.filename}`}
                            onClick={() => requestDelete({ preset, files: [f] })}
                          >
                            <IconTrash size={12} />
                          </Button>
                        </div>
                      )),
                    )}
                  </div>
                </section>
              )}
              {matchedPreset && (
                <section className={classes.section}>
                  <div className={classes.sectionTitle}>
                    <IconSettings size={12} />
                    <span>Preferences</span>
                  </div>
                  <div className={classes.prefsList}>
                    <label className={classes.prefRow}>
                      <span className={classes.prefLabel}>
                        Visible in provider selection
                      </span>
                      <SquareToggle
                        checked={visibleLocal}
                        onChange={(e) => void toggleVisible(e.currentTarget.checked)}
                        aria-label="Visible in provider selection"
                        disabled={prefsBusy === "visible"}
                      />
                    </label>
                    <label className={classes.prefRow}>
                      <span className={classes.prefLabel}>Default startup model</span>
                      <SquareToggle
                        checked={isDefaultLocal}
                        onChange={(e) => void toggleDefault(e.currentTarget.checked)}
                        aria-label="Default startup model"
                        disabled={prefsBusy === "default"}
                      />
                    </label>
                  </div>
                </section>
              )}
              {result && result.tags.length > 0 && (
                <section className={classes.section}>
                  <div className={classes.sectionTitle}>
                    <IconTags size={12} />
                    <span>Tags</span>
                  </div>
                  <div className={classes.tagList}>
                    {result.tags.map((t) => (
                      <span key={t} className={classes.tag}>{t}</span>
                    ))}
                  </div>
                </section>
              )}

              <section className={classes.section}>
                <div className={classes.sectionTitle}>
                  <IconBrandGit size={12} />
                  <span>Repository</span>
                </div>
                <div className={classes.statsGrid}>
                  <div className={classes.stat}>
                    <span className={classes.statLabel}>
                      <IconUser size={11} className={classes.statIcon} />
                      Owner
                    </span>
                    <a
                      href={`https://huggingface.co/${ownerName}`}
                      target="_blank"
                      rel="noreferrer"
                      className={classes.ownerLink}
                      title={`Open ${ownerName} on Hugging Face`}
                    >
                      <AuthorAvatar author={ownerName} size={16} />
                      <span className={classes.statValue}>{ownerName}</span>
                    </a>
                  </div>
                  <div className={classes.stat}>
                    <span className={classes.statLabel}>
                      <IconClock size={11} className={classes.statIcon} />
                      Last modified
                    </span>
                    <span className={classes.statValue}>
                      {lastMod ? formatRelativeTime(lastMod) : "—"}
                    </span>
                  </div>
                  <div className={classes.stat}>
                    <span className={classes.statLabel}>
                      <IconDatabase size={11} className={classes.statIcon} />
                      Total GGUF size
                    </span>
                    <span className={classes.statValue}>
                      {totalBytes > 0 ? formatBytes(totalBytes) : "—"}
                    </span>
                  </div>
                </div>
              </section>
            </Tabs.Panel>

            <Tabs.Panel value="quants" className={classes.tabPanel}>
              <QuantizationsList
                loading={loading}
                hasResult={!!result}
                siblings={siblings}
                sortedSiblings={sortedSiblings}
                sortDir={sortDir}
                onToggleSort={() =>
                  setSortDir((d) => (d === "asc" ? "desc" : "asc"))
                }
                repoId={repoId}
                freeVramMB={freeVramMB}
                sizesByFilename={sizesByFilename}
              />
            </Tabs.Panel>

            {matchedPreset && (
              <Tabs.Panel value="tuning" className={classes.tabPanel}>
                <InferenceTuning
                  presetId={matchedPreset.id}
                  isRemote={false}
                  isRunning={false}
                  headless
                />
              </Tabs.Panel>
            )}
          </Scrollbar>
        </Tabs>
      </div>
      {deleteModal}
    </FloatingWindow>
  );
}

/* ── Quantizations list ────────────────────────────────────────
   Hoisted so the same body works whether we render under Tabs (when a
   matching local preset exists) or as a flat section (HF-search-only repos).
   Holds no local state — sort/loading live in the parent. */

interface QuantizationsListProps {
  loading: boolean;
  hasResult: boolean;
  siblings: Sibling[];
  sortedSiblings: Sibling[];
  sortDir: "asc" | "desc";
  onToggleSort: () => void;
  repoId: string;
  freeVramMB: number | null;
  sizesByFilename: Record<string, number>;
}

function QuantizationsList({
  loading,
  hasResult,
  siblings,
  sortedSiblings,
  sortDir,
  onToggleSort,
  repoId,
  freeVramMB,
  sizesByFilename,
}: QuantizationsListProps) {
  if (loading && !hasResult) {
    return <PanelLoading variant="list" rows={4} rowHeight={44} />;
  }
  if (hasResult && siblings.length === 0) {
    return <div className={classes.loading}>No GGUF files in this repo.</div>;
  }
  if (siblings.length === 0) return null;
  return (
    <>
      <div className={classes.quantsHeader}>
        <span>Quant</span>
        <span>File</span>
        <button
          type="button"
          className={classes.quantsHeaderSortBtn}
          onClick={onToggleSort}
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
  );
}
