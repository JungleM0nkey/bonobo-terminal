import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useSkillsApi,
  type DiscoveredSkill,
  type ImportedSkill,
  type SkillsPayload,
} from "../../hooks/system/useSkillsApi.js";

export type FilterChip = "all" | "active" | "inactive" | "broken" | "pending" | "scripts";

export type UnifiedSkill =
  | { kind: "imported"; data: ImportedSkill }
  | { kind: "available"; data: DiscoveredSkill };

export interface SuspiciousDialogState {
  id: string;
  name: string;
  flags: string[];
  excerpts?: Record<string, string[]>;
}

export const FILTER_CHIPS: { id: FilterChip; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "inactive", label: "Inactive" },
  { id: "broken", label: "Broken" },
  { id: "pending", label: "Pending" },
  { id: "scripts", label: "Scripts" },
];

function applyFilter(skill: UnifiedSkill, filter: FilterChip): boolean {
  if (filter === "all") return true;
  if (skill.kind === "imported") {
    const s = skill.data;
    switch (filter) {
      case "active": return s.enabled;
      case "inactive": return !s.enabled;
      case "broken": return Boolean(s.broken);
      case "pending": return Boolean(s.pendingReview);
      case "scripts": return s.allowBundledScripts;
    }
  } else if (filter === "scripts") {
    return skill.data.hasBundledScripts;
  }
  // imported-only filters hide available rows
  return false;
}

function applySearch(skill: UnifiedSkill, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  const name = skill.data.name.toLowerCase();
  const dir = skill.data.dir.toLowerCase();
  return name.includes(needle) || dir.includes(needle);
}

function unifyAndDedupe(payload: SkillsPayload): UnifiedSkill[] {
  const importedIds = new Set(payload.imported.map((s) => s.id));
  const out: UnifiedSkill[] = payload.imported.map((data) => ({ kind: "imported" as const, data }));
  for (const data of payload.available) {
    if (!importedIds.has(data.id)) out.push({ kind: "available", data });
  }
  return out;
}

export interface SkillsPageState {
  data: SkillsPayload | null;
  loading: boolean;
  error: string | null;
  clearError: () => void;

  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  search: string;
  setSearch: (s: string) => void;
  activeFilter: FilterChip;
  setActiveFilter: (f: FilterChip) => void;

  filteredSkills: UnifiedSkill[];
  selectedSkill: UnifiedSkill | null;

  importing: string | null;
  suspiciousDialog: SuspiciousDialogState | null;
  dismissSuspiciousDialog: () => void;
  confirmSuspiciousImport: () => Promise<void>;

  actions: {
    doImport: (id: string) => Promise<void>;
    doUnimport: (id: string) => Promise<void>;
    doToggleEnabled: (id: string, enabled: boolean) => Promise<void>;
    doToggleScripts: (id: string, allow: boolean) => Promise<void>;
    doRescan: () => Promise<void>;
  };
}

