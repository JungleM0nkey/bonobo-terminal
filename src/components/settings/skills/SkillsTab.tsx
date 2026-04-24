import { useEffect, useState, useCallback } from "react";
import { Button } from "@bonobo/ui";
import { useSkillsApi, type SkillsPayload } from "../../../hooks/useSkillsApi.js";
import { SkillsAvailableList } from "./SkillsAvailableList.js";
import { SkillsImportedList } from "./SkillsImportedList.js";
import { SkillImportDialog } from "./SkillImportDialog.js";
import styles from "./SkillsTab.module.css";

export function SkillsTab() {
  const { list, importSkill, unimportSkill, patchSkill, rescan, markViewed } = useSkillsApi();
  const [data, setData] = useState<SkillsPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [suspiciousDialog, setSuspiciousDialog] = useState<{
    open: boolean;
    id: string;
    name: string;
    flags: string[];
    excerpts?: Record<string, string[]>;
  } | null>(null);

  const refresh = useCallback(async () => {
    try { setErr(null); setData(await list()); }
    catch (e) { setErr(String(e)); }
  }, [list]);

  useEffect(() => {
    refresh();
    markViewed().catch(() => {});
  }, [refresh, markViewed]);

  const doImport = useCallback(async (id: string) => {
    setImporting(id);
    try {
      const res = await importSkill(id);
      if ("flags" in res) {
        const skill = data?.available.find((a) => a.id === id);
        setSuspiciousDialog({
          open: true,
          id,
          name: skill?.name ?? id,
          flags: res.flags,
          excerpts: res.excerpts,
        });
      } else {
        await refresh();
      }
    } catch (e) { setErr(String(e)); }
    finally { setImporting(null); }
  }, [importSkill, refresh]);

  const onDialogConfirm = useCallback(async () => {
    if (!suspiciousDialog) return;
    setImporting(suspiciousDialog.id);
    try {
      const res = await importSkill(suspiciousDialog.id, true);
      if ("ok" in res) await refresh();
      setSuspiciousDialog(null);
    } catch (e) { setErr(String(e)); }
    finally { setImporting(null); }
  }, [suspiciousDialog, importSkill, refresh]);

  const onDialogCancel = useCallback(() => setSuspiciousDialog(null), []);

  const doUnimport = useCallback(async (id: string) => {
    try { await unimportSkill(id); await refresh(); }
    catch (e) { setErr(String(e)); }
  }, [unimportSkill, refresh]);

  const doToggleEnabled = useCallback(async (id: string, enabled: boolean) => {
    try { await patchSkill(id, { enabled }); await refresh(); }
    catch (e) { setErr(String(e)); }
  }, [patchSkill, refresh]);

  const doToggleScripts = useCallback(async (id: string, allowBundledScripts: boolean) => {
    try { await patchSkill(id, { allowBundledScripts }); await refresh(); }
    catch (e) { setErr(String(e)); }
  }, [patchSkill, refresh]);

  const doRescan = useCallback(async () => {
    try { setData(await rescan()); }
    catch (e) { setErr(String(e)); }
  }, [rescan]);

  if (!data) return <div>{err ? `Error: ${err}` : "Loading..."}</div>;

  return (
    <div className={styles.container}>
      {suspiciousDialog && (
        <SkillImportDialog
          opened={suspiciousDialog.open}
          skillName={suspiciousDialog.name}
          flags={suspiciousDialog.flags}
          excerpts={suspiciousDialog.excerpts}
          onConfirm={onDialogConfirm}
          onCancel={onDialogCancel}
        />
      )}
      {err && <div style={{ color: "red" }}>{err}</div>}
      <Button onClick={doRescan}>Rescan</Button>

      <div className={styles.panel}>
        <div className={styles.panelTitle}>Imported ({data.imported.length})</div>
        <SkillsImportedList
          items={data.imported}
          onUnimport={doUnimport}
          onToggleEnabled={doToggleEnabled}
          onToggleScripts={doToggleScripts}
        />
      </div>

      <div className={styles.panel}>
        <div className={styles.panelTitle}>Available to import ({data.available.length})</div>
        <SkillsAvailableList items={data.available} onImport={doImport} importing={importing} />
      </div>
    </div>
  );
}
