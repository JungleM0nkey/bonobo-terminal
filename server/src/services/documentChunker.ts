export interface DocumentChunk {
  content: string;       // Chunk text with metadata prefix
  sectionTitle: string;  // Nearest markdown header or "intro"
  chunkIndex: number;
  rawLength: number;     // Original text length before prefix
}

export interface ChunkOptions {
  maxChunkChars?: number;  // Default: 1000
  overlapChars?: number;   // Default: 150
}

const DEFAULT_MAX_CHUNK = 1000;
const DEFAULT_OVERLAP = 150;
const MIN_CHUNK_SIZE = 50;

function isMarkdown(filename: string): boolean {
  return /\.md$/i.test(filename);
}

function extractHeaderTitle(line: string): string {
  const match = line.match(/^#{1,6}\s+(.+)/);
  return match ? match[1].trim() : "";
}

export function chunkDocument(
  text: string,
  filename: string,
  options?: ChunkOptions,
): DocumentChunk[] {
  const maxChunk = options?.maxChunkChars ?? DEFAULT_MAX_CHUNK;
  if (maxChunk <= 0) throw new Error("maxChunkChars must be > 0");
  let overlap = options?.overlapChars ?? DEFAULT_OVERLAP;

  // Safety: clamp overlap
  if (overlap >= maxChunk) {
    overlap = Math.floor(maxChunk / 4);
  }

  const md = isMarkdown(filename);
  const rawSections = md
    ? splitOnHeaders(text)
    : [{ title: "", body: text }];

  // Build raw chunks with paragraph splitting and overlap (across all sections)
  const rawChunks: Array<{ text: string; title: string }> = [];

  for (const section of rawSections) {
    const paragraphs = section.body.split(/\n\n+/).filter((p) => p.trim());
    let current = "";

    for (const para of paragraphs) {
      // Split oversized paragraphs (no double-newline) into sub-chunks
      const subParas = splitLongParagraph(para, maxChunk, overlap);
      for (const sub of subParas) {
        if (current.length + sub.length + 2 > maxChunk && current.length > 0) {
          rawChunks.push({ text: current.trim(), title: section.title });
          const tail = current.slice(-overlap);
          current = tail + "\n\n" + sub;
        } else {
          current += (current ? "\n\n" : "") + sub;
        }
      }
    }
    if (current.trim()) {
      rawChunks.push({ text: current.trim(), title: section.title });
    }
  }

  // Merge tiny chunks: a tiny chunk is absorbed by the next non-tiny chunk.
  // If no non-tiny successor exists (all chunks are tiny), leave each as-is
  // so sections remain distinguishable (e.g., multiple small markdown sections).
  const merged: Array<{ text: string; title: string }> = [];
  let pendingTiny: Array<{ text: string; title: string }> = [];

  for (const chunk of rawChunks) {
    if (chunk.text.length < MIN_CHUNK_SIZE) {
      pendingTiny.push(chunk);
    } else {
      // Absorb any accumulated tiny chunks into this non-tiny chunk (prefix them)
      if (pendingTiny.length > 0) {
        const tinyText = pendingTiny.map((c) => c.text).join("\n\n");
        merged.push({ text: tinyText + "\n\n" + chunk.text, title: chunk.title });
        pendingTiny = [];
      } else {
        merged.push(chunk);
      }
    }
  }
  // Flush remaining tiny chunks that had no non-tiny successor — keep them separate
  merged.push(...pendingTiny);

  if (merged.length === 0) {
    merged.push({ text: text.slice(0, maxChunk), title: "" });
  }

  return merged.map((chunk, i) => {
    const prefix = chunk.title
      ? `[Source: ${filename} | ${chunk.title}]`
      : `[Source: ${filename}]`;
    return {
      content: `${prefix}\n\n${chunk.text}`,
      sectionTitle: chunk.title,
      chunkIndex: i,
      rawLength: chunk.text.length,
    };
  });
}

/**
 * Splits a single long paragraph (no internal double-newlines) into
 * sub-chunks of at most maxChunk chars, with `overlap` chars carried over.
 * Returns the paragraph unchanged if it fits within maxChunk.
 */
function splitLongParagraph(para: string, maxChunk: number, overlap: number): string[] {
  if (para.length <= maxChunk) return [para];
  const parts: string[] = [];
  let start = 0;
  while (start < para.length) {
    const end = start + maxChunk;
    parts.push(para.slice(start, end));
    start = end - overlap;
    if (start >= para.length) break;
  }
  return parts;
}

function splitOnHeaders(text: string): Array<{ title: string; body: string }> {
  const parts = text.split(/\n(?=#{1,6}\s)/);
  const sections: Array<{ title: string; body: string }> = [];

  for (const part of parts) {
    const lines = part.split("\n");
    const firstLine = lines[0];
    const headerTitle = extractHeaderTitle(firstLine);

    if (headerTitle) {
      sections.push({
        title: headerTitle,
        body: lines.slice(1).join("\n").trim(),
      });
    } else {
      sections.push({ title: "intro", body: part.trim() });
    }
  }

  return sections.filter((s) => s.body.length > 0);
}
