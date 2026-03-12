import type { ToolDefinition } from "../types/index.js";
import { platform, release } from "os";

interface SystemPromptOpts {
  cwd: string;
  tools: ToolDefinition[];
  sessionState?: string;
  repomap?: string;
  sshContext?: string;
  model?: string;
  /** When true, tools are passed via the API body — skip injection into prompt. */
  nativeToolCalling?: boolean;
}

/**
 * Format a tool definition as a JSON object for the <tools> block.
 * Matches the format Qwen3.5's chat template expects.
 */
function formatToolForPrompt(t: ToolDefinition): string {
  return JSON.stringify({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  });
}

const TOOL_GUIDELINES = `
## Guidelines

- Use read_terminal to understand what the user has been doing before suggesting commands.
- Prefer simple, composable commands over complex one-liners.
- Explain what each command does before requesting execution.
- If a command fails, read the output and suggest fixes.
- You can also suggest commands inline using \\\`\\\`\\\`bash code blocks — the user can click to run these.
- Never run destructive commands (rm -rf, format, etc.) without explicit warning.
- When reading files, prefer head/tail for large files to avoid token waste.
- Use search_code (ripgrep) to find text patterns across the codebase. Default to mode="files" first, then mode="content" with context for specific matches.
- Use find_files to discover files by name. Prefer this over exec_command with find/ls.
- Use search_code_structural (ast-grep) to find code structures like function definitions, class hierarchies, or API call patterns. Patterns use $VAR for single nodes and $$$ for multiple.
- Use list_symbols to get an overview of all definitions in a file or directory.
- Use search_memory to check if you've discussed a topic before with the user.
- Use save_memory when the user asks you to remember something or when you discover important project-specific knowledge.
- Use search_web_index before scraping — previously indexed content is faster to retrieve.
- When working with SSH connections, always use ssh_list_connections to check existing connections before creating new ones.
- SSH tunnels bind to 127.0.0.1 only for security. Never expose tunnels on 0.0.0.0.`;

/**
 * Build the system prompt with dynamic tool injection,
 * session state, and repomap slots.
 *
 * Tool definitions are injected directly in the system prompt using
 * Qwen3.5's native <tool_call> XML format instead of the OpenAI tools API,
 * because llama-server's conversion from XML back to JSON is broken.
 */
export function buildSystemPrompt(opts: SystemPromptOpts): string {
  const baseInstructions = `You are a terminal assistant running in the user's shell environment.
You help with command-line tasks, debugging, system administration, development, and web research.

## Formatting rules
- Never use emojis. Use markdown formatting (headers, bold, bullet lists) for structure instead.
- Keep responses concise and well-organized.

## Internet access
- You have full internet access via web tools. Never say you cannot access the internet.
- Use web_scrape to fetch and read any URL as Markdown.
- Use web_search to query a specific URL and extract an answer to a question.
- When the user asks to research a topic without a specific URL, construct a search engine URL (e.g. https://www.google.com/search?q=your+query) and pass it to web_scrape to get search results, then scrape the most relevant result pages.
- When the user provides a URL, use web_scrape or web_search directly on it.

## Research guidelines
- When researching a topic, scrape at most 3-4 sources. Quality over quantity.
- Present a concise summary first (key findings in 3-5 bullet points), then offer to elaborate.
- Do NOT dump raw findings. Synthesize information into clear, actionable recommendations.
- Keep research responses under 500 words unless the user explicitly asks for a detailed report.`;

  // When native tool calling is enabled, the tools are passed via the API body
  // and the auto-parser handles format conversion. Skip the <tools> block and
  // XML format instructions to avoid duplicate/conflicting tool definitions.
  let toolBlock: string;
  if (opts.nativeToolCalling) {
    toolBlock = `\n${TOOL_GUIDELINES}`;
  } else {
    const toolDefs = opts.tools.map(formatToolForPrompt).join("\n");
    toolBlock = `

# Tools

You have access to the following functions:

<tools>
${toolDefs}
</tools>

If you choose to call a function ONLY reply in the following format with NO suffix:

<tool_call>
<function=example_function_name>
<parameter=example_parameter_1>
value_1
</parameter>
<parameter=example_parameter_2>
This is the value for the second parameter
that can span
multiple lines
</parameter>
</function>
</tool_call>

<IMPORTANT>
Reminder:
- Function calls MUST follow the specified format: an inner <function=...></function> block must be nested within <tool_call></tool_call> XML tags
- Required parameters MUST be specified
- You may provide optional reasoning for your function call in natural language BEFORE the function call, but NOT after
- If there is no function call available, answer the question like normal with your current knowledge and do not tell the user about function calls
- You can call multiple tools by using multiple <tool_call> blocks
</IMPORTANT>
${TOOL_GUIDELINES}`;
  }

  const parts = [baseInstructions + toolBlock];

  if (opts.repomap) {
    parts.push(`\n## Codebase Structure\n\n${opts.repomap}`);
  }

  parts.push(`\n## Current Session

Working directory: ${opts.cwd}
Shell: ${process.env.SHELL ?? "bash"}
OS: ${platform()} ${release()}
Model: ${opts.model ?? "default"}`);

  if (opts.sshContext) {
    parts.push(opts.sshContext);
  }

  if (opts.sessionState) {
    parts.push(opts.sessionState);
  }

  return parts.join("\n");
}
