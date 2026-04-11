import { Box, Text } from "@mantine/core";
import { getFileExtension, getFileIcon, getFileTypeColor } from "../../utils/fileTypeUtils";
import { CopyIconButton } from "../CopyIconButton";
import classes from "./PathChip.module.css";

export interface PathChipProps {
  path: string;
  full?: boolean;
  copyable?: boolean;
  isDirectory?: boolean;
}

export function PathChip({ path, full = false, copyable = false, isDirectory = false }: PathChipProps) {
  const segments = path.split("/").filter((s) => s !== "");
  const fileName = segments.at(-1) ?? path;
  const parentSegments = segments.slice(0, -1);

  const ext = getFileExtension(fileName);
  const color = isDirectory ? "teal" : getFileTypeColor(ext);
  const Icon = getFileIcon(fileName, isDirectory);

  return (
    <Box component="span" className={classes.root}>
      <Icon size={14} color={`var(--mantine-color-${color}-5)`} />

      {full ? (
        <>
          {parentSegments.length > 0 && (
            <Text component="span" size="xs" c="dimmed">
              {parentSegments.join("/")}/
            </Text>
          )}
        </>
      ) : (
        <>
          {parentSegments.length > 0 && (
            <Text component="span" size="xs" c="dimmed">
              {parentSegments.at(-1)}/
            </Text>
          )}
        </>
      )}

      <Text component="span" size="xs" c={color} fw={500}>
        {fileName}
      </Text>

      {copyable && (
        <Box component="span" className={classes.copyBtn}>
          <CopyIconButton value={path} label="Copy path" />
        </Box>
      )}
    </Box>
  );
}
