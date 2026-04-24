import { useEffect, useState, useCallback } from "react";
import { Button } from "@bonobo/ui";
import { useSkillsApi, type SkillsPayload } from "../../../hooks/useSkillsApi.js";
import { SkillsAvailableList } from "./SkillsAvailableList.js";
import { SkillsImportedList } from "./SkillsImportedList.js";
import styles from "./SkillsTab.module.css";

export function SkillsTab() {
  const { list, importSkill, unimportSkill, patchSkill, rescan, markViewed } = useSkillsApi();
  const [data, setData] = useState<SkillsPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);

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
        // Suspicious — dialog wired in Task 17
        setErr(`Skill flagged: ${res.flags.join(", ")} — confirmation dialog pending (Task 17)`);
      } else {
        await refresh();
      }
    } catch (e) { setErr(String(e)); }
    finally { setImporting(null); }
  }, [importSkill, refresh]);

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
