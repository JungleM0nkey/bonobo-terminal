import { ToolCallGroup } from "./ToolCallGroup";
import type { InlineToolCall } from "../../types/tools";

const calls: InlineToolCall[] = [
  {
    id: "tc-1",
    name: "web_scrape",
    arguments: { url: "https://example.com/page1" },
    status: "done",
    result: "Page 1 content...",
  },
  {
    id: "tc-2",
    name: "web_scrape",
    arguments: { url: "https://docs.example.com/api" },
    status: "done",
    result: "API documentation content...",
  },
  {
    id: "tc-3",
    name: "web_scrape",
    arguments: { url: "https://blog.example.com/post" },
    status: "done",
    result: "Blog post content...",
  },
];

export const Default = () => <ToolCallGroup calls={calls} />;
