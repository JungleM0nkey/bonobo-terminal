import { describe, it, expect } from "bun:test";
import { reorderIds, shouldCommitDrag } from "../../projects/useProjectListDnd";

describe("reorderIds", () => {
  it("moves a row downward by inserting one slot above the drop target", () => {
    // Dropping "a" on "c" should land "a" between "b" and "c" (i.e. index 1).
    expect(reorderIds(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "a", "c", "d"]);
  });

  it("moves a row upward by inserting at the drop target's slot", () => {
    expect(reorderIds(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
  });

  it("returns null when source and target are the same row", () => {
    expect(reorderIds(["a", "b", "c"], "b", "b")).toBeNull();
  });

  it("returns null when dragging id is missing", () => {
    expect(reorderIds(["a", "b", "c"], "z", "a")).toBeNull();
  });

  it("returns null when drop target is missing", () => {
    expect(reorderIds(["a", "b", "c"], "a", "z")).toBeNull();
  });

  it("does not mutate the input list", () => {
    const ids = ["a", "b", "c"];
    reorderIds(ids, "a", "c");
    expect(ids).toEqual(["a", "b", "c"]);
  });
});

describe("shouldCommitDrag", () => {
  it("rejects clicks under the 4px threshold in both axes", () => {
    expect(shouldCommitDrag({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(false);
    expect(shouldCommitDrag({ x: 0, y: 0 }, { x: 0, y: 0 })).toBe(false);
  });

  it("commits once the pointer crosses 4px on either axis", () => {
    expect(shouldCommitDrag({ x: 0, y: 0 }, { x: 4, y: 0 })).toBe(true);
    expect(shouldCommitDrag({ x: 0, y: 0 }, { x: 0, y: 4 })).toBe(true);
    expect(shouldCommitDrag({ x: 0, y: 0 }, { x: -4, y: 0 })).toBe(true);
  });
});
