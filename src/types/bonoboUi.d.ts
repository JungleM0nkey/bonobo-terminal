/**
 * Module augmentation for @bonobo/ui until the library catches up.
 *
 * Pending additions to upstream:
 *   - InlineToolCall.streamingArgs + StreamingCodeBlock component
 *     (live-streamed authored args for write_file/exec_script/exec_tool_chain)
 *
 * (ModelPreset.avatarAuthor was promoted to the library in @bonobo/ui@0.8.1.)
 *
 * Once a library bump picks the remaining block up and the host is re-pinned,
 * delete this file.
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
