import { Button } from "@bonobo/ui";
import type { DiscoveredSkill } from "../../../hooks/useSkillsApi.js";
import styles from "./SkillsTab.module.css";

interface Props {
  items: DiscoveredSkill[];
  onImport: (id: string) => void;
  importing: string | null;
}

export function SkillsAvailableList({ items, onImport, importing }: Props) {
  if (items.length === 0) return <div>No skills available to import. Try Rescan.</div>;
  return (
    <div>
      {items.map((s) => (
        <div key={s.id} className={styles.skillRow}>
          <span className={styles.originBadge}>{s.origin}</span>
          <div>
            <div><strong>{s.name}</strong></div>
            <div className={styles.description}>{s.description}</div>
          </div>
          <Button onClick={() => onImport(s.id)} disabled={importing === s.id} loading={importing === s.id}>
            Import
          </Button>
        </div>
      ))}
    </div>
  );
}
