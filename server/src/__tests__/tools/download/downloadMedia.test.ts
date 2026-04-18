import { describe, it, expect, beforeEach, mock } from "bun:test";

// Track dispatcher invocations so the tests can assert routing.
let youtubeCalls: Array<{ url: string; options: unknown }> = [];
let deviantartCalls: Array<{ url: string; options: unknown }> = [];

// Stub the dispatchers BEFORE the handler module loads so that registerTool
// binds the stubbed functions. mock.module must precede the handler import.
mock.module("../../../tools/download/youtubeDispatch.js", () => ({
  dispatchYoutube: async (url: string, options: unknown) => {
    youtubeCalls.push({ url, options });
    return "Downloaded (stub): youtube";
  },
}));

mock.module("../../../tools/download/deviantartDispatch.js", () => ({
  dispatchDeviantart: async (url: string, options: unknown) => {
    deviantartCalls.push({ url, options });
    return "Downloaded (stub): deviantart";
  },
}));

// Import the handler (registers the tool) and the registry dispatcher.
import "../../../tools/download/downloadMedia.js";
import * as toolExec from "../../../services/tools/toolExecutor.js";

async function callDownloadMedia(args: Record<string, unknown>) {
  const toolCall = { id: "test", name: "download_media", arguments: args };
  const result = await toolExec.executeTool("test-conv", toolCall, undefined, { skipApproval: true });
  return result.content;
}

describe("download_media handler", () => {
  beforeEach(() => {
    youtubeCalls = [];
    deviantartCalls = [];
  });

  it("routes auto-detected YouTube URL to dispatchYoutube", async () => {
    const result = await callDownloadMedia({ url: "https://www.youtube.com/watch?v=XXX" });
    expect(youtubeCalls).toHaveLength(1);
    expect(youtubeCalls[0].url).toBe("https://www.youtube.com/watch?v=XXX");
    expect(deviantartCalls).toHaveLength(0);
    expect(String(result)).toContain("youtube");
  });

  it("routes auto-detected DeviantArt URL to dispatchDeviantart", async () => {
    const result = await callDownloadMedia({ url: "https://www.deviantart.com/artist" });
    expect(deviantartCalls).toHaveLength(1);
    expect(youtubeCalls).toHaveLength(0);
    expect(String(result)).toContain("deviantart");
  });

  it("uses explicit site override when URL host is unknown", async () => {
    await callDownloadMedia({ url: "https://proxy.example/yt?v=XXX", site: "youtube" });
    expect(youtubeCalls).toHaveLength(1);
    expect(deviantartCalls).toHaveLength(0);
  });

  it("returns an error for unknown URL with no override", async () => {
    const result = await callDownloadMedia({ url: "https://example.com/video.mp4" });
    expect(String(result).toLowerCase()).toContain("supported");
    expect(youtubeCalls).toHaveLength(0);
    expect(deviantartCalls).toHaveLength(0);
  });

  it("passes limit and options through to dispatcher", async () => {
    await callDownloadMedia({
      url: "https://www.youtube.com/watch?v=XXX",
      limit: 5,
      options: { format: "audio" },
    });
    expect(youtubeCalls[0].options).toEqual({ format: "audio", limit: 5 });
  });
});
