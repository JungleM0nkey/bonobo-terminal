import { describe, it, expect } from "bun:test";
import { detectSite } from "../../../tools/download/siteDetect.js";

describe("detectSite", () => {
  it("detects youtube.com", () => {
    expect(detectSite("https://www.youtube.com/watch?v=XXX")).toBe("youtube");
    expect(detectSite("https://youtube.com/watch?v=XXX")).toBe("youtube");
    expect(detectSite("https://m.youtube.com/watch?v=XXX")).toBe("youtube");
    expect(detectSite("https://music.youtube.com/watch?v=XXX")).toBe("youtube");
  });

  it("detects youtu.be", () => {
    expect(detectSite("https://youtu.be/XXX")).toBe("youtube");
  });

  it("detects deviantart.com and subdomains", () => {
    expect(detectSite("https://www.deviantart.com/artist")).toBe("deviantart");
    expect(detectSite("https://artist.deviantart.com/gallery")).toBe("deviantart");
    expect(detectSite("https://deviantart.com/foo")).toBe("deviantart");
  });

  it("returns null for unknown hosts", () => {
    expect(detectSite("https://example.com/file.mp4")).toBeNull();
    expect(detectSite("https://twitter.com/user")).toBeNull();
  });

  it("returns null for invalid URLs", () => {
    expect(detectSite("not-a-url")).toBeNull();
    expect(detectSite("")).toBeNull();
  });
});
