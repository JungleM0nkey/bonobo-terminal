import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseGalleryDlLine,
  type GalleryDlProgressEvent,
} from "../../../../services/downloadCoordinator/parsers/galleryDlProgress.js";

describe("parseGalleryDlLine — fileSaved", () => {
  test("captures absolute path with extension", () => {
    expect(
      parseGalleryDlLine("/home/user/Downloads/deviantart/title_by_artist.png"),
    ).toEqual({
      kind: "fileSaved",
      path: "/home/user/Downloads/deviantart/title_by_artist.png",
    });
  });

  test("trims trailing whitespace", () => {
    expect(parseGalleryDlLine("/home/user/file.jpg   ")).toEqual({
      kind: "fileSaved",
      path: "/home/user/file.jpg",
    });
  });

  test("does NOT validate the path against any download dir", () => {
    // Path filtering is the dispatcher's responsibility.
    expect(parseGalleryDlLine("/etc/passwd.png")).toEqual({
      kind: "fileSaved",
      path: "/etc/passwd.png",
    });
  });

  test("bare '/' is rejected (no extension)", () => {
    expect(parseGalleryDlLine("/")).toBeNull();
  });

  test("'/etc' (no dot) is rejected", () => {
    expect(parseGalleryDlLine("/etc")).toBeNull();
  });
});

describe("parseGalleryDlLine — info", () => {
  test("parses [source][info] message", () => {
    expect(
      parseGalleryDlLine(
        "[deviantart][info] Requesting https://www.deviantart.com/...",
      ),
    ).toEqual({
      kind: "info",
      source: "deviantart",
      level: "info",
      message: "Requesting https://www.deviantart.com/...",
    });
  });

  test("parses [source][warning] message", () => {
    expect(
      parseGalleryDlLine("[gallery-dl][warning] HTTP 429: too many requests"),
    ).toEqual({
      kind: "info",
      source: "gallery-dl",
      level: "warning",
      message: "HTTP 429: too many requests",
    });
  });

  test("source tag with digits parses cleanly", () => {
    expect(parseGalleryDlLine("[123abc][info] something happened")).toEqual({
      kind: "info",
      source: "123abc",
      level: "info",
      message: "something happened",
    });
  });

  test("source tag with dot/underscore parses cleanly", () => {
    expect(parseGalleryDlLine("[a.b_c][info] hi")).toEqual({
      kind: "info",
      source: "a.b_c",
      level: "info",
      message: "hi",
    });
  });
});

describe("parseGalleryDlLine — error level (v1: null)", () => {
  test("[source][error] returns null in v1", () => {
    expect(
      parseGalleryDlLine("[deviantart][error] Authentication failed"),
    ).toBeNull();
  });
});

describe("parseGalleryDlLine — unrelated lines", () => {
  test.each([
    "",
    "   ",
    "[deviantart]",
    "[]",
    "[deviantart][info]",
    "random unrelated noise",
  ])("line %p parses to null", (line) => {
    expect(parseGalleryDlLine(line)).toBeNull();
  });
});

describe("fixture round-trip", () => {
  const fixturePath = join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "fixtures",
    "gallery-dl-output.txt",
  );
  const text = readFileSync(fixturePath, "utf8");
  const lines = text
    .split("\n")
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const events = lines.map((line) => ({ line, ev: parseGalleryDlLine(line) }));

  test("emits both event kinds", () => {
    const kinds = new Set(
      events
        .map((e) => e.ev?.kind)
        .filter((k): k is NonNullable<typeof k> => Boolean(k)),
    );
    expect(kinds.has("fileSaved")).toBe(true);
    expect(kinds.has("info")).toBe(true);
  });

  test("counts at least 5 fileSaved events", () => {
    const fileSaved = events.filter((e) => e.ev?.kind === "fileSaved");
    expect(fileSaved.length).toBeGreaterThanOrEqual(5);
  });

  test("counts at least one warning info event", () => {
    const warnings = events.filter(
      (e) =>
        e.ev?.kind === "info" &&
        (e.ev as Extract<GalleryDlProgressEvent, { kind: "info" }>).level ===
          "warning",
    );
    expect(warnings.length).toBeGreaterThanOrEqual(1);
  });

  test("error-level lines parse to null", () => {
    const errorLine = events.find((e) =>
      /^\[[\w.-]+\]\[error\]/.test(e.line),
    );
    expect(errorLine).toBeDefined();
    expect(errorLine!.ev).toBeNull();
  });

  test("bare '[deviantart]' tag parses to null", () => {
    const bare = events.find((e) => e.line === "[deviantart]");
    expect(bare).toBeDefined();
    expect(bare!.ev).toBeNull();
  });
});
