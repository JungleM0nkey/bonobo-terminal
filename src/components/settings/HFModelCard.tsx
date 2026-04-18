import { Text, Badge, Group, Collapse } from "@bonobo/ui";
import { IconChevronDown, IconChevronUp, IconStar } from "@tabler/icons-react";
import type { HFModelSummary } from "../../services/huggingfaceApi.js";
import { HFModelDetail } from "./HFModelDetail.js";
import classes from "./HFModelCard.module.css";

interface Props {
  model: HFModelSummary;
  expanded: boolean;
  onToggle: () => void;
  onDownload: (modelId: string, filename: string, totalBytes: number) => void;
}

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

export function HFModelCard({ model, expanded, onToggle, onDownload }: Props) {
  const hasVision = model.tags.includes("vision") || model.tags.includes("image-text-to-text");
  const hasReasoning = model.tags.includes("reasoning") || model.tags.includes("chain-of-thought");

  const quantBadge = model.tags.find((t) => t.startsWith("quant_"));

  return (
    <div className={classes.card}>
      <div className={classes.main} onClick={onToggle}>
        <div className={classes.info}>
          <div className={classes.titleRow}>
            <Text size="sm" fw={600} className={classes.modelId}>{model.id}</Text>
            {model.gated && <Badge size="xs" color="orange" className={classes.gatedBadge}>Gated</Badge>}
          </div>
          <Text size="xs" c="dimmed" className={classes.author}>by {model.author}</Text>
        </div>

        <div className={classes.meta}>
          <span className={classes.stat} title="Downloads">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            {formatNumber(model.downloads)}
          </span>
          <span className={classes.stat} title="Likes">
            <IconStar size={11} style={{ opacity: 0.7 }} />
            {formatNumber(model.likes)}
          </span>
          <span className={classes.stat} title="Last updated">
            {formatDate(model.updatedAt)}
          </span>
          {expanded ? <IconChevronUp size={13} className={classes.chevron} /> : <IconChevronDown size={13} className={classes.chevron} />}
        </div>
      </div>

      <Group gap={4} className={classes.badges}>
        {quantBadge && <Badge size="xs" className={classes.quantBadge}>{quantBadge.replace("quant_", "").toUpperCase()}</Badge>}
        {hasVision && <Badge size="xs" color="green" variant="light">Vision</Badge>}
        {hasReasoning && <Badge size="xs" color="blue" variant="light">Reasoning</Badge>}
        {model.pipelineTag && <Badge size="xs" className={classes.pipelineBadge}>{model.pipelineTag}</Badge>}
      </Group>

      <Collapse in={expanded}>
        <HFModelDetail modelId={model.id} onDownload={onDownload} />
      </Collapse>
    </div>
  );
}
