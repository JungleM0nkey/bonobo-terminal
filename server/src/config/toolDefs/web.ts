import type { ToolDefinition } from "../../types/index.js";

// Web & MCP tools -- loaded when message mentions URLs, browse, scrape, research, etc.
// Note: web_scrape and query_url are now in CORE_TOOL_DEFINITIONS (always available).
export const WEB_TOOLS: ToolDefinition[] = [
  {
    name: "web_crawl",
    description: "Crawl a website by following links. Returns Markdown per page.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string" },
        max_depth: { type: "integer", description: "Default: 1" },
        max_pages: { type: "integer", description: "Default: 5" },
      },
      required: ["url"],
    },
    riskTier: "read",
  },
  {
    name: "internet_search",
    description: "Search the internet via SearXNG. Returns titles, URLs, snippets.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        pageno: { type: "integer" },
        time_range: { type: "string", enum: ["day", "week", "month", "year"] },
        language: { type: "string" },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
  {
    name: "search_web_index",
    description: "Search previously scraped web content in local index.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];

// Tool result recall -- loaded when message references past results
export const TOOL_RESULT_TOOLS: ToolDefinition[] = [
  {
    name: "search_tool_results",
    description: "Recall details from earlier tool results in this conversation without re-fetching.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];

// Download tool -- loaded when message mentions download/fetch/save/pull/gguf/model
export const DOWNLOAD_TOOLS: ToolDefinition[] = [
  {
    name: "download_file",
    description: "Download a file to ~/Downloads. Always use this instead of wget/curl. Supports chunked resume.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Direct file URL (http/https)" },
        filename: { type: "string", description: "Override filename" },
      },
      required: ["url"],
    },
    riskTier: "execute",
  },
];

// DeviantArt download tool -- loaded when message mentions deviantart/gallery art/artwork download
export const DEVIANTART_TOOLS: ToolDefinition[] = [
  {
    name: "download_deviantart",
    description:
      "Download artwork from DeviantArt galleries, collections, favourites, or search results to ~/Downloads/deviantart. " +
      "Supports full galleries, specific folders, favourites, tags, search queries, and single deviations. " +
      "Always use this instead of exec_command with gallery-dl/wget/curl for DeviantArt URLs.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description:
            "DeviantArt URL — gallery (deviantart.com/USER/gallery/), " +
            "folder (deviantart.com/USER/gallery/12345/NAME), " +
            "favourites (deviantart.com/USER/favourites/), " +
            "single art (deviantart.com/USER/art/TITLE-12345), " +
            "search (deviantart.com/search?q=QUERY), " +
            "tag (deviantart.com/tag/TAG), " +
            "or user profile (deviantart.com/USER)",
        },
        limit: {
          type: "integer",
          description:
            "Max number of images to download. Default: 50. " +
            "IMPORTANT: Always specify this parameter. If the user explicitly asks for all images, set a high number (e.g. 9999).",
        },
      },
      required: ["url"],
    },
    riskTier: "execute",
  },
];

// YouTube download tool -- loaded when message mentions youtube/video download/playlist
export const YOUTUBE_TOOLS: ToolDefinition[] = [
  {
    name: "download_youtube",
    description:
      "Download YouTube video or audio to ~/Downloads. Always use this for YouTube links instead of yt-dlp/exec_command. " +
      "IMPORTANT: If the URL contains a playlist (has 'list=' or '/playlist?'), the tool will ask you to confirm before downloading. " +
      "Ask the user whether they want just the single linked video or the full playlist, then set the playlist parameter accordingly.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "YouTube URL (video or playlist)" },
        format: { type: "string", enum: ["video", "audio"], description: "Default: video" },
        playlist: { type: "boolean", description: "Set to true to download the full playlist, false (default) for single video only" },
      },
      required: ["url"],
    },
    riskTier: "execute",
  },
];
