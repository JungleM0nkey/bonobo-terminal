import { test, expect } from "@playwright/test";

test.describe("App loads correctly", () => {
  test("shows the header and main layout", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Bonobo Terminal")).toBeVisible();
  });

  test("has chat input area", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByPlaceholder("Message... (Enter to send, Shift+Enter for new line)")
    ).toBeVisible();
  });

  test("has settings button", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  });

  test("has new chat button", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New chat" })).toBeVisible();
  });

  test("has chats sidebar button", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Chats" })).toBeVisible();
  });

  test("has send button (disabled when empty)", async ({ page }) => {
    await page.goto("/");
    const sendBtn = page.getByRole("button", { name: "Send message" });
    await expect(sendBtn).toBeVisible();
    await expect(sendBtn).toBeDisabled();
  });

  test("has file attach button", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Attach file" })).toBeVisible();
  });
});

test.describe("Settings drawer", () => {
  test("opens when clicking Settings button", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Settings" }).click();
    // Settings drawer should open — look for LLM-related content
    await expect(page.getByText("ik_llama.cpp")).toBeVisible({ timeout: 3000 });
  });

  test("closes settings drawer", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByText("ik_llama.cpp")).toBeVisible({ timeout: 3000 });
    // Close via clicking overlay or X button
    await page.keyboard.press("Escape");
    await expect(page.getByText("ik_llama.cpp")).not.toBeVisible({ timeout: 3000 });
  });
});

test.describe("Chat sidebar", () => {
  test("opens chats sidebar", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Chats" }).click();
    // Drawer title "Chats" should be visible
    await expect(page.getByRole("heading", { name: "Chats" })).toBeVisible({
      timeout: 3000,
    });
  });
});

test.describe("Chat input interaction", () => {
  test("enables send button when text is typed", async ({ page }) => {
    await page.goto("/");
    const input = page.getByPlaceholder(
      "Message... (Enter to send, Shift+Enter for new line)"
    );
    await input.fill("Hello world");
    const sendBtn = page.getByRole("button", { name: "Send message" });
    await expect(sendBtn).toBeEnabled();
  });

  test("shows character count when typing", async ({ page }) => {
    await page.goto("/");
    const input = page.getByPlaceholder(
      "Message... (Enter to send, Shift+Enter for new line)"
    );
    await input.fill("Hello world");
    await expect(page.getByText("11 chars")).toBeVisible();
  });

  test("creates new chat when clicking New Chat", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "New chat" }).click();
    // Input should be available and empty
    const input = page.getByPlaceholder(
      "Message... (Enter to send, Shift+Enter for new line)"
    );
    await expect(input).toBeVisible();
    await expect(input).toHaveValue("");
  });
});
