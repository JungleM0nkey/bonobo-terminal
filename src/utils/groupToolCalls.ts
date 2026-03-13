import type { InlineToolCall } from "../types/chat";

/** Group consecutive completed tool calls with the same name for compact display. */
export function groupToolCalls(calls: InlineToolCall[]): (InlineToolCall | InlineToolCall[])[] {
  const result: (InlineToolCall | InlineToolCall[])[] = [];
  let i = 0;
  while (i < calls.length) {
    let j = i + 1;
    while (
      j < calls.length &&
      calls[j].name === calls[i].name &&
      calls[j].status === "done" &&
      calls[i].status === "done"
    ) {
      j++;
    }
    if (j - i >= 3) {
      result.push(calls.slice(i, j));
    } else {
      for (let k = i; k < j; k++) result.push(calls[k]);
    }
    i = j;
  }
  return result;
}
