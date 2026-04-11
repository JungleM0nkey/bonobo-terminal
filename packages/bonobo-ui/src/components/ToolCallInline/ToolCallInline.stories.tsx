import { ToolCallInline } from "./ToolCallInline";
import type { InlineToolCall } from "../../types/tools";

export const Running = () => {
  const toolCall: InlineToolCall = {
    id: "tc-1",
    name: "exec_command",
    arguments: { command: "npm install" },
    status: "running",
  };
  return <ToolCallInline toolCall={toolCall} />;
};

export const Completed = () => {
  const toolCall: InlineToolCall = {
    id: "tc-2",
    name: "read_file",
    arguments: { path: "src/index.ts" },
    status: "done",
    result: "export default function main() {\n  console.log(\"hello\");\n}",
  };
  return <ToolCallInline toolCall={toolCall} />;
};

export const Error = () => {
  const toolCall: InlineToolCall = {
    id: "tc-3",
    name: "exec_command",
    arguments: { command: "rm -rf /" },
    status: "error",
    error: "Permission denied",
  };
  return <ToolCallInline toolCall={toolCall} />;
};

export const PendingApproval = () => {
  const toolCall: InlineToolCall = {
    id: "tc-4",
    name: "write_file",
    arguments: { path: "src/config.ts", content: "export const key = 'value';" },
    status: "pending",
  };
  return (
    <ToolCallInline
      toolCall={toolCall}
      riskTier="write"
      onApprove={() => console.log("approved")}
      onDeny={() => console.log("denied")}
    />
  );
};
