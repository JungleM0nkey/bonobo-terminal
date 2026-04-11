import { describe, test, expect } from "bun:test";
import { recoverArgs } from "../../utils/argRecovery.js";

describe("recoverArgs", () => {
  describe("download_youtube", () => {
    test("extracts YouTube URL from _raw with mixed JSON+XML", () => {
      const result = recoverArgs("download_youtube", {
        _raw: '{"url":"https://youtu.be/VSUDDMN7qCQ?list=RDMM\n<parameter=url>\nhttps://youtu.be/VSUDDMN7qCQ?list=RDMM"',
      });
      expect(result.url).toBe("https://youtu.be/VSUDDMN7qCQ?list=RDMM");
      expect(result.format).toBe("video");
    });

    test("extracts YouTube URL from _raw with youtube.com format", () => {
      const result = recoverArgs("download_youtube", {
        _raw: '{"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"',
      });
      expect(result.url).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    });

    test("detects audio format from _raw content", () => {
      const result = recoverArgs("download_youtube", {
        _raw: '{"url":"https://youtu.be/abc123","format":"audio"}',
      });
      expect(result.url).toBe("https://youtu.be/abc123");
      expect(result.format).toBe("audio");
    });

    test("cleans corrupted key (url with newline)", () => {
      const result = recoverArgs("download_youtube", { "url\n": "https://youtu.be/abc" });
      expect(result.url).toBe("https://youtu.be/abc");
    });

    test("passes through clean args unchanged", () => {
      const args = { url: "https://youtu.be/abc123", format: "video" };
      expect(recoverArgs("download_youtube", args)).toEqual(args);
    });

    test("returns _raw when no URL can be extracted", () => {
      const result = recoverArgs("download_youtube", { _raw: '{"url":' });
      expect(result._raw).toBeDefined();
    });
  });

  describe("exec_command", () => {
    test("extracts command from truncated JSON _raw", () => {
      const result = recoverArgs("exec_command", {
        _raw: '{"command":"ls -la /home/user"',
      });
      expect(result.command).toBe("ls -la /home/user");
    });

    test("extracts command from XML parameter in _raw", () => {
      const result = recoverArgs("exec_command", {
        _raw: '<parameter=command>\nls -la ~\n</parameter>',
      });
      expect(result.command).toBe("ls -la ~");
    });

    test("passes through clean args unchanged", () => {
      const args = { command: "echo hello" };
      expect(recoverArgs("exec_command", args)).toEqual(args);
    });
  });

  describe("web_scrape", () => {
    test("extracts URL from _raw", () => {
      const result = recoverArgs("web_scrape", {
        _raw: '{"url":"https://example.com/page"',
      });
      expect(result.url).toBe("https://example.com/page");
    });
  });

  describe("key cleaning", () => {
    test("strips newlines from keys", () => {
      const result = recoverArgs("web_scrape", { "url\n": "https://example.com" });
      expect(result.url).toBe("https://example.com");
      expect(result["url\n"]).toBeUndefined();
    });

    test("strips tabs and carriage returns from keys", () => {
      const result = recoverArgs("exec_command", { "\tcommand\r": "ls" });
      expect(result.command).toBe("ls");
    });
  });

  describe("XML fragment cleaning (llama-server auto-parser garbling)", () => {
    test("recovers from dump-2f3d6540 garbled args: format:mp4</parameter key", () => {
      // Exact args from dump-2f3d6540: llama-server auto-parser embedded value in key
      const result = recoverArgs("download_youtube", {
        "format:mp4</parameter": "<parameter=format>\nvideo",
      });
      // Should extract format=mp4 from the garbled key
      expect(result.format).toBe("mp4");
      // The garbled key should be gone
      expect(result["format:mp4</parameter"]).toBeUndefined();
    });

    test("strips XML tags from string values", () => {
      const result = recoverArgs("download_youtube", {
        url: "<parameter=url>https://youtu.be/abc</parameter>",
        format: "video",
      });
      expect(result.url).toBe("https://youtu.be/abc");
    });

    test("strips </parameter> from keys", () => {
      const result = recoverArgs("exec_command", {
        "command</parameter>": "ls -la",
      });
      expect(result.command).toBe("ls -la");
    });

    test("handles key with embedded <function> tag", () => {
      const result = recoverArgs("web_scrape", {
        "url</function>": "https://example.com",
      });
      expect(result.url).toBe("https://example.com");
    });
  });

  describe("generic fallback", () => {
    test("extracts URL for unknown tool with _raw containing URL", () => {
      const result = recoverArgs("some_unknown_tool", {
        _raw: 'garbled stuff https://example.com/api more garbled',
      });
      expect(result.url).toBe("https://example.com/api");
    });
  });
});
