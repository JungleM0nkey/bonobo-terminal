import { describe, it, expect, beforeEach } from "bun:test";
import { OSC133Parser } from "./osc133Parser.js";

const A = "\x1b]133;A\x07";
const B = "\x1b]133;B\x07";
const C = "\x1b]133;C\x07";
const D = (code: number) => `\x1b]133;D;${code}\x07`;

describe("OSC133Parser", () => {
  let parser: OSC133Parser;

  beforeEach(() => {
    parser = new OSC133Parser();
  });

  it("parses a complete command block", () => {
    const data = `${A}user@host:~$ ${B}ls${C}file1.txt\nfile2.txt${D(0)}`;
    const blocks = parser.feed(data);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].command).toBe("ls");
    expect(blocks[0].output).toBe("file1.txt\nfile2.txt");
    expect(blocks[0].exitCode).toBe(0);
  });

  it("handles multiple command blocks", () => {
    const data =
      `${A}$ ${B}echo hello${C}hello${D(0)}` +
      `${A}$ ${B}false${C}${D(1)}`;
    const blocks = parser.feed(data);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].command).toBe("echo hello");
    expect(blocks[0].exitCode).toBe(0);
    expect(blocks[1].command).toBe("false");
    expect(blocks[1].exitCode).toBe(1);
  });

  it("handles data split across multiple feed calls", () => {
    parser.feed(`${A}$ ${B}pwd`);
    const blocks = parser.feed(`${C}/home/user${D(0)}`);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].command).toBe("pwd");
    expect(blocks[0].output).toBe("/home/user");
  });

  it("returns empty for data without OSC 133 markers", () => {
    const blocks = parser.feed("regular terminal output\nno markers here\n");
    expect(blocks).toHaveLength(0);
  });

  it("tracks isActive state", () => {
    expect(parser.isActive).toBe(false);
    parser.feed(`${A}$ ${B}ls${C}output${D(0)}`);
    expect(parser.isActive).toBe(true);
  });

  it("getCommandBlocks returns last N blocks", () => {
    parser.feed(`${A}$ ${B}cmd1${C}out1${D(0)}`);
    parser.feed(`${A}$ ${B}cmd2${C}out2${D(0)}`);
    parser.feed(`${A}$ ${B}cmd3${C}out3${D(0)}`);

    const last2 = parser.getCommandBlocks(2);
    expect(last2).toHaveLength(2);
    expect(last2[0].command).toBe("cmd2");
    expect(last2[1].command).toBe("cmd3");
  });
});
