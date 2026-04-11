import { StreamingMarkdown } from "./StreamingMarkdown";

const sampleMarkdown = `# Hello World

This is a **streaming markdown** component with full syntax highlighting.

## Code Example

\`\`\`typescript
import { StreamingMarkdown } from "@bonobo/ui";

function App() {
  return (
    <StreamingMarkdown
      content="# Hello"
      isStreaming={false}
    />
  );
}
\`\`\`

## Features

- Real-time streaming with fade-in animation
- Mermaid diagram rendering
- Shiki syntax highlighting (30+ languages)
- Link safety confirmation modal
- URL right-click context menu
- Code block enhancements (word wrap, collapse, copy, download)

> Blockquotes are styled with a left border.

| Feature | Status |
|---------|--------|
| Streaming | Supported |
| Mermaid | Supported |
| Shiki | Supported |

Inline \`code\` is also styled.
`;

export const Default = () => (
  <div style={{ maxWidth: 700 }}>
    <StreamingMarkdown content={sampleMarkdown} />
  </div>
);

export const WithMermaid = () => (
  <div style={{ maxWidth: 700 }}>
    <StreamingMarkdown
      content={`# Diagram Example

\`\`\`mermaid
flowchart LR
  A[User] --> B[Frontend]
  B --> C[API Server]
  C --> D[(Database)]
  C --> E[LLM Service]
\`\`\`
`}
      onOpenDiagram={(svg) => console.log("Open diagram:", svg.slice(0, 50))}
    />
  </div>
);

export const Streaming = () => (
  <div style={{ maxWidth: 700 }}>
    <StreamingMarkdown
      content="The model is currently generating a response. Content appears with a fade-in animation as it streams in..."
      isStreaming
    />
  </div>
);

export const DiffHighlighting = () => (
  <div style={{ maxWidth: 700 }}>
    <StreamingMarkdown
      content={`## Code Changes

\`\`\`diff
- import { oldFunction } from "./legacy";
+ import { newFunction } from "@bonobo/ui";

  function main() {
-   const result = oldFunction();
+   const result = newFunction();
    return result;
  }
\`\`\`
`}
    />
  </div>
);
