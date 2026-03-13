import { useState, useRef, useEffect, useCallback } from "react";
import { Paper, Group, ActionIcon, Code, Text, Tooltip, CopyButton } from "@mantine/core";
import { IconPlayerPlay, IconCopy, IconCheck } from "@tabler/icons-react";
import { FEEDBACK_RESET_MS } from "../../config/timing";
import classes from "./InlineCodeBlock.module.css";

interface InlineCodeBlockProps {
  code: string;
  language?: string;
  onRun?: (code: string) => void;
  runnable?: boolean;
}

export function InlineCodeBlock({
  code,
  language,
  onRun,
  runnable = true,
}: InlineCodeBlockProps) {
  const [ran, setRan] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleRun = useCallback(() => {
    onRun?.(code);
    setRan(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setRan(false), FEEDBACK_RESET_MS);
  }, [onRun, code]);

  const isShellCommand =
    !language || language === "bash" || language === "sh" || language === "shell";

  return (
    <Paper withBorder radius="sm" className={classes.root}>
      <Group justify="space-between" className={classes.header} px="xs" py={4}>
        <Text size="xs" c="dimmed" fw={500}>
          {language || "shell"}
        </Text>
        <Group gap={4}>
          <CopyButton value={code}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? "Copied" : "Copy"}>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  onClick={copy}
                  color={copied ? "teal" : "gray"}
                >
                  {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
          {runnable && isShellCommand && (
            <Tooltip label={ran ? "Sent to terminal" : "Run in terminal"}>
              <ActionIcon
                size="xs"
                variant="subtle"
                onClick={handleRun}
                color={ran ? "teal" : "blue"}
              >
                {ran ? <IconCheck size={14} /> : <IconPlayerPlay size={14} />}
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>
      <Code block className={classes.code}>
        {code}
      </Code>
    </Paper>
  );
}
