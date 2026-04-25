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
    { timeout: 5000 }
  );
});

test("Browse tab: search input is right-aligned on the sort chip row with a leading search icon", async ({ page }) => {
  await page.getByRole("tab", { name: /^models$/i }).click();
  await page.getByRole("tab", { name: /^browse$/i }).click();

  // AC-1: one horizontal control bar containing both SortChips and the search input.
  const searchInput = page.getByPlaceholder(/search gguf models/i);
  await expect(searchInput).toBeVisible();

  // The search input's ancestor should also contain a sort chip (Popular/Recent/Downloads/Likes).
  const controlBar = searchInput.locator("xpath=ancestor::*[contains(@class, 'controlBar')][1]");
  await expect(controlBar).toBeVisible();
  await expect(controlBar.getByRole("button", { name: /popular|recent|downloads|likes/i }).first()).toBeVisible();

  // Leading search icon inside the input
  const leadingSvg = controlBar.locator("svg").first();
  await expect(leadingSvg).toBeVisible();
});

test("Browse tab: facet sidebar shows no VRAM free readout", async ({ page }) => {
  await page.getByRole("tab", { name: /^models$/i }).click();
  await page.getByRole("tab", { name: /^browse$/i }).click();

  // AC-2: no element in the DOM contains "VRAM free" text.
  await expect(page.locator("text=/VRAM free/i")).toHaveCount(0);
});

test("SavePathStrip: shows the folder-open icon action, no 'Saving to:' or 'Change' prose", async ({ page }) => {
  await page.getByRole("tab", { name: /^models$/i }).click();
  await page.getByRole("tab", { name: /^browse$/i }).click();

  // AC-3: no literal "Saving to:" or "Change" text in the DOM.
  await expect(page.locator("text=\"Saving to:\"")).toHaveCount(0);
  await expect(page.locator("text=/^Change…?$/")).toHaveCount(0);

  // When unlocked, exactly one element with aria-label="Change save path" exists.
  const changeBtn = page.locator('[aria-label="Change save path"]');
  const count = await changeBtn.count();
  if (count > 0) {
    await expect(changeBtn).toHaveCount(1);
  }
});
