import { describe, it, expect, beforeEach, afterEach } from "bun:test";

describe("Auth Service", () => {
  let savedToken: string | undefined;

  beforeEach(() => {
    savedToken = process.env.TA_AUTH_TOKEN;
    delete process.env.TA_AUTH_TOKEN;
  });

  afterEach(() => {
    if (savedToken !== undefined) {
      process.env.TA_AUTH_TOKEN = savedToken;
    } else {
      delete process.env.TA_AUTH_TOKEN;
    }
  });

  describe("extractBearerToken", () => {
    it("extracts token from valid Bearer header", async () => {
      const { extractBearerToken } = await import("../../services/auth.js");
      expect(extractBearerToken("Bearer abc123")).toBe("abc123");
    });

    it("returns null for missing header", async () => {
      const { extractBearerToken } = await import("../../services/auth.js");
      expect(extractBearerToken(null)).toBeNull();
      expect(extractBearerToken(undefined)).toBeNull();
    });

    it("returns null for non-Bearer header", async () => {
      const { extractBearerToken } = await import("../../services/auth.js");
      expect(extractBearerToken("Basic abc123")).toBeNull();
    });
  });

  describe("extractWsToken", () => {
    it("extracts token from URL query param", async () => {
      const { extractWsToken } = await import("../../services/auth.js");
      const url = new URL("ws://localhost:3000/ws/terminal/abc?token=mytoken");
      expect(extractWsToken(url)).toBe("mytoken");
    });

    it("returns null when no token param", async () => {
      const { extractWsToken } = await import("../../services/auth.js");
      const url = new URL("ws://localhost:3000/ws/terminal/abc");
      expect(extractWsToken(url)).toBeNull();
    });
  });

  describe("validateToken", () => {
    it("rejects null/undefined tokens", async () => {
      const { validateToken, initAuth } = await import("../../services/auth.js");
      process.env.TA_AUTH_TOKEN = "test-token-123";
      initAuth();
      expect(validateToken(null)).toBe(false);
      expect(validateToken(undefined)).toBe(false);
    });

    it("validates correct token", async () => {
      const { validateToken, initAuth } = await import("../../services/auth.js");
      process.env.TA_AUTH_TOKEN = "test-token-456";
      initAuth();
      expect(validateToken("test-token-456")).toBe(true);
    });

    it("rejects wrong token", async () => {
      const { validateToken, initAuth } = await import("../../services/auth.js");
      process.env.TA_AUTH_TOKEN = "correct-token";
      initAuth();
      expect(validateToken("wrong-token")).toBe(false);
    });

    it("rejects tokens of different length", async () => {
      const { validateToken, initAuth } = await import("../../services/auth.js");
      process.env.TA_AUTH_TOKEN = "short";
      initAuth();
      expect(validateToken("much-longer-token")).toBe(false);
    });
  });

  describe("initAuth", () => {
    it("uses env var when set", async () => {
      const { initAuth } = await import("../../services/auth.js");
      process.env.TA_AUTH_TOKEN = "env-token-789";
      const result = initAuth();
      expect(result).toBe("env-token-789");
    });
  });
});
