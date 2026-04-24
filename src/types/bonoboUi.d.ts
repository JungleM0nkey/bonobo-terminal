/**
 * Module augmentation for @bonobo/ui until the next library publish picks
 * up the streaming-arg additions (InlineToolCall.streamingArgs and the
 * StreamingCodeBlock component). Once the library version is bumped and the
 * host re-pinned, this file becomes redundant — safe to delete.
 *
 * Tracks: bump @bonobo/ui to the next patch and remove this file.
 */
import "@bonobo/ui";
import type { ComponentType } from "react";

declare module "@bonobo/ui" {
  interface InlineToolCall {
    /** Live partial values of authored-content args (write_file/exec_script/exec_tool_chain). */
    streamingArgs?: Record<string, string>;
    /**
     * Human-friendly label from the backend approval payload (populated when the
     * tool has a JSON catalog `title`). When absent, displayLabel() falls back to
     * the tool's snake_case name.
     */
    displayName?: string;
  }

  /** Props for the live streaming-arg syntax-highlighted code block. */
  export interface StreamingCodeBlockProps {
    code: string;
    language?: string;
    maxHeight?: number | string;
  }

  /** Live syntax-highlighted code block for streaming tool args. */
  export const StreamingCodeBlock: ComponentType<StreamingCodeBlockProps>;
}
