import type { MemoryGraphStats } from "../../utils/memoryGraphData";
import classes from "./MemoryGraphView.module.css";

export function MemoryStatsOverlay({ stats }: { stats: MemoryGraphStats }) {
  const pct = stats.budgetTotal > 0
    ? Math.round((stats.budgetUsed / stats.budgetTotal) * 100)
    : 0;

  return (
    <div className={classes.statsOverlay}>
      <div className={classes.statsRow}>
        Context:{" "}
        <span className={classes.statsValue}>
          {stats.budgetUsed.toLocaleString()} / {stats.budgetTotal.toLocaleString()}
        </span>{" "}
        tokens ({pct}%)
      </div>
      <div className={classes.contextBar}>
        <div className={classes.contextBarFill} style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
      <div className={classes.statsRow}>
        Messages:{" "}
        <span className={classes.statsValue}>{stats.messagesKept}</span> kept /{" "}
        <span className={classes.statsValue}>{stats.messagesTotal}</span> total
      </div>
      {stats.memoriesCount > 0 && (
        <div className={classes.statsRow}>
          Memories: <span className={classes.statsValue}>{stats.memoriesCount}</span> loaded
        </div>
      )}
      <div className={classes.statsRow}>
        <div className={`${classes.statsIndicator} ${stats.embeddingAvailable ? classes.statsOnline : classes.statsOffline}`} />
        Embedding
        <span className={classes.statsSep}>|</span>
        <div className={`${classes.statsIndicator} ${stats.memoryAvailable ? classes.statsOnline : classes.statsOffline}`} />
        Qdrant
      </div>
    </div>
  );
}
