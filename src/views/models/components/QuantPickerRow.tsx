import { Badge, Button, Group, Text } from "@bonobo/ui";
import type { HFSearchResult } from "../../../types/modelPortal.js";
import { useModelsStore } from "../../../stores/modelsStore.js";

type FitColor = "green" | "yellow" | "red" | "gray";

function fitLabel(fit: FitColor): string {
  if (fit === "green") return "FITS";
  if (fit === "yellow") return "TIGHT";
  if (fit === "red") return "WON'T FIT";
  return "?";
}

function quantFromFilename(filename: string): string {
  const m = filename.match(
    /(?:^|[.\-_])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|MXFP\d)(?=\.gguf$|[.\-_])/i,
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
}

export function QuantPickerRow({ sibling, repoId, freeVramMB }: Props) {
  const startDownload = useModelsStore((s) => s.startDownload);
  const quant = quantFromFilename(sibling.rfilename);
  const fit = classifyFit(sibling.size ?? 0, freeVramMB);
  const sizeGB = sibling.size ? (sibling.size / 1_000_000_000).toFixed(1) : "?";

  return (
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <Badge variant="light" color="blue" style={{ minWidth: 78 }}>
        {quant}
      </Badge>
      <Text size="xs" c="dimmed" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {sibling.rfilename}
      </Text>
      <Text size="xs" style={{ minWidth: 60, textAlign: "right" }}>
        {sizeGB} GB
      </Text>
      <Badge variant="light" color={fit} style={{ minWidth: 80 }}>
        {fitLabel(fit)}
      </Badge>
      <Button
        variant="subtle"
        size="xs"
        disabled={fit === "red"}
        onClick={() => void startDownload({ repoId, filename: sibling.rfilename })}
      >
        Install
      </Button>
    </Group>
  );
}
