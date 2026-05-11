import { describe, it, expect } from "bun:test";
import { canonicalPath } from "../canonicalPath";

describe("canonicalPath", () => {
  it("returns an empty string for empty input", () => {
    expect(canonicalPath("")).toBe("");
  });

  it("leaves absolute POSIX paths alone", () => {
    expect(canonicalPath("/home/u/app.ts")).toBe("/home/u/app.ts");
  });

  it("collapses repeated separators", () => {
    expect(canonicalPath("/home///u//app.ts")).toBe("/home/u/app.ts");
  });

  it("strips a trailing slash but preserves the root slash", () => {
    expect(canonicalPath("/home/u/")).toBe("/home/u");
    expect(canonicalPath("/")).toBe("/");
  });

  it("resolves a relative path against the project cwd", () => {
    expect(canonicalPath("scripts/build.ts", "/home/u/app")).toBe("/home/u/app/scripts/build.ts");
  });

  it("does not prepend cwd when the input is already absolute", () => {
    expect(canonicalPath("/other/build.ts", "/home/u/app")).toBe("/other/build.ts");
  });

  it("lowercases a Windows-style drive prefix", () => {
    expect(canonicalPath("C:\\Users\\me\\app.ts")).toBe("c:/Users/me/app.ts");
  });

  it("treats a lowercase drive path as absolute", () => {
    expect(canonicalPath("c:/proj/file.ts", "/some/cwd")).toBe("c:/proj/file.ts");
  });

  it("trims surrounding whitespace", () => {
    expect(canonicalPath("  /a/b.ts  ")).toBe("/a/b.ts");
  });
});
