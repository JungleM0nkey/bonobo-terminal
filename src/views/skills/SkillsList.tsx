import { Scrollbar } from "@bonobo/ui";
import { IconAlertTriangle, IconBoxOff, IconScript } from "@tabler/icons-react";
import type { UnifiedSkill } from "./useSkillsPageState.js";
import classes from "./SkillsList.module.css";

interface Props {
  skills: UnifiedSkill[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
  hasAnyData: boolean;
  searchOrFilterActive: boolean;
}

function lastUsed(ms?: number): string {
  if (!ms) return "never";
  const diff = Date.now() - ms;
  const day = 24 * 60 * 60 * 1000;
  if (diff < day) return "today";
  if (diff < 2 * day) return "yesterday";
  if (diff < 7 * day) return `${Math.floor(diff / day)}d`;
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))}w`;
  if (diff < 365 * day) return `${Math.floor(diff / (30 * day))}mo`;
  return `${Math.floor(diff / (365 * day))}y`;
}

export function SkillsList({ skills, selectedId, onSelect, loading, hasAnyData, searchOrFilterActive }: Props) {
  if (!hasAnyData && loading) {
    return <div className={classes.empty}>loading…</div>;
  }
  if (!hasAnyData) {
    return (
      <div className={classes.empty}>
        no skills found.<br />
        run rescan to discover skills.
      </div>
    );
  }
  if (skills.length === 0 && searchOrFilterActive) {
    return <div className={classes.empty}>no matches</div>;
  }

  // Imported skills sort first, then available — no section headers.
  return (
    <Scrollbar variant="thin" className={classes.scroll}>
      <ul className={classes.list}>
        {skills.map((s) => (
          <li key={s.data.id}>
            <Row skill={s} active={s.data.id === selectedId} onClick={() => onSelect(s.data.id)} />
          </li>
        ))}
      </ul>
    </Scrollbar>
  );
}

interface RowProps {
  skill: UnifiedSkill;
  active: boolean;
  onClick: () => void;
}

function Row({ skill, active, onClick }: RowProps) {
  const isImported = skill.kind === "imported";
  const name = skill.data.name;
  const dir = skill.data.dir;

  // Right-edge status pills — conditional security/health signals only
  // (broken, pending review, allowed bundled scripts).
  const pills: { key: string; icon: React.ReactNode; tone: "warn" | "danger"; title: string }[] = [];

  if (isImported) {
    const s = skill.data;
    if (s.broken) {
      pills.push({ key: "broken", icon: <IconBoxOff size={11} stroke={1.6} />, tone: "danger", title: "broken — source missing" });
    }
    if (s.pendingReview) {
      pills.push({ key: "pending", icon: <IconAlertTriangle size={11} stroke={1.6} />, tone: "warn", title: "pending review — drift detected" });
    }
    if (s.allowBundledScripts) {
      pills.push({ key: "scripts", icon: <IconScript size={11} stroke={1.6} />, tone: "warn", title: "bundled scripts allowed" });
    }
  } else if (skill.data.hasBundledScripts) {
    pills.push({ key: "ships-scripts", icon: <IconScript size={11} stroke={1.6} />, tone: "warn", title: `ships ${skill.data.bundledFileCount} bundled script(s)` });
  }

  // Compose accessible name. Path + kind/state preserved here for screen readers
  // even though they're no longer rendered visibly.
  const statusWords = pills.map((p) => p.title).join(", ");
  const stateWord = isImported ? (skill.data.enabled ? "active" : "inactive") : "available";
  const ariaLabel = statusWords
    ? `${name}, ${stateWord} — ${statusWords}. ${dir}`
    : `${name}, ${stateWord}. ${dir}`;

  return (
    <button
      type="button"
      className={classes.row}
      data-active={active || undefined}
      data-kind={skill.kind}
      onClick={onClick}
      aria-label={ariaLabel}
      aria-current={active ? "true" : undefined}
      title={dir}
    >
      <span className={classes.rowMarker} aria-hidden />
      <div className={classes.rowMain}>
        <div className={classes.rowTopline}>
          <span className={classes.name}>{name}</span>
        </div>
      </div>
      <div className={classes.pills}>
        {pills.map((p) => (
          <span key={p.key} className={classes.pill} data-tone={p.tone} title={p.title} aria-hidden="true">
            {p.icon}
          </span>
        ))}
        {isImported && (
          <span className={classes.lastUsed} title={skill.data.lastUsedAt ? new Date(skill.data.lastUsedAt).toLocaleString() : "never used"}>
            {lastUsed(skill.data.lastUsedAt)}
          </span>
        )}
      </div>
    </button>
  );
}
