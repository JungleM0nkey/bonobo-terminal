import { describe, it, expect } from "bun:test";
import { osc633, Osc633Parser } from "../../utils/osc633.js";

const OSC = "\x1b]633;";
const ST = "\x07";

describe("osc633 encoders", () => {
  it("A/B/C are bare codes", () => {
    expect(osc633.A()).toBe(`${OSC}A${ST}`);
    expect(osc633.B()).toBe(`${OSC}B${ST}`);
    expect(osc633.C()).toBe(`${OSC}C${ST}`);
  });

  it("D omits exit code when undefined", () => {
    expect(osc633.D()).toBe(`${OSC}D${ST}`);
  });

  it("D includes exit code when provided", () => {
    expect(osc633.D(0)).toBe(`${OSC}D;0${ST}`);
    expect(osc633.D(127)).toBe(`${OSC}D;127${ST}`);
  });

  it("E URL-encodes the command", () => {
    expect(osc633.E("ls -la")).toBe(`${OSC}E;${encodeURIComponent("ls -la")}${ST}`);
  });

  it("E escapes semicolons (would otherwise split params)", () => {
    const frame = osc633.E("a;b");
    expect(frame).toContain("E;a%3Bb");
    expect(frame).not.toContain("E;a;b");
  });

  it("E escapes BEL (would otherwise terminate the OSC)", () => {
    const frame = osc633.E("hi\x07there");
    expect(frame).not.toMatch(/E;hi\x07there/);
    expect(frame.endsWith(ST)).toBe(true);
    expect(frame.indexOf(ST)).toBe(frame.length - 1); // only one ST, at end
  });

  it("P encodes the whole key=value unit (so embedded `=` survives)", () => {
    expect(osc633.P("Cwd", "/home/user")).toBe(
      `${OSC}P;${encodeURIComponent("Cwd=/home/user")}${ST}`,
    );
    // Embedded `=` in the value is preserved through the round-trip.
    const frame = osc633.P("Cwd", "/path?with=eq");
    const p = new Osc633Parser();
    const { frames } = p.feed(frame);
    expect(frames[0]!.params[0]).toBe("Cwd=/path?with=eq");
  });

  it("T emits kind, id, and optional fields with whole-unit encoding", () => {
    expect(osc633.T("tool", "abc")).toBe(`${OSC}T;tool;abc${ST}`);
    const t = osc633.T("tool", "abc", { name: "exec_command", state: "pending" });
    expect(t.startsWith(`${OSC}T;tool;abc;`)).toBe(true);
    expect(t.endsWith(ST)).toBe(true);
    // Round-trip: parser decodes back to the original key=value pairs.
    const p = new Osc633Parser();
    const { frames } = p.feed(t);
    expect(frames[0]!.params).toEqual(["tool", "abc", "name=exec_command", "state=pending"]);
  });
});

describe("Osc633Parser", () => {
  it("parses a single complete frame", () => {
    const p = new Osc633Parser();
    const { frames, stripped } = p.feed(`${OSC}A${ST}hello`);
    expect(frames).toEqual([{ code: "A", params: [] }]);
    expect(stripped).toBe("hello");
  });

  it("parses multiple frames separated by text", () => {
    const p = new Osc633Parser();
    const { frames, stripped } = p.feed(`pre${OSC}A${ST}mid${OSC}D;0${ST}post`);
    expect(frames).toEqual([
      { code: "A", params: [] },
      { code: "D", params: ["0"] },
    ]);
    expect(stripped).toBe("premidpost");
  });

  it("decodes URL-encoded params", () => {
    const p = new Osc633Parser();
    const { frames } = p.feed(osc633.E("ls -la"));
    expect(frames).toEqual([{ code: "E", params: ["ls -la"] }]);
  });

  it("handles split frames across feeds", () => {
    const p = new Osc633Parser();
    const full = `before${osc633.E("git status")}after`;
    const a = full.slice(0, 10); // ends mid-OSC
    const b = full.slice(10);
    const r1 = p.feed(a);
    const r2 = p.feed(b);
    const allFrames = [...r1.frames, ...r2.frames];
    expect(allFrames).toEqual([{ code: "E", params: ["git status"] }]);
    expect(r1.stripped + r2.stripped).toBe("beforeafter");
  });

  it("ignores malformed frames (unknown code)", () => {
    const p = new Osc633Parser();
    const { frames, stripped } = p.feed(`${OSC}X;junk${ST}ok`);
    expect(frames).toEqual([]); // unknown code dropped
    expect(stripped).toBe("ok");
  });

  it("ignores empty body", () => {
    const p = new Osc633Parser();
    const { frames } = p.feed(`${OSC}${ST}`);
    expect(frames).toEqual([]);
  });

  it("reset() clears the partial buffer", () => {
    const p = new Osc633Parser();
    p.feed(`partial${OSC}A`); // no ST — buffered
    p.reset();
    const { frames, stripped } = p.feed(`${ST}clean`);
    expect(frames).toEqual([]); // partial discarded — `\x07clean` parses as plain text
    expect(stripped).toBe(`${ST}clean`);
  });

  it("parses tool annotation with fields", () => {
    const p = new Osc633Parser();
    const { frames } = p.feed(osc633.T("approval", "id-1", { state: "pending" }));
    expect(frames).toEqual([{ code: "T", params: ["approval", "id-1", "state=pending"] }]);
  });
});
