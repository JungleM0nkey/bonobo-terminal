import { Streamdown } from "streamdown";
import "streamdown/styles.css";
import classes from "./StreamingMarkdown.module.css";

interface StreamingMarkdownProps {
  content: string;
  isStreaming?: boolean;
}

export function StreamingMarkdown({
  content,
  isStreaming = false,
}: StreamingMarkdownProps) {
  return (
    <Streamdown
      className={classes.markdown}
      mode={isStreaming ? "streaming" : "static"}
      animated={isStreaming ? { animation: "fadeIn", duration: 150 } : false}
    >
      {content}
    </Streamdown>
  );
}
