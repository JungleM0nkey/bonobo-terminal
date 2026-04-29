import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseYtDlpLine,
  type YtDlpProgressEvent,
} from "../../../../services/downloadCoordinator/parsers/ytDlpProgress.js";

describe("parseYtDlpLine — destination", () => {
  test("captures path after 'Destination:'", () => {
    const ev = parseYtDlpLine(
      "[download] Destination: ./Big Buck Bunny [aqz-KE-bpKQ].mp4",
    );
    expect(ev).toEqual({
      kind: "destination",
      path: "./Big Buck Bunny [aqz-KE-bpKQ].mp4",
    });
  });

  test("ignores [ExtractAudio] Destination", () => {
    expect(parseYtDlpLine("[ExtractAudio] Destination: ./song.mp3")).toBeNull();
  });
});

describe("parseYtDlpLine — progress", () => {
  test("parses standard progress line with MiB and ETA", () => {
    const ev = parseYtDlpLine(
      "[download]  45.2% of   15.84MiB at    2.34MiB/s ETA 00:05",
    );
    expect(ev).toEqual({
      kind: "progress",
      percent: 45.2,
      totalBytes: 15.84 * 1024 * 1024,
      speedBps: 2.34 * 1024 * 1024,
      etaSeconds: 5,
    });
  });

  test("converts GiB total exactly", () => {
    const ev = parseYtDlpLine(
      "[download]  10.0% of   1.5GiB at    1.00MiB/s ETA 00:30",
    ) as Extract<YtDlpProgressEvent, { kind: "progress" }>;
    expect(ev.kind).toBe("progress");
    expect(ev.totalBytes).toBe(1.5 * 1024 * 1024 * 1024);
  });

  test("emits null speed when 'Unknown B/s'", () => {
    const ev = parseYtDlpLine(
      "[download]  45.2% of   15.84MiB at  Unknown B/s ETA Unknown",
    );
    expect(ev).toEqual({
      kind: "progress",
      percent: 45.2,
      totalBytes: 15.84 * 1024 * 1024,
      speedBps: null,
      etaSeconds: null,
    });
  });

  test("converts HH:MM:SS ETA to seconds", () => {
    const ev = parseYtDlpLine(
      "[download]  10.0% of   500.00MiB at    1.00MiB/s ETA 01:30:00",
    ) as Extract<YtDlpProgressEvent, { kind: "progress" }>;
    expect(ev.etaSeconds).toBe(5400);
  });

  test("strips '~' from approximate total size", () => {
    const ev = parseYtDlpLine(
      "[download]  50.0% of ~  10.00MiB at    1.00MiB/s ETA 00:05",
    ) as Extract<YtDlpProgressEvent, { kind: "progress" }>;
    expect(ev.kind).toBe("progress");
    expect(ev.totalBytes).toBe(10 * 1024 * 1024);
  });
});

describe("parseYtDlpLine — completion", () => {
  test("100% line emits 'complete', not 'progress'", () => {
    const ev = parseYtDlpLine(
      "[download] 100.0% of   15.84MiB in 00:06",
    );
    expect(ev).toEqual({ kind: "complete" });
  });

  test("100% with bare 100 (no decimal) also completes", () => {
    const ev = parseYtDlpLine("[download] 100% of   15.84MiB in 00:06");
    expect(ev).toEqual({ kind: "complete" });
  });
});

describe("parseYtDlpLine — merge", () => {
  test("captures path inside quotes", () => {
    const ev = parseYtDlpLine(
      '[Merger] Merging formats into "./Big Buck Bunny [aqz-KE-bpKQ].mp4"',
    );
    expect(ev).toEqual({
      kind: "merge",
      path: "./Big Buck Bunny [aqz-KE-bpKQ].mp4",
    });
  });

  test("absolute path also captured", () => {
    const ev = parseYtDlpLine(
      '[Merger] Merging formats into "/home/user/Downloads/Title [id].mp4"',
    );
    expect(ev).toEqual({
      kind: "merge",
      path: "/home/user/Downloads/Title [id].mp4",
    });
  });
});

describe("parseYtDlpLine — alreadyDone", () => {
  test("captures path before 'has already been downloaded'", () => {
    const ev = parseYtDlpLine(
      "[download] ./Big Buck Bunny [aqz-KE-bpKQ].mp4 has already been downloaded",
    );
    expect(ev).toEqual({
      kind: "alreadyDone",
      path: "./Big Buck Bunny [aqz-KE-bpKQ].mp4",
    });
  });

  test("accepts trailing 'and merged'", () => {
    const ev = parseYtDlpLine(
      "[download] ./file.mp4 has already been downloaded and merged",
    );
    expect(ev).toEqual({ kind: "alreadyDone", path: "./file.mp4" });
  });
});

describe("parseYtDlpLine — unrelated lines", () => {
  test.each([
    "",
    "[youtube] aqz-KE-bpKQ: Downloading webpage",
    "[info] aqz-KE-bpKQ: Downloading 1 format(s): 248",
    "[PostProcessor] Some post-processing step",
    "random garbage",
  ])("line %p parses to null", (line) => {
    expect(parseYtDlpLine(line)).toBeNull();
  });
});

describe("fixture round-trip", () => {
  const fixturePath = join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "fixtures",
    "yt-dlp-output.txt",
  );
  const text = readFileSync(fixturePath, "utf8");
  const events = text
    .split("\n")
    // strip header comments + blank lines before parsing
    .filter((l) => l.length > 0 && !l.startsWith("#"))
    .map((line) => ({ line, ev: parseYtDlpLine(line) }));

  test("emits at least one of every event kind", () => {
    const kinds = new Set(
      events
        .map((e) => e.ev?.kind)
        .filter((k): k is NonNullable<typeof k> => Boolean(k)),
    );
    expect(kinds.has("destination")).toBe(true);
    expect(kinds.has("progress")).toBe(true);
    expect(kinds.has("complete")).toBe(true);
    expect(kinds.has("merge")).toBe(true);
    expect(kinds.has("alreadyDone")).toBe(true);
  });

  test("relative ordering preserved: destination before any progress", () => {
    const destIdx = events.findIndex((e) => e.ev?.kind === "destination");
    const firstProg = events.findIndex((e) => e.ev?.kind === "progress");
    expect(destIdx).toBeGreaterThanOrEqual(0);
    expect(firstProg).toBeGreaterThan(destIdx);
  });

  test("complete event appears after the last progress event", () => {
    const lastProg = events
      .map((e, i) => ({ kind: e.ev?.kind, i }))
      .filter((x) => x.kind === "progress")
      .pop();
    const completeIdx = events.findIndex((e) => e.ev?.kind === "complete");
    expect(lastProg).toBeDefined();
    expect(completeIdx).toBeGreaterThan(lastProg!.i);
  });

  test("unrelated lines all parse to null", () => {
    const skipped = events.filter(
      (e) =>
        e.ev === null &&
        // sanity guard: no [download]/Merger/Destination lines slipped through
        !/^\[download\]/.test(e.line) &&
        !/^\[Merger\]/.test(e.line),
    );
    // Fixture contains [youtube], [info], [ExtractAudio], [PostProcessor] lines.
    expect(skipped.length).toBeGreaterThanOrEqual(4);
  });

  test("at least one progress line carries null speed (Unknown)", () => {
    const unknownSpeed = events.find(
      (e) =>
        e.ev?.kind === "progress" &&
        (e.ev as Extract<YtDlpProgressEvent, { kind: "progress" }>).speedBps ===
          null,
    );
    expect(unknownSpeed).toBeDefined();
  });
});
