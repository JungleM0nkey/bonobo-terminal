import type { InlineToolCall } from "../../types/tools";
import { FileListResult } from "./FileListResult";
import { CommandResult } from "./CommandResult";
import { FileContentResult } from "./FileContentResult";
import { SearchResult } from "./SearchResult";
import { SymbolListResult } from "./SymbolListResult";
import { FileTreeResult, isTreeOutput, isFileListOutput } from "./FileTreeResult";
import { ToolListResult } from "./ToolListResult";
import { RawResult } from "./RawResult";
import { VideoResult } from "./VideoResult";
import { RunCodeResult } from "./RunCodeResult";

export interface ToolResultRendererProps {
  toolCall: InlineToolCall;
  authToken?: string;
}

/** Detect ls / tree / eza commands that produce file listings */
const LS_TREE_CMD = /^\s*(ls|ll|la|tree|eza|exa|lsd)\b/;

export function ToolResultRenderer({ toolCall, authToken }: ToolResultRendererProps) {
  const text = toolCall.result ?? toolCall.error ?? "";
  const isError = toolCall.status === "error";

  switch (toolCall.name) {
    case "find_files":
      return <FileListResult text={text} isError={isError} />;
    case "exec_command":
    case "bash":
    case "execute_command":
    case "run_command": {
      // For ls/tree/eza commands, try rendering as a file tree first
      if (!isError) {
        const cmd = String(toolCall.arguments.command ?? "");
        if (LS_TREE_CMD.test(cmd)) {
          // Extract stdout (strip [exit code: ...] and [stderr] lines)
          const stdout = text
            .split("\n")
            .filter((l) => !l.startsWith("[stderr] ") && !/^\[exit code: \d+\]$/.test(l.trim()))
            .join("\n")
            .trim();
          if (stdout) {
            if (isTreeOutput(stdout)) {
              return <FileTreeResult text={stdout} mode="tree" />;
            }
            if (isFileListOutput(stdout)) {
              return <FileTreeResult text={stdout} mode="flat" />;
            }
          }
        }
      }
      return <CommandResult text={text} isError={isError} args={toolCall.arguments} />;
    }
    case "read_file":
      return <FileContentResult text={text} isError={isError} args={toolCall.arguments} />;
    case "search_code":
    case "search_files":
      return <SearchResult text={text} isError={isError} args={toolCall.arguments} />;
    case "search_code_structural":
      return <SearchResult text={text} isError={isError} args={toolCall.arguments} />;
    case "list_symbols":
      return <SymbolListResult text={text} isError={isError} />;
    case "discover_tools":
      return <ToolListResult text={text} isError={isError} />;
    case "generate_video":
      return <VideoResult text={text} isError={isError} authToken={authToken} />;
    case "run_code":
      return <RunCodeResult text={text} isError={isError} args={toolCall.arguments} />;
    default:
      return <RawResult text={text} isError={isError} />;
  }
}
