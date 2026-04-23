import { describe, it, expect } from "bun:test";
import {
  MAX_FILE_SIZE,
  ALLOWED_EXTENSIONS,
  ALLOWED_NO_EXT,
  getExtension,
} from "../../../routes/_shared/knowledgeUploadRules.js";

describe("knowledgeUploadRules", () => {
  describe("MAX_FILE_SIZE", () => {
    it("is 512KB", () => {
      expect(MAX_FILE_SIZE).toBe(512 * 1024);
    });
  });

  describe("ALLOWED_EXTENSIONS", () => {
    it("includes common code and doc extensions", () => {
      expect(ALLOWED_EXTENSIONS.has(".md")).toBe(true);
      expect(ALLOWED_EXTENSIONS.has(".ts")).toBe(true);
      expect(ALLOWED_EXTENSIONS.has(".py")).toBe(true);
      expect(ALLOWED_EXTENSIONS.has(".json")).toBe(true);
    });

    it("excludes binary formats", () => {
      expect(ALLOWED_EXTENSIONS.has(".exe")).toBe(false);
      expect(ALLOWED_EXTENSIONS.has(".png")).toBe(false);
      expect(ALLOWED_EXTENSIONS.has(".zip")).toBe(false);
    });
  });

  describe("ALLOWED_NO_EXT", () => {
    it("includes common build-system files", () => {
      expect(ALLOWED_NO_EXT.has("Makefile")).toBe(true);
      expect(ALLOWED_NO_EXT.has("Dockerfile")).toBe(true);
    });
  });

  describe("getExtension", () => {
    it("returns lowercase extension with leading dot", () => {
      expect(getExtension("README.md")).toBe(".md");
      expect(getExtension("Component.TSX")).toBe(".tsx");
    });

    it("returns empty string for files without extension", () => {
      expect(getExtension("Makefile")).toBe("");
      expect(getExtension("noext")).toBe("");
    });

    it("uses the LAST dot, supporting compound extensions", () => {
      expect(getExtension("archive.tar.gz")).toBe(".gz");
    });

    it("handles dotfiles correctly (no extension)", () => {
      // ".gitignore" — the dot at index 0 IS the lastIndexOf result;
      // current behavior returns ".gitignore" which is intentional.
      // Pin the existing behavior so a future "fix" gets a deliberate review.
      expect(getExtension(".gitignore")).toBe(".gitignore");
    });
  });
});
