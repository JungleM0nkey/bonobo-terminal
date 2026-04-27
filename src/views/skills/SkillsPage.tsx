import { useEffect, useMemo, type MutableRefObject } from "react";
import { Alert } from "@bonobo/ui";
import { SkillFilterBar } from "./SkillFilterBar.js";
import { SkillsList } from "./SkillsList.js";
import { SkillDetailPanel } from "./SkillDetailPanel.js";
import { SkillImportDialog } from "./dialogs/SkillImportDialog.js";
import {
  FILTER_CHIPS,
  useSkillsPageState,
  type FilterChip,
  type UnifiedSkill,
} from "./useSkillsPageState.js";
import classes from "./SkillsPage.module.css";

interface Props {
  /** Wired up by RightPanel so its toolbar Rescan ActionIcon can drive this page. */
  onRescanRef?: MutableRefObject<(() => void) | null>;
}

function emptyCounts(): Record<FilterChip, number> {
  return { all: 0, active: 0, inactive: 0, broken: 0, pending: 0, scripts: 0 };
}

function countFor(skills: UnifiedSkill[]): Record<FilterChip, number> {
  const c = emptyCounts();
  c.all = skills.length;
  for (const s of skills) {
    if (s.kind === "imported") {
      if (s.data.enabled) c.active++;
      else c.inactive++;
      if (s.data.broken) c.broken++;
      if (s.data.pendingReview) c.pending++;
      if (s.data.allowBundledScripts) c.scripts++;
    } else if (s.data.hasBundledScripts) {
      c.scripts++;
    }
  }
  return c;
}

export function SkillsPage({ onRescanRef }: Props) {
  const state = useSkillsPageState();

  // Wire the Rescan toolbar button. Re-bind whenever the action ref changes
  // (which it does when the underlying api callbacks change).
  useEffect(() => {
    if (!onRescanRef) return;
    onRescanRef.current = state.actions.doRescan;
    return () => {
      if (onRescanRef.current === state.actions.doRescan) onRescanRef.current = null;
    };
  }, [onRescanRef, state.actions.doRescan]);

  // (Tab-badge clear is owned by RightPanel via activeTab — see RightPanel.tsx
  // useEffect on activeTab === "skills". Doing it here would break under
  // PanelTabs' mount-once-keep-alive panel behavior.)

  // Per-chip counts driven by the unfiltered universe so the chip badges
  // reflect the catalogue, not the current filter state.
  const allUnified = useMemo<UnifiedSkill[]>(() => {
    if (!state.data) return [];
    const importedIds = new Set(state.data.imported.map((s) => s.id));
    const out: UnifiedSkill[] = state.data.imported.map((data) => ({ kind: "imported" as const, data }));
    for (const data of state.data.available) {
      if (!importedIds.has(data.id)) out.push({ kind: "available" as const, data });
    }
    return out;
  }, [state.data]);

  const counts = useMemo(() => countFor(allUnified), [allUnified]);
  const hasAnyData = allUnified.length > 0;
  const searchOrFilterActive = state.search.length > 0 || state.activeFilter !== "all";

  return (
    <div className={classes.page}>
      <SkillFilterBar
        search={state.search}
        onSearchChange={state.setSearch}
        activeFilter={state.activeFilter}
        onFilterChange={state.setActiveFilter}
        counts={counts}
      />

      {state.error && (
        <Alert
          color="red"
          variant="light"
          withCloseButton
          onClose={state.clearError}
          className={classes.errorBanner}
        >
          {state.error}
        </Alert>
      )}

      <div className={classes.split}>
        <div className={classes.master}>
          <SkillsList
            skills={state.filteredSkills}
            selectedId={state.selectedId}
            onSelect={state.setSelectedId}
            loading={state.loading}
            hasAnyData={hasAnyData}
            searchOrFilterActive={searchOrFilterActive}
          />
        </div>
        <div className={classes.detail}>
          <SkillDetailPanel
            skill={state.selectedSkill}
            importing={state.importing}
            onImport={state.actions.doImport}
            onUnimport={state.actions.doUnimport}
            onToggleEnabled={state.actions.doToggleEnabled}
            onToggleScripts={state.actions.doToggleScripts}
          />
        </div>
      </div>

      {state.suspiciousDialog && (
        <SkillImportDialog
          opened
          skillName={state.suspiciousDialog.name}
          flags={state.suspiciousDialog.flags}
          excerpts={state.suspiciousDialog.excerpts}
          onConfirm={state.confirmSuspiciousImport}
          onCancel={state.dismissSuspiciousDialog}
        />
      )}
    </div>
  );
}

// Re-export for callers that want chip metadata (currently nobody outside).
export { FILTER_CHIPS };
