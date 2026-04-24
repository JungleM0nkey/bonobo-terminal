import { Button } from "@bonobo/ui";
import type { ImportedSkill } from "../../../hooks/useSkillsApi.js";
import styles from "./SkillsTab.module.css";

interface Props {
  items: ImportedSkill[];
  onUnimport: (id: string) => void;
  onToggleEnabled: (id: string, enabled: boolean) => void;
  onToggleScripts: (id: string, allow: boolean) => void;
}

export function SkillsImportedList({ items, onUnimport, onToggleEnabled, onToggleScripts }: Props) {
  if (items.length === 0) return <div>No skills imported yet.</div>;
  return (
    <div>
      {items.map((s) => (
        <div key={s.id} className={styles.skillRow}>
          <span className={styles.originBadge}>{s.origin}</span>
          <div>
            <div><strong>{s.name}</strong></div>
            <div className={styles.description}>{s.dir}</div>
            {s.broken && <span className={styles.brokenBadge}>broken — source missing</span>}
            {s.pendingReview && <span className={styles.pendingBadge}>pending review — drift detected</span>}
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={s.enabled}
                  onChange={(e) => onToggleEnabled(s.id, e.target.checked)}
                />
                Enabled
              </label>{" "}
              <label>
                <input
                  type="checkbox"
                  checked={s.allowBundledScripts}
                  onChange={(e) => onToggleScripts(s.id, e.target.checked)}
                />
                Allow bundled scripts
              </label>
            </div>
          </div>
          <Button color="danger" variant="subtle" onClick={() => onUnimport(s.id)}>Unimport</Button>
        </div>
      ))}
    </div>
  );
}
