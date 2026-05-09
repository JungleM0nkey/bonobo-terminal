import { describe, it, expect } from "bun:test";
import { encodeKey, encodePaste } from "../keyboard.js";

/** Minimal stub matching the KeyboardEvent surface encodeKey reads. */
function k(opts: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    ...opts,
  } as KeyboardEvent;
}

describe("encodeKey — pure modifiers", () => {
  it("returns null for bare modifier presses", () => {
    expect(encodeKey(k({ key: "Shift" }), { applicationCursorKeys: false })).toBeNull();
    expect(encodeKey(k({ key: "Control" }), { applicationCursorKeys: false })).toBeNull();
    expect(encodeKey(k({ key: "Alt" }), { applicationCursorKeys: false })).toBeNull();
    expect(encodeKey(k({ key: "Meta" }), { applicationCursorKeys: false })).toBeNull();
  });

  it("returns null when metaKey is held (cmd-shortcuts pass through)", () => {
    expect(encodeKey(k({ key: "c", metaKey: true }), { applicationCursorKeys: false })).toBeNull();
  });
});

describe("encodeKey — arrows and DECCKM", () => {
  it("plain arrows in cursor (default) mode use CSI", () => {
    expect(encodeKey(k({ key: "ArrowUp" }), { applicationCursorKeys: false })).toBe("\x1b[A");
    expect(encodeKey(k({ key: "ArrowDown" }), { applicationCursorKeys: false })).toBe("\x1b[B");
    expect(encodeKey(k({ key: "ArrowRight" }), { applicationCursorKeys: false })).toBe("\x1b[C");
    expect(encodeKey(k({ key: "ArrowLeft" }), { applicationCursorKeys: false })).toBe("\x1b[D");
  });

  it("DECCKM (application mode) uses SS3 form", () => {
    expect(encodeKey(k({ key: "ArrowUp" }), { applicationCursorKeys: true })).toBe("\x1bOA");
    expect(encodeKey(k({ key: "ArrowDown" }), { applicationCursorKeys: true })).toBe("\x1bOB");
    expect(encodeKey(k({ key: "ArrowRight" }), { applicationCursorKeys: true })).toBe("\x1bOC");
    expect(encodeKey(k({ key: "ArrowLeft" }), { applicationCursorKeys: true })).toBe("\x1bOD");
  });

  it("Shift-arrow gets modifier param 2", () => {
    expect(
      encodeKey(k({ key: "ArrowUp", shiftKey: true }), { applicationCursorKeys: false }),
    ).toBe("\x1b[1;2A");
  });

  it("Ctrl-arrow gets modifier param 5", () => {
    expect(
      encodeKey(k({ key: "ArrowRight", ctrlKey: true }), { applicationCursorKeys: false }),
    ).toBe("\x1b[1;5C");
  });
});

describe("encodeKey — special keys", () => {
  it("Enter → CR", () => {
    expect(encodeKey(k({ key: "Enter" }), { applicationCursorKeys: false })).toBe("\r");
  });

  it("Backspace → DEL (0x7f)", () => {
    expect(encodeKey(k({ key: "Backspace" }), { applicationCursorKeys: false })).toBe("\x7f");
  });

  it("Tab → \\t", () => {
    expect(encodeKey(k({ key: "Tab" }), { applicationCursorKeys: false })).toBe("\t");
  });

  it("Escape → ESC", () => {
    expect(encodeKey(k({ key: "Escape" }), { applicationCursorKeys: false })).toBe("\x1b");
  });

  it("Home / End / Delete / PageUp / PageDown map to canonical CSI", () => {
    expect(encodeKey(k({ key: "Home" }), { applicationCursorKeys: false })).toBe("\x1b[H");
    expect(encodeKey(k({ key: "End" }), { applicationCursorKeys: false })).toBe("\x1b[F");
    expect(encodeKey(k({ key: "Delete" }), { applicationCursorKeys: false })).toBe("\x1b[3~");
    expect(encodeKey(k({ key: "PageUp" }), { applicationCursorKeys: false })).toBe("\x1b[5~");
    expect(encodeKey(k({ key: "PageDown" }), { applicationCursorKeys: false })).toBe("\x1b[6~");
  });
});

describe("encodeKey — F-keys", () => {
  it("F1..F4 use SS3 form", () => {
    expect(encodeKey(k({ key: "F1" }), { applicationCursorKeys: false })).toBe("\x1bOP");
    expect(encodeKey(k({ key: "F2" }), { applicationCursorKeys: false })).toBe("\x1bOQ");
    expect(encodeKey(k({ key: "F3" }), { applicationCursorKeys: false })).toBe("\x1bOR");
    expect(encodeKey(k({ key: "F4" }), { applicationCursorKeys: false })).toBe("\x1bOS");
  });

  it("F5..F12 use CSI tilde form", () => {
    expect(encodeKey(k({ key: "F5" }), { applicationCursorKeys: false })).toBe("\x1b[15~");
    expect(encodeKey(k({ key: "F12" }), { applicationCursorKeys: false })).toBe("\x1b[24~");
  });
});

describe("encodeKey — printable + Ctrl combos", () => {
  it("plain printable char passes through", () => {
    expect(encodeKey(k({ key: "a" }), { applicationCursorKeys: false })).toBe("a");
    expect(encodeKey(k({ key: "Z" }), { applicationCursorKeys: false })).toBe("Z");
    expect(encodeKey(k({ key: "/" }), { applicationCursorKeys: false })).toBe("/");
  });

  it("Ctrl-a maps to C0 0x01", () => {
    expect(encodeKey(k({ key: "a", ctrlKey: true }), { applicationCursorKeys: false })).toBe(
      "\x01",
    );
  });

  it("Ctrl-c maps to C0 0x03 (interrupt)", () => {
    expect(encodeKey(k({ key: "c", ctrlKey: true }), { applicationCursorKeys: false })).toBe(
      "\x03",
    );
  });

  it("Ctrl-z maps to C0 0x1a (suspend)", () => {
    expect(encodeKey(k({ key: "z", ctrlKey: true }), { applicationCursorKeys: false })).toBe(
      "\x1a",
    );
  });

  it("Alt-letter prepends ESC", () => {
    const out = encodeKey(k({ key: "a", altKey: true }), { applicationCursorKeys: false });
    expect(out).toBe("\x1ba");
  });
});

describe("encodePaste", () => {
  it("wraps text in bracketed-paste markers when mode is on", () => {
    expect(encodePaste("hello world", true)).toBe("\x1b[200~hello world\x1b[201~");
  });

  it("returns raw text when bracketed mode is OFF", () => {
    expect(encodePaste("hello world", false)).toBe("hello world");
  });

  it("preserves multi-line text inside the wrapping", () => {
    expect(encodePaste("line1\nline2", true)).toBe("\x1b[200~line1\nline2\x1b[201~");
  });
});
