import type { ToolDefinition } from "../../types/index.js";

// Code search tools -- loaded when message mentions search/find/code
export const CODE_SEARCH_TOOLS: ToolDefinition[] = [
  {
    name: "search_code",
    description: "Search file contents with ripgrep. Default mode: files.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        mode: { type: "string", enum: ["content", "files", "count"] },
        file_type: { type: "string", description: "e.g. ts, py" },
        case_insensitive: { type: "boolean" },
        max_results: { type: "integer" },
        glob: { type: "string", description: "e.g. '*.ts'" },
        word_match: { type: "boolean" },
        fixed_string: { type: "boolean" },
        multiline: { type: "boolean" },
        context_lines: { type: "integer" },
      },
      required: ["pattern"],
    },
    riskTier: "read",
  },
  {
    name: "find_files",
    description: "Find files by name or glob pattern.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        extension: { type: "string" },
        max_results: { type: "integer" },
        glob_mode: { type: "boolean" },
        type: { type: "string", enum: ["file", "directory", "symlink"] },
        max_depth: { type: "integer" },
      },
      required: ["pattern"],
    },
    riskTier: "read",
  },
  {
    name: "search_code_structural",
    description: "AST pattern search via ast-grep. $VAR=single node, $$$=multiple.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        language: { type: "string", description: "e.g. ts, py, go" },
        path: { type: "string" },
        max_results: { type: "integer" },
      },
      required: ["pattern", "language"],
    },
    riskTier: "read",
  },
  {
    name: "list_symbols",
    description: "List symbols (functions, classes, types) via ctags.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        kind: { type: "string", enum: ["function", "class", "method", "type", "variable", "all"] },
        language: { type: "string" },
        max_results: { type: "integer" },
      },
      required: ["path"],
    },
    riskTier: "read",
  },
];
