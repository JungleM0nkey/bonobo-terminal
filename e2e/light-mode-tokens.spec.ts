import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Guards the latent regression where 10 settings CSS modules reference
 * `var(--bonobo-color-white)` inside `light-dark()` fallbacks. If that
 * token is not declared by @bonobo/ui, dark mode hides the problem but
 * light mode collapses those surfaces to transparent. Added in 0.7.12.
 *
 * Also asserts --bonobo-color-black (shipped alongside) so the theme
 * surface stays honest if someone trims it later.
 */

const AUTH_TOKEN_PATH = resolve(__dirname, "../server/.auth-token");
const AUTH_STORAGE_KEY = "ta-auth-token";
const SETTINGS_STORAGE_KEY = "bonobo-terminal-settings";

const THEME_INVARIANT_TOKENS = [
  "--bonobo-color-white",
  "--bonobo-color-black",
] as const;

async function seedAuth(page: Page): Promise<void> {
  let token = "";
  try {
    token = readFileSync(AUTH_TOKEN_PATH, "utf8").trim();
  } catch {
    return;
  }
  if (!token) return;
  await page.addInitScript(
    ({ tokenKey, settingsKey, token }) => {
      try {
        localStorage.setItem(tokenKey, token);
        localStorage.setItem(
          settingsKey,
          JSON.stringify({
            state: { model: "", presetLabel: "", authToken: token, hiddenTabs: [] },
            version: 0,
          })
        );
      } catch {
        // noop
      }
    },
    { tokenKey: AUTH_STORAGE_KEY, settingsKey: SETTINGS_STORAGE_KEY, token }
  );
}

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await page.goto("/");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(
    () => document.documentElement.getAttribute("data-theme") !== null,
    undefined,
    { timeout: 10_000 }
  );
});

test.describe("theme-invariant color tokens (0.7.12+)", () => {
  test("--bonobo-color-white and --bonobo-color-black are declared on :root", async ({ page }) => {
    const values = await page.evaluate((names) => {
      const cs = getComputedStyle(document.documentElement);
      return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n).trim()]));
    }, THEME_INVARIANT_TOKENS as unknown as string[]);

    expect(values["--bonobo-color-white"], "--bonobo-color-white missing").not.toBe("");
    expect(values["--bonobo-color-black"], "--bonobo-color-black missing").not.toBe("");
    // Must actually resolve to white/black — not a compat-shim alias that drifts.
    expect(values["--bonobo-color-white"].toLowerCase()).toMatch(/^#f{6}|^#fff$|^rgb\(255,?\s*255,?\s*255\)$/);
    expect(values["--bonobo-color-black"].toLowerCase()).toMatch(/^#0{6}|^#000$|^rgb\(0,?\s*0,?\s*0\)$/);
  });

  test("tokens stay identical under forced light theme (theme-invariant contract)", async ({ page }) => {
    const both = await page.evaluate((names) => {
      const root = document.documentElement;
      const readAll = () => {
        const cs = getComputedStyle(root);
        return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n).trim()]));
      };
      const originalTheme = root.getAttribute("data-theme") ?? "dark";
      const originalClasses = root.className;
      const dark = readAll();
      root.setAttribute("data-theme", "light");
      root.classList.remove("dark");
      root.classList.add("light");
      const light = readAll();
      root.setAttribute("data-theme", originalTheme);
      root.className = originalClasses;
      return { dark, light };
    }, THEME_INVARIANT_TOKENS as unknown as string[]);

    for (const name of THEME_INVARIANT_TOKENS) {
      expect(
        both.light[name],
        `${name} drifted between themes: dark=${both.dark[name]} light=${both.light[name]}`,
      ).toBe(both.dark[name]);
    }
  });
});
