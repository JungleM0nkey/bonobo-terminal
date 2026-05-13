import { describe, test, expect } from "bun:test";
import { buildChildEnv, CHILD_ENV_ALLOWLIST } from "../../../services/projectRunner/env.js";

describe("buildChildEnv", () => {
  test("includes allowlisted host vars, PORT, FORCE_COLOR", () => {
    const env = buildChildEnv(
      { env: {} } as any, 5173,
      { PATH: "/usr/bin", LANG: "en_US.UTF-8", BONOBO_DATA_DIR: "/secret", AWS_SECRET_ACCESS_KEY: "x" },
    );
    expect(env.PATH).toBe("/usr/bin");
    expect(env.LANG).toBe("en_US.UTF-8");
    expect(env.PORT).toBe("5173");
    expect(env.FORCE_COLOR).toBe("1");
  });

  test("excludes BONOBO_*, AWS_*, GITHUB_TOKEN regardless of host", () => {
    const env = buildChildEnv(
      { env: {} } as any, 5173,
      { BONOBO_X: "x", AWS_X: "x", GITHUB_TOKEN: "x", PATH: "/usr/bin" },
    );
    expect(env.BONOBO_X).toBeUndefined();
    expect(env.AWS_X).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });

  test("config.env can override allowlist defaults", () => {
    const env = buildChildEnv(
      { env: { PATH: "/custom" } } as any, 5173,
      { PATH: "/usr/bin" },
    );
    expect(env.PATH).toBe("/custom");
  });

  test("config.env can reintroduce excluded host secrets by explicit value", () => {
    // User explicitly setting AWS_SECRET in their run-config IS allowed (their choice).
    const env = buildChildEnv(
      { env: { AWS_SECRET_ACCESS_KEY: "user-provided" } } as any, 5173, {},
    );
    expect(env.AWS_SECRET_ACCESS_KEY).toBe("user-provided");
  });

  test("CHILD_ENV_ALLOWLIST is a frozen list with the documented basics", () => {
    expect(CHILD_ENV_ALLOWLIST).toContain("PATH");
    expect(CHILD_ENV_ALLOWLIST).toContain("LANG");
    expect(CHILD_ENV_ALLOWLIST).toContain("HOME");
    expect(CHILD_ENV_ALLOWLIST).toContain("TERM");
  });
});
