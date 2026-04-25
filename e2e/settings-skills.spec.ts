import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const AUTH_TOKEN_PATH = resolve(__dirname, "../server/.auth-token");
const AUTH_STORAGE_KEY = "ta-auth-token";
const SETTINGS_STORAGE_KEY = "bonobo-terminal-settings";

async function seedAuth(page: Page): Promise<void> {
  let token = "";
  try {
    token = readFileSync(AUTH_TOKEN_PATH, "utf8").trim();
  } catch {
    // token not generated yet — continue without auth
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

async function openSkillsTab(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  // Wait for React to mount (theme attribute is added by BonoboProvider)
  await page.waitForFunction(
    () => document.documentElement.getAttribute("data-theme") !== null,
    undefined,
    { timeout: 10_000 }
  );

  // The Settings drawer may auto-open (e.g. auth-required event fires on page load).
  // Detect whether the drawer backdrop overlay is already covering the page.
  // If any element with an _overlay class intercepts clicks, the drawer is open.
  const overlayPresent = await page
    .locator('[class*="_overlay"]')
    .first()
    .isVisible()
    .catch(() => false);

  if (!overlayPresent) {
    // Drawer is closed — open it via the Settings button (exact match avoids ambiguity
    // with "Model settings" and "VPN proxy settings" buttons)
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    // Wait for the drawer to open
    await page.locator('[class*="_overlay"]').first().waitFor({ state: "visible", timeout: 5_000 });
  }

  // Click the Skills tab within the open drawer
  await page.getByRole("button", { name: "Skills" }).click();
}

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await page.goto("/");
  await openSkillsTab(page);
});

test.describe("Settings → Skills tab", () => {
  test("tab mounts with imported and available panels", async ({ page }) => {
    // Either the loaded panels or the empty-state message must be visible
    await expect(
      page.getByText(/Imported \(|Available to import \(|No skills imported yet/i)
    ).toBeVisible({ timeout: 8_000 });
  });

  test("Rescan button is present and triggers a reload", async ({ page }) => {
    // Wait for the tab to finish loading first
    await expect(
      page.getByText(/Imported \(|Available to import \(/i)
    ).toBeVisible({ timeout: 8_000 });

    // Rescan button should be visible
    const rescanBtn = page.getByRole("button", { name: /Rescan/i });
    await expect(rescanBtn).toBeVisible();

    // Click it — panels should still be rendered after the reload completes
    await rescanBtn.click();
    await expect(
      page.getByText(/Imported \(|Available to import \(/i)
    ).toBeVisible({ timeout: 8_000 });
  });

  test("mock 500 from /api/skills shows error state", async ({ page }) => {
    await page.route("/api/skills", (route) => {
      route.fulfill({ status: 500, body: "Internal Server Error" });
    });

    // Reload so the mocked route is hit on initial fetch
    await page.reload();
    await openSkillsTab(page);

    // SkillsTab renders "Error: <message>" when the API call throws
    await expect(page.getByText(/Error:/i)).toBeVisible({ timeout: 8_000 });
  });
});