export function useSkillsPageState(): SkillsPageState {
  const { list, importSkill, unimportSkill, patchSkill, rescan, markViewed } = useSkillsApi();

  const [data, setData] = useState<SkillsPayload | null>(null);
  // Start in loading state so the empty-list flash before the first fetch
  // doesn't show "no skills found." The initial refresh() flips it false.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterChip>("all");
  const [importing, setImporting] = useState<string | null>(null);
  const [suspiciousDialog, setSuspiciousDialog] = useState<SuspiciousDialogState | null>(null);

  // Track whether the user has explicitly chosen a row, so refresh() doesn't keep
  // hijacking selection back to whatever the new "first row" is.
  const userPickedRef = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await list();
      setData(payload);
      return payload;
    } catch (e) {
      setError(String(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [list]);

  // Initial load + mark-as-viewed
  useEffect(() => {
    void refresh();
    markViewed().catch(() => {});
  }, [refresh, markViewed]);

  const filteredSkills = useMemo(() => {
    if (!data) return [];
    return unifyAndDedupe(data).filter((s) => applyFilter(s, activeFilter) && applySearch(s, search));
  }, [data, activeFilter, search]);

  // Auto-select first row when nothing is selected (or selected row is no longer
  // visible under the current filter). Skip when the user explicitly cleared.
  useEffect(() => {
    if (!data) return;
    if (filteredSkills.length === 0) return;
    if (selectedId && filteredSkills.some((s) => s.data.id === selectedId)) return;
    if (userPickedRef.current && selectedId === null) return;
    setSelectedId(filteredSkills[0].data.id);
  }, [filteredSkills, selectedId, data]);

  const handleSetSelectedId = useCallback((id: string | null) => {
    userPickedRef.current = true;
    setSelectedId(id);
  }, []);

  const selectedSkill = useMemo(() => {
    if (!data || !selectedId) return null;
    const fromImported = data.imported.find((s) => s.id === selectedId);
    if (fromImported) return { kind: "imported" as const, data: fromImported };
    const fromAvailable = data.available.find((s) => s.id === selectedId);
    if (fromAvailable) return { kind: "available" as const, data: fromAvailable };
    return null;
  }, [data, selectedId]);

  const doImport = useCallback(async (id: string) => {
    setImporting(id);
    try {
      const res = await importSkill(id);
      if ("flags" in res) {
        const skill = data?.available.find((a) => a.id === id);
        setSuspiciousDialog({ id, name: skill?.name ?? id, flags: res.flags, excerpts: res.excerpts });
      } else {
        setSelectedId(id); // keep focus on the just-imported row
        await refresh();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setImporting(null);
    }
  }, [importSkill, refresh, data]);

  const confirmSuspiciousImport = useCallback(async () => {
    if (!suspiciousDialog) return;
    const id = suspiciousDialog.id;
    setImporting(id);
    try {
      const res = await importSkill(id, true);
      if ("ok" in res) {
        setSelectedId(id);
        await refresh();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      // Always close the dialog: a network error or repeat-flags response would
      // otherwise leave the modal open with stale state and no path forward.
      setSuspiciousDialog(null);
      setImporting(null);
    }
  }, [suspiciousDialog, importSkill, refresh]);

  const dismissSuspiciousDialog = useCallback(() => setSuspiciousDialog(null), []);

  const doUnimport = useCallback(async (id: string) => {
    try {
      await unimportSkill(id);
      // Selection will repoint via the auto-select effect once data refreshes.
      if (selectedId === id) setSelectedId(null);
      userPickedRef.current = false;
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  }, [unimportSkill, refresh, selectedId]);

  // Optimistic local mutation of the imported list — caller patches the field,
  // we revert by refetching on error.
  const patchImportedLocally = useCallback((id: string, mut: (s: ImportedSkill) => ImportedSkill) => {
    setData((prev) => {
      if (!prev) return prev;
      const idx = prev.imported.findIndex((s) => s.id === id);
      if (idx === -1) return prev;
      const next = prev.imported.slice();
      next[idx] = mut(next[idx]);
      return { ...prev, imported: next };
    });
  }, []);

  const doToggleEnabled = useCallback(async (id: string, enabled: boolean) => {
    patchImportedLocally(id, (s) => ({ ...s, enabled }));
    try {
      await patchSkill(id, { enabled });
    } catch (e) {
      setError(String(e));
      await refresh();
    }
  }, [patchImportedLocally, patchSkill, refresh]);

  const doToggleScripts = useCallback(async (id: string, allowBundledScripts: boolean) => {
    patchImportedLocally(id, (s) => ({ ...s, allowBundledScripts }));
    try {
      await patchSkill(id, { allowBundledScripts });
    } catch (e) {
      setError(String(e));
      await refresh();
    }
  }, [patchImportedLocally, patchSkill, refresh]);

  const doRescan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await rescan();
      setData(payload);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [rescan]);

  const clearError = useCallback(() => setError(null), []);

  return {
    data,
    loading,
    error,
    clearError,
    selectedId,
    setSelectedId: handleSetSelectedId,
    search,
    setSearch,
    activeFilter,
    setActiveFilter,
    filteredSkills,
    selectedSkill,
    importing,
    suspiciousDialog,
    dismissSuspiciousDialog,
    confirmSuspiciousImport,
    actions: { doImport, doUnimport, doToggleEnabled, doToggleScripts, doRescan },
  };
}
