import { ActionIcon, Badge, Tooltip } from "@bonobo/ui";
import { IconCheck, IconDownload } from "@tabler/icons-react";
import type { HFSearchResult } from "@bonobo/shared-schemas";
import { useModelsStore } from "../../../stores/modelsStore.js";
import classes from "./QuantPickerRow.module.css";

type FitColor = "green" | "yellow" | "red" | "gray";

const FIT_LABEL: Record<FitColor, string> = {
  green: "Fits comfortably in free VRAM",
  yellow: "Tight fit — may swap",
  red: "Will not fit in free VRAM",
  gray: "VRAM unknown",
};

const DOT_CLASS: Record<FitColor, string> = {
  green: classes.dotGreen,
  yellow: classes.dotYellow,
  red: classes.dotRed,
  gray: classes.dotGray,
};

function quantFromFilename(filename: string): string {
  const m = filename.match(
    /(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|MXFP\d|BF16|FP16|F16|F32)(?=\.gguf$|[.\-_])/i,
  );
  return m ? m[1].toUpperCase() : "?";
}

function classifyFit(fileSize: number, freeVramMB: number | null): FitColor {
  if (freeVramMB == null) return "gray";
  const freeBytes = freeVramMB * 1024 * 1024;
  if (fileSize * 1.15 < freeBytes) return "green";
  if (fileSize < freeBytes) return "yellow";
  return "red";
}

interface Props {
  sibling: HFSearchResult["siblings"][number];
  repoId: string;
  freeVramMB: number | null;
  /** Size in bytes hydrated lazily by ModelResultCard after an apiGetRepoTree
   *  fetch — HF's search endpoint doesn't include sibling sizes, so we fall
   *  back to this when `sibling.size` is missing. */
  sizeOverride?: number;
}

export function QuantPickerRow({ sibling, repoId, freeVramMB, sizeOverride }: Props) {
  const startDownload = useModelsStore((s) => s.startDownload);
  const isInstalled = useModelsStore((s) =>
    s.installed.some((i) => i.repoId === repoId && i.filename === sibling.rfilename),
  );
  const quant = quantFromFilename(sibling.rfilename);
  const size = sibling.size ?? sizeOverride;
  const fit = classifyFit(size ?? 0, freeVramMB);
  const hasSize = typeof size === "number" && size > 0;
  const sizeText = hasSize ? `${(size! / 1_000_000_000).toFixed(1)} GB` : "—";

  const buttonTooltip = isInstalled
    ? "Already installed"
    : fit === "red"
      ? "Won't fit in free VRAM"
      : `Install ${sibling.rfilename}`;
  const buttonAriaLabel = isInstalled
    ? `${sibling.rfilename} already installed`
    : `Install ${sibling.rfilename}`;

  return (
    <div className={`${classes.row}${isInstalled ? ` ${classes.rowInstalled}` : ""}`}>
      <Badge variant="outline" color="gray" className={classes.quantBadge}>
        {quant}
      </Badge>
      <span className={classes.filename} title={sibling.rfilename}>
        {sibling.rfilename}
      </span>
      <span className={`${classes.size}${hasSize ? "" : ` ${classes.sizeUnknown}`}`}>
        {sizeText}
      </span>
      <Tooltip label={FIT_LABEL[fit]} position="top">
        <span className={`${classes.dot} ${DOT_CLASS[fit]}`} aria-label={FIT_LABEL[fit]} />
      </Tooltip>
      <Tooltip label={buttonTooltip} position="top">
        <ActionIcon
          variant="subtle"
          size="sm"
          disabled={isInstalled || fit === "red"}
          aria-label={buttonAriaLabel}
          onClick={() => void startDownload({ repoId, filename: sibling.rfilename })}
        >
          {isInstalled ? <IconCheck size={14} /> : <IconDownload size={14} />}
        </ActionIcon>
      </Tooltip>
    </div>
  );
}
