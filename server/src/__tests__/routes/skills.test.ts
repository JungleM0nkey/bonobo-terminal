import { describe, it } from "bun:test";

describe("/api/skills (contract smoke — full coverage via .live.ts)", () => {
  it.todo("subsystem unavailable → 503 on all endpoints", () => {});
  it.todo("import with missing id → 400", () => {});
  it.todo("import for unknown id → 404", () => {});
  it.todo("import triggering sanitizer → 409 with flags", () => {});
  it.todo("patch for non-imported id → 404", () => {});
});
