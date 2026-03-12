import { useState } from "react";
import { Box, UnstyledButton } from "@mantine/core";
import { CopyIconButton } from "../shared/CopyIconButton";
import classes from "./RawResult.module.css";

const TRUNCATE_LINES = 10;

interface RawResultProps {
  text: string;
  isError: boolean;
}

export function RawResult({ text, isError }: RawResultProps) {
  const [showFull, setShowFull] = useState(false);
  const lines = text.split("\n");
  const isTruncated = !showFull && lines.length > TRUNCATE_LINES;
  const display = isTruncated ? lines.slice(0, TRUNCATE_LINES).join("\n") + "\n..." : text;

  return (
    <Box>
      <Box className={classes.resultContent} data-error={isError || undefined}>
        {display}
      </Box>
      <div className={classes.copyRow}>
        <CopyIconButton value={text} size={12} />
      </div>
      {isTruncated && (
        <UnstyledButton className={classes.showMore} onClick={() => setShowFull(true)}>
          Show all {lines.length} lines
        </UnstyledButton>
      )}
    </Box>
  );
}
