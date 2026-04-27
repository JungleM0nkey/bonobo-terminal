import { useEffect, useState } from "react";
import { Text } from "@bonobo/ui";
import { IconDatabase, IconSparkles } from "@tabler/icons-react";
import { fetchKbStatus } from "../../../services/knowledgeService";
import type { KbStatus } from "../../../services/knowledgeService";
import { SettingSection, SettingBlock } from "../SettingSection";
import classes from "./KbPanel.module.css";

export function KbPanel() {
  const [status, setStatus] = useState<KbStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetchKbStatus()
      .then((s) => { if (!cancelled) setStatus(s); })
      .catch(() => { if (!cancelled) setStatus({ qdrant: false, embedding: { online: false, model: "" } }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return <Text size="xs" c="dimmed">Loading...</Text>;
  }
  if (!status) return null;

  const q = status.qdrantStats;
  const e = status.embeddingStats;

  return (
    <>
      <SettingSection
        icon={<IconDatabase size={12} />}
        title="Vector Store"
        action={<StatusDot online={status.qdrant} />}
      >
        {q ? (
          <SettingBlock>
            <StatRow label="Collection" value={q.collectionName} />
            <StatRow label="Host" value={q.host.replace(/^https?:\/\//, "")} />
            <StatRow label="Points" value={q.pointCount.toLocaleString()} />
            <StatRow label="Segments" value={String(q.segmentCount)} />
            <StatRow label="Vectors" value={`${q.vectorSize}-dim ${q.distance}`} />
            <StatRow label="Disk" value={`${(q.diskUsageBytes / (1024 * 1024)).toFixed(2)} MB`} />
          </SettingBlock>
        ) : (
          <SettingBlock>
            <Text size="xs" c="dimmed">Qdrant unreachable</Text>
          </SettingBlock>
        )}
      </SettingSection>

      <SettingSection
        icon={<IconSparkles size={12} />}
        title="Embeddings"
        action={<StatusDot online={status.embedding.online} />}
      >
        {e ? (
          <SettingBlock>
            <StatRow label="Model" value={e.model} />
            {e.family && <StatRow label="Family" value={e.family} />}
            {e.quantization && <StatRow label="Quantization" value={e.quantization} />}
            {e.parameterSize && <StatRow label="Parameters" value={e.parameterSize} />}
            <StatRow label="Dimensions" value={String(e.dimensions)} />
            <StatRow label="Host" value={e.host.replace(/^https?:\/\//, "")} />
            <StatRow label="Cache" value={`${e.cache.size}/${e.cache.maxSize} entries`} />
            <StatRow
              label="Hit rate"
              value={`${(e.cache.hitRate * 100).toFixed(1)}% (${e.cache.hits}h / ${e.cache.misses}m)`}
            />
          </SettingBlock>
        ) : (
          <SettingBlock>
            <Text size="xs" c="dimmed">Embedding service unreachable</Text>
          </SettingBlock>
        )}
      </SettingSection>
    </>
  );
}

function StatusDot({ online }: { online: boolean }) {
  return <span className={classes.statusDot} data-online={online || undefined} />;
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={classes.row}>
      <span className={classes.key}>{label}</span>
      <span className={classes.val}>{value}</span>
    </div>
  );
}
