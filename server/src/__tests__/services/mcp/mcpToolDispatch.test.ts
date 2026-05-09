import { describe, it, expect, beforeEach, mock } from "bun:test";
import type { ToolCall } from "../../../types/index.js";

// ---------------------------------------------------------------------------
// Mocks — must be set up before importing the module under test.
//
// IMPORTANT: We avoid mock.module for widely-shared modules like toolRouter
// and approvalHandler because mock.module is process-wide in Bun and would
// break other test files running in parallel. Instead we mock only leaf
// dependencies that are exclusively used by mcpToolDispatch.
// ---------------------------------------------------------------------------

// Mock runAsUser — used by ytdlpFallback
const mockRunAsUser = mock(() =>
  Promise.resolve({ stdout: "", stderr: "", exitCode: 0 }),
);
mock.module("../../../services/tools/runAsUser.js", () => ({ runAsUser: mockRunAsUser }));

// Mock mcpClient — used by tryMcpTool
const mockGetCachedTools = mock(() => [] as any[]);
type McpCallResult = { content: Array<{ type: string; text: string }>; isError: boolean };
const mockCallTool = mock((): Promise<McpCallResult> => Promise.resolve({ content: [], isError: false }));
const mockIsServerTrusted = mock((_serverName: string) => false);
mock.module("../../../services/mcp/mcpClient.js", () => ({
  mcpClient: {
    getCachedTools: mockGetCachedTools,
    callTool: mockCallTool,
    isServerTrusted: mockIsServerTrusted,
  },
}));

// sessionState is NOT mocked — getSessionState returns undefined for unknown
// convIds, and tryMcpTool uses optional chaining (?.) so it's safe.

// Mock mcpHelpers — extractMcpText (leaf dependency, safe to mock globally)
mock.module("../../../utils/mcpHelpers.js", () => ({
  extractMcpText: mock((result: any) => {
    if (result?.content?.[0]?.text) return result.content[0].text;
    return "mcp-text";
  }),
}));

// Stub sendToolResult + requestApproval (approval handler) — these are
// notification side-effects, not logic we need to test here.
const mockSendToolResult = mock(() => {});
const mockRequestApproval = mock(() => Promise.resolve(true));
const mockRequestApprovalBoolean = mock(() => Promise.resolve(true));
mock.module("../../../ws/approvalHandler.js", () => ({
  sendToolResult: mockSendToolResult,
  requestApproval: mockRequestApproval,
  requestApprovalBoolean: mockRequestApprovalBoolean,
}));

// Now import the module under test
const { tryMcpTool } = await import("../../../services/mcp/mcpToolDispatch.js");


// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeToolCall(overrides: Partial<ToolCall> = {}): ToolCall {
  return {
    id: "tc-001",
    name: "mcp_metube_metube_add_download",
    arguments: { url: "https://www.youtube.com/watch?v=abc123" },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("mcpToolDispatch", () => {
  beforeEach(() => {
    mockRunAsUser.mockReset();
    mockGetCachedTools.mockReset();
    mockCallTool.mockReset();
    mockSendToolResult.mockReset();
  });

  // -------------------------------------------------------------------------
  // tryMcpTool — returns null when no MCP tool matches
  // -------------------------------------------------------------------------

  describe("tryMcpTool — no matching tool", () => {
    it("returns null when getCachedTools is empty", async () => {
      mockGetCachedTools.mockReturnValue([]);
      const result = await tryMcpTool("conv-1", makeToolCall());
      expect(result).toBeNull();
    });

    it("returns null when tool name does not match any cached MCP tool", async () => {
      mockGetCachedTools.mockReturnValue([
        { qualifiedName: "other.tool", serverName: "other", name: "tool" },
      ]);
      const tc = makeToolCall({ name: "mcp_no_match_here" });
      const result = await tryMcpTool("conv-1", tc);
      expect(result).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // tryMcpTool — successful MCP call
  // -------------------------------------------------------------------------

  describe("tryMcpTool — successful MCP call", () => {
    beforeEach(() => {
      mockGetCachedTools.mockReturnValue([
        {
          qualifiedName: "metube.metube_add_download",
          serverName: "metube",
          name: "metube_add_download",
        },
      ]);
    });

    it("returns success result when MCP call succeeds", async () => {
      mockCallTool.mockResolvedValue({
        content: [{ type: "text", text: "Download started" }],
        isError: false,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result).not.toBeNull();
      expect(result!.status).toBe("success");
      expect(result!.toolCallId).toBe("tc-001");
      expect(mockCallTool).toHaveBeenCalledTimes(1);
      expect(mockSendToolResult).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // tryMcpTool — MCP call throws (network error) with yt-dlp fallback
  // -------------------------------------------------------------------------

  describe("tryMcpTool — MCP error triggers yt-dlp fallback", () => {
    beforeEach(() => {
      mockGetCachedTools.mockReturnValue([
        {
          qualifiedName: "metube.metube_add_download",
          serverName: "metube",
          name: "metube_add_download",
        },
      ]);
    });

    it("falls back to yt-dlp on MCP network error and returns success", async () => {
      mockCallTool.mockRejectedValue(new Error("Connection refused"));
      mockRunAsUser.mockResolvedValue({
        stdout: "Destination: /home/user/Downloads/video.mp4\n",
        stderr: "",
        exitCode: 0,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result).not.toBeNull();
      expect(result!.status).toBe("success");
      expect(result!.content).toContain("[yt-dlp fallback]");
      expect(result!.content).toContain("Downloaded");
    });

    it("falls back to yt-dlp on MCP error result (isError: true)", async () => {
      mockCallTool.mockResolvedValue({
        content: [{ type: "text", text: "MeTube server error" }],
        isError: true,
      });
      mockRunAsUser.mockResolvedValue({
        stdout: 'Merging formats into "/home/user/Downloads/merged.mkv"\n',
        stderr: "",
        exitCode: 0,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result).not.toBeNull();
      expect(result!.status).toBe("success");
      expect(result!.content).toContain("[yt-dlp fallback]");
      expect(result!.content).toContain("merged.mkv");
    });

    it("returns yt-dlp error result when yt-dlp exits non-zero", async () => {
      mockCallTool.mockRejectedValue(new Error("Connection refused"));
      mockRunAsUser.mockResolvedValue({
        stdout: "",
        stderr: "ERROR: unable to download video",
        exitCode: 1,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result).not.toBeNull();
      expect(result!.status).toBe("error");
      expect(result!.content).toContain("[yt-dlp fallback]");
      expect(result!.content).toContain("failed");
    });
  });

  // -------------------------------------------------------------------------
  // tryYtdlpFallback — returns null for non-MeTube tools (via tryMcpTool)
  // -------------------------------------------------------------------------

  describe("yt-dlp fallback — skips non-MeTube tools", () => {
    it("does NOT fall back for a non-MeTube MCP tool on error", async () => {
      mockGetCachedTools.mockReturnValue([
        {
          qualifiedName: "crawl4ai.md",
          serverName: "crawl4ai",
          name: "md",
        },
      ]);
      mockCallTool.mockRejectedValue(new Error("timeout"));

      const tc = makeToolCall({ name: "mcp_crawl4ai_md", arguments: { url: "https://example.com" } });
      const result = await tryMcpTool("conv-1", tc);

      expect(result).not.toBeNull();
      expect(result!.status).toBe("error");
      expect(result!.content).toContain("MCP error");
      expect(result!.content).not.toContain("[yt-dlp fallback]");
      expect(mockRunAsUser).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // tryYtdlpFallback — returns null when no URL arg
  // -------------------------------------------------------------------------

  describe("yt-dlp fallback — no URL argument", () => {
    beforeEach(() => {
      mockGetCachedTools.mockReturnValue([
        {
          qualifiedName: "metube.metube_add_download",
          serverName: "metube",
          name: "metube_add_download",
        },
      ]);
    });

    it("does NOT fall back when arguments lack a url field", async () => {
      mockCallTool.mockRejectedValue(new Error("Connection refused"));

      const tc = makeToolCall({ arguments: { quality: "best" } });
      const result = await tryMcpTool("conv-1", tc);

      expect(result).not.toBeNull();
      expect(result!.status).toBe("error");
      expect(result!.content).toContain("MCP error");
      expect(result!.content).not.toContain("[yt-dlp fallback]");
      expect(mockRunAsUser).not.toHaveBeenCalled();
    });

    it("does NOT fall back when url is an empty string", async () => {
      mockCallTool.mockRejectedValue(new Error("Connection refused"));

      const tc = makeToolCall({ arguments: { url: "" } });
      const result = await tryMcpTool("conv-1", tc);

      expect(result).not.toBeNull();
      expect(result!.status).toBe("error");
      expect(result!.content).toContain("MCP error");
      expect(mockRunAsUser).not.toHaveBeenCalled();
    });

    it("does NOT fall back when url is not a string", async () => {
      mockCallTool.mockRejectedValue(new Error("Connection refused"));

      const tc = makeToolCall({ arguments: { url: 12345 } });
      const result = await tryMcpTool("conv-1", tc);

      expect(result).not.toBeNull();
      expect(result!.status).toBe("error");
      expect(result!.content).toContain("MCP error");
      expect(mockRunAsUser).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // ytdlpFallback — runAsUser scenarios (tested via tryMcpTool exception path)
  // -------------------------------------------------------------------------

  describe("ytdlpFallback — runAsUser outcomes", () => {
    beforeEach(() => {
      mockGetCachedTools.mockReturnValue([
        {
          qualifiedName: "metube.metube_add_download",
          serverName: "metube",
          name: "metube_add_download",
        },
      ]);
      mockCallTool.mockRejectedValue(new Error("Connection refused"));
    });

    it("extracts merged filename from yt-dlp output", async () => {
      mockRunAsUser.mockResolvedValue({
        stdout: [
          "[download] Downloading video",
          'Merging formats into "/home/user/Downloads/Best Video [abc123].mkv"',
          "[download] 100%",
        ].join("\n"),
        stderr: "",
        exitCode: 0,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result!.content).toContain("Best Video [abc123].mkv");
    });

    it("extracts Destination filename when no merge line", async () => {
      mockRunAsUser.mockResolvedValue({
        stdout: "Destination: /home/user/Downloads/My Video [xyz].mp4\n",
        stderr: "",
        exitCode: 0,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result!.content).toContain("My Video [xyz].mp4");
    });

    it("uses fallback filename 'video' when no patterns match", async () => {
      mockRunAsUser.mockResolvedValue({
        stdout: "Done!\n",
        stderr: "",
        exitCode: 0,
      });

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result!.content).toContain("Downloaded: video");
    });

    it("returns MCP error when runAsUser throws (yt-dlp not found)", async () => {
      mockRunAsUser.mockRejectedValue(new Error("spawn yt-dlp ENOENT"));

      const result = await tryMcpTool("conv-1", makeToolCall());

      expect(result).not.toBeNull();
      expect(result!.status).toBe("error");
      expect(result!.content).toContain("MCP error");
    });
  });
});
