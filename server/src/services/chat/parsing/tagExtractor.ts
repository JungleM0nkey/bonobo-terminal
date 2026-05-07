/**
 * Generic streaming tag extraction engine.
 *
 * Pure functions with no side-effects. All state is passed in and returned.
 */

export interface TagExtractionResult {
  before: string;
  inside: string[];
  remaining: string;
  inTag: boolean;
  tagBuffer: string;
}

/**
 * Check if the end of `text` could be the start of `tag`.
 * Returns the length of the potential partial match, or 0.
 */
export function checkPartialTag(text: string, tag: string): number {
  for (let len = Math.min(tag.length - 1, text.length); len > 0; len--) {
    if (text.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Scans `text` for delimited regions between `openTag` and `closeTag`,
 * handling partial tags that may be split across SSE chunks.
 *
 * Returns the text outside the tags (`before`), the text inside (`inside`),
 * any leftover text held back due to a partial tag match (`remaining`),
 * and the updated `inTag` / `tagBuffer` state for the next call.
 *
 * Callers wire their own state to the returned values.
 */
export function extractTaggedContent(
  text: string,
  openTag: string,
  closeTag: string,
  inTag: boolean,
  tagBuffer: string,
  options?: { streamInside?: boolean },
): TagExtractionResult {
  const streamInside = options?.streamInside ?? false;
  let before = "";
  const inside: string[] = [];
  let remaining = text;
  let currentTagBuffer = tagBuffer;
  let currentlyInTag = inTag;

  while (remaining.length > 0) {
    if (currentlyInTag) {
      const endIdx = remaining.indexOf(closeTag);
      if (endIdx !== -1) {
        currentTagBuffer += remaining.slice(0, endIdx);
        remaining = remaining.slice(endIdx + closeTag.length);
        currentlyInTag = false;
        inside.push(currentTagBuffer);
        currentTagBuffer = "";
      } else {
        const partial = checkPartialTag(remaining, closeTag);
        if (partial > 0) {
          const safeContent = remaining.slice(0, remaining.length - partial);
          if (streamInside && safeContent) {
            // Emit buffered + safe content immediately, hold back only the partial tag
            inside.push(currentTagBuffer + safeContent);
            currentTagBuffer = remaining.slice(remaining.length - partial);
          } else {
            currentTagBuffer += remaining.slice(0, remaining.length - partial);
            remaining = remaining.slice(remaining.length - partial);
            currentTagBuffer += remaining;
          }
          remaining = "";
          break; // Wait for more data
        }
        if (streamInside) {
          // Emit all buffered + current content immediately
          inside.push(currentTagBuffer + remaining);
          currentTagBuffer = "";
        } else {
          currentTagBuffer += remaining;
        }
        remaining = "";
      }
    } else {
      const startIdx = remaining.indexOf(openTag);
      if (startIdx !== -1) {
        before += remaining.slice(0, startIdx);
        remaining = remaining.slice(startIdx + openTag.length);
        currentlyInTag = true;
        currentTagBuffer = "";
      } else {
        const partial = checkPartialTag(remaining, openTag);
        if (partial > 0) {
          before += remaining.slice(0, remaining.length - partial);
          return {
            before,
            inside,
            remaining: remaining.slice(remaining.length - partial),
            inTag: currentlyInTag,
            tagBuffer: currentTagBuffer,
          };
        }
        before += remaining;
        remaining = "";
      }
    }
  }

  return {
    before,
    inside,
    remaining: "",
    inTag: currentlyInTag,
    tagBuffer: currentTagBuffer,
  };
}
