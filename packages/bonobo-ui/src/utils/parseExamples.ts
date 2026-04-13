export interface ParsedExample {
  name: string;
  source: string;
}

const EXPORT_PATTERN = /^export\s+const\s+([A-Za-z0-9_]+)\s*(?::\s*[^=]+)?=\s*/;

export function splitStorySource(raw: string): ParsedExample[] {
  const lines = raw.split("\n");
  const starts: { name: string; line: number }[] = [];

  lines.forEach((line, idx) => {
    const match = line.match(EXPORT_PATTERN);
    if (match) starts.push({ name: match[1], line: idx });
  });

  if (starts.length === 0) return [];

  const examples: ParsedExample[] = [];
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i].line;
    const to = i + 1 < starts.length ? starts[i + 1].line : lines.length;
    const body = lines.slice(from, to).join("\n").replace(/\s+$/, "");
    examples.push({ name: starts[i].name, source: body });
  }
  return examples;
}
