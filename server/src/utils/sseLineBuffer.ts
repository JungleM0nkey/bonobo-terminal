/**
 * SSE line parsing utilities — extracted from streamInterceptor.ts.
 */

/**
 * Parse SSE data lines from a raw text block.
 * Extracts the content after "data: " prefixes.
 */
export function parseSSELines(text: string): string[] {
  const results: string[] = [];
  const lines = text.split("\n");
  for (const line of lines) {
    if (line.startsWith("data: ")) {
      results.push(line.slice(6).trim());
    }
  }
  return results;
}

/**
 * Stateful SSE line buffer that handles TCP chunk boundaries.
 *
 * TCP can split an SSE `data: {...}\n` line across multiple reader chunks.
 * This class buffers partial lines and only yields complete ones.
 */
export class SSELineBuffer {
  private partial = "";

  /**
   * Feed a raw chunk from the reader and return complete data strings.
   */
  feed(chunk: string): string[] {
    const text = this.partial + chunk;
    const lines = text.split("\n");

    // Last element is either "" (chunk ended with \n) or a partial line.
    // Keep it in the buffer for the next feed() call.
    this.partial = lines.pop() ?? "";

    const results: string[] = [];
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        results.push(line.slice(6).trim());
      }
    }
    return results;
  }

  /**
   * Flush any remaining partial line (call at stream end).
   */
  flush(): string[] {
    if (!this.partial) return [];
    const line = this.partial;
    this.partial = "";
    if (line.startsWith("data: ")) {
      return [line.slice(6).trim()];
    }
    return [];
  }
}
