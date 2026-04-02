import { Box, Text, ActionIcon } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import classes from "./VideoResult.module.css";

interface VideoResultProps {
  text: string;
  isError: boolean;
}

/** Extract the filename from "Path: /home/.../Downloads/ltx_video_xxx.mp4" */
function extractFilename(text: string): string | null {
  const match = text.match(/^Path:\s*(.+)$/m);
  if (!match) return null;
  const fullPath = match[1].trim();
  const parts = fullPath.split("/");
  return parts[parts.length - 1] || null;
}

/** Parse metadata lines into structured info */
function parseMetadata(text: string) {
  const lines = text.split("\n").filter((l) => l.trim());
  return lines.filter(
    (l) =>
      !l.startsWith("Video generated") &&
      !l.startsWith("Path:") &&
      !l.startsWith("Use seed"),
  );
}

export function VideoResult({ text, isError }: VideoResultProps) {
  const authToken = useSettingsStore((s) => s.authToken);

  if (isError) {
    return (
      <Box className={classes.errorContent}>
        {text}
      </Box>
    );
  }

  const filename = extractFilename(text);
  const metadata = parseMetadata(text);

  if (!filename) {
    return (
      <Box className={classes.errorContent}>
        {text}
      </Box>
    );
  }

  const videoUrl = `/api/media/${encodeURIComponent(filename)}?token=${encodeURIComponent(authToken)}`;

  return (
    <Box className={classes.wrapper}>
      <video
        className={classes.player}
        src={videoUrl}
        controls
        preload="metadata"
        playsInline
      />
      <Box className={classes.footer}>
        {metadata.length > 0 && (
          <Text className={classes.metadata}>
            {metadata.join(" | ")}
          </Text>
        )}
        <ActionIcon
          component="a"
          href={videoUrl}
          download={filename}
          variant="subtle"
          size="sm"
          color="cyan"
          aria-label="Download video"
        >
          <IconDownload size={14} />
        </ActionIcon>
      </Box>
    </Box>
  );
}
