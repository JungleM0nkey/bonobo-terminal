import { StreamingMarkdown as BaseStreamingMarkdown } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore.js";

const showToast = (msg: string) => useUIStore.getState().showToast(msg);

interface StreamingMarkdownProps {
  content: string;
  isStreaming?: boolean;
}

export function StreamingMarkdown({ content, isStreaming = false }: StreamingMarkdownProps) {
  const openDiagramPanel = useUIStore((s) => s.openDiagramPanel);
  const codeWordWrap = useUIStore((s) => s.codeWordWrap);
  const sendToTerminal = useUIStore((s) => s.sendToTerminal);

  return (
    <BaseStreamingMarkdown
      content={content}
      isStreaming={isStreaming}
      onOpenDiagram={openDiagramPanel}
      codeWordWrap={codeWordWrap}
      sendToTerminal={sendToTerminal}
      onToast={showToast}
    />
  );
}
