import { ThinkingBlock as BaseThinkingBlock } from "@bonobo/ui";
import { StreamingMarkdown } from "../messages/StreamingMarkdown";

interface ThinkingBlockProps {
  content: string;
  isStreaming?: boolean;
}

export function ThinkingBlock({ content, isStreaming = false }: ThinkingBlockProps) {
  return (
    <BaseThinkingBlock isStreaming={isStreaming}>
      <StreamingMarkdown content={content} isStreaming={isStreaming} />
    </BaseThinkingBlock>
  );
}
