import type { ToolDefinition } from "../../types/index.js";

/**
 * Sub-agent tools — capabilities delegated to specialised models.
 *
 * These tools are conditionally injected when the active model lacks
 * a capability that is available via a sub-agent (e.g. vision, research).
 */
export const SUB_AGENT_TOOLS: ToolDefinition[] = [
  {
    name: "analyze_image",
    description:
      "Analyze an image using a vision-capable AI model. Use this when the user uploads or " +
      "references an image and you need to understand its contents. A separate vision model " +
      "processes the image and returns a text description. " +
      "Use the uploaded image (no image_path needed) unless analyzing a specific file on disk.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "What to analyze about the image. Be specific: " +
            "'read the text in this screenshot', 'describe the UI layout', " +
            "'identify the error message', 'what objects are visible'. " +
            "Default: general description.",
        },
        image_path: {
          type: "string",
          description:
            "Absolute path to an image file on disk. Omit to use the image the user uploaded in this message.",
        },
      },
    },
    riskTier: "read",
  },
];

/**
 * Mermaid diagram delegation tool — discoverable via find_tool/call_tool.
 * Routes diagram generation to a remote model (Synthetic API) that handles
 * structured Mermaid syntax reliably. Local models consistently produce
 * malformed diagrams.
 */
export const MERMAID_AGENT_TOOLS: ToolDefinition[] = [
  {
    name: "generate_diagram",
    description:
      "Generate a valid Mermaid diagram from a natural language description. Delegates to a " +
      "remote model that specialises in structured diagram syntax. Use this instead of writing " +
      "mermaid code inline — it produces validated, correctly formatted diagrams every time. " +
      "Returns the diagram wrapped in a mermaid code fence ready to render.",
    parameters: {
      type: "object",
      properties: {
        description: {
          type: "string",
          description:
            "Natural language description of what the diagram should show. Be specific about " +
            "nodes, relationships, and structure. Example: 'A flowchart showing the CI/CD pipeline: " +
            "commit triggers build, build triggers tests, tests trigger deploy to staging, " +
            "staging triggers approval gate, approval triggers production deploy.'",
        },
        diagram_type: {
          type: "string",
          enum: ["flowchart", "sequenceDiagram", "classDiagram", "stateDiagram", "erDiagram", "gantt", "pie", "mindmap", "timeline"],
          description:
            "Optional diagram type hint. If omitted, the agent picks the best type automatically.",
        },
      },
      required: ["description"],
    },
    riskTier: "read",
  },
];

/**
 * Research delegation tool — injected when web-research triggers fire.
 * A small tool-calling model autonomously searches and scrapes pages,
 * returning verified findings with source citations.
 */
export const RESEARCH_AGENT_TOOLS: ToolDefinition[] = [
  {
    name: "delegate_research",
    description:
      "Delegate web research to a specialised research agent. The agent autonomously searches " +
      "the internet, scrapes multiple pages, and returns verified findings with source citations. " +
      "Use this for research tasks that require reading multiple web pages — the agent scrapes " +
      "each page and only reports facts it actually read. Much more reliable than doing search + " +
      "scrape yourself when you need to cover many sources. " +
      "Returns prose findings with inline [Source: URL] citations.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "The research question. Be specific about what you want to find. " +
            "Good: 'Popular GitHub repos from March 2026 for local LLM inference optimization'. " +
            "Bad: 'LLMs'.",
        },
        depth: {
          type: "string",
          enum: ["quick", "standard", "deep"],
          description:
            "Research depth. quick: 2 pages, standard: 5 pages (default), deep: 8+ pages.",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];
