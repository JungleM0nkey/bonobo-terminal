/**
 * Unit tests for command-path-parser (Phase B2, 2026-05-13).
 *
 * Recognizes a small set of pure-read shell commands so that
 * `exec_command("cat /x")` can be canonicalized to the same cache key as
 * `read_file({path: "/x"})`. The parser is intentionally conservative —
 * when in doubt, returns null and lets the call through.
 */

import { describe, it, expect } from "bun:test";
import { parseCommandPath } from "../../../services/tools/commandPathParser.js";

describe("parseCommandPath — positive read patterns", () => {
  it("recognizes plain cat", () => {
    expect(parseCommandPath("cat /home/u/x.js")).toEqual({
      kind: "read",
      path: "/home/u/x.js",
    });
  });

  it("recognizes head with -n flag", () => {
    expect(parseCommandPath("head -n 50 src/app.js")).toEqual({
      kind: "read",
      path: "src/app.js",
    });
  });

  it("recognizes tail with -n flag", () => {
    expect(parseCommandPath("tail -n 20 logs/server.log")).toEqual({
      kind: "read",
      path: "logs/server.log",
    });
  });

  it("recognizes wc -l", () => {
    expect(parseCommandPath("wc -l app.js")).toEqual({
      kind: "read",
      path: "app.js",
    });
  });

  it("recognizes wc with no flag", () => {
    expect(parseCommandPath("wc README.md")).toEqual({
      kind: "read",
      path: "README.md",
    });
  });

  it("recognizes sed -n 'A,Bp' and captures the line range", () => {
    expect(parseCommandPath("sed -n '10,50p' app.js")).toEqual({
      kind: "read",
      path: "app.js",
      lineRange: { start: 10, end: 50 },
    });
  });

  it("recognizes less and more (defensive)", () => {
    expect(parseCommandPath("less file.txt")).toEqual({
      kind: "read",
      path: "file.txt",
    });
    expect(parseCommandPath("more file.txt")).toEqual({
      kind: "read",
      path: "file.txt",
    });
  });

  it("tolerates leading and trailing whitespace", () => {
    expect(parseCommandPath("   cat   app.js   ")).toEqual({
      kind: "read",
      path: "app.js",
    });
  });
});

describe("parseCommandPath — negative patterns return null", () => {
  it("rejects multi-arg cat", () => {
    expect(parseCommandPath("cat file1 file2")).toBeNull();
  });

  it("rejects pipes", () => {
    expect(parseCommandPath("cat /x | grep TODO")).toBeNull();
  });

  it("rejects redirection", () => {
    expect(parseCommandPath("cat /x > /tmp/y")).toBeNull();
    expect(parseCommandPath("cat /x >> /tmp/y")).toBeNull();
    expect(parseCommandPath("cat < /x")).toBeNull();
  });

  it("rejects command substitution", () => {
    expect(parseCommandPath("cat $(ls)")).toBeNull();
    expect(parseCommandPath("cat `ls`")).toBeNull();
  });

  it("rejects shell variable expansion", () => {
    expect(parseCommandPath("cat $FOO")).toBeNull();
  });

  it("rejects chained commands (&&, ;, ||)", () => {
    expect(parseCommandPath("cat /x && echo done")).toBeNull();
    expect(parseCommandPath("cat /x; echo done")).toBeNull();
    expect(parseCommandPath("cat /x || true")).toBeNull();
  });

  it("rejects unknown commands", () => {
    expect(parseCommandPath("grep TODO app.js")).toBeNull();
    expect(parseCommandPath("ls -la")).toBeNull();
  });

  it("rejects empty / whitespace-only input", () => {
    expect(parseCommandPath("")).toBeNull();
    expect(parseCommandPath("   ")).toBeNull();
  });

  it("rejects sed with non-range expressions", () => {
    expect(parseCommandPath("sed 's/foo/bar/g' app.js")).toBeNull();
    expect(parseCommandPath("sed -i 's/x/y/' app.js")).toBeNull();
  });
});

describe("parseCommandPath — write-heredoc patterns (Phase C2)", () => {
  it("recognizes plain heredoc redirection write", () => {
    const cmd = "cat > /home/u/x.js <<'EOF'\nconst a = 1;\nEOF";
    const result = parseCommandPath(cmd);
    expect(result?.kind).toBe("write-heredoc");
    if (result?.kind === "write-heredoc") {
      expect(result.path).toBe("/home/u/x.js");
      expect(result.content).toContain("const a = 1;");
    }
  });

  it("recognizes append-heredoc write (>>) as null (not a full overwrite)", () => {
    const cmd = "cat >> /home/u/x.js <<'EOF'\nmore\nEOF";
    expect(parseCommandPath(cmd)).toBeNull();
  });

  it("recognizes tee write", () => {
    const cmd = "tee /home/u/x.js <<'EOF'\nhello\nEOF";
    const result = parseCommandPath(cmd);
    expect(result?.kind).toBe("write-heredoc");
    if (result?.kind === "write-heredoc") {
      expect(result.path).toBe("/home/u/x.js");
    }
  });
});
