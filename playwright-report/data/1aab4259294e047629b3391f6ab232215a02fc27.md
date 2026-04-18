# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: app.spec.ts >> Chat input interaction >> creates new chat when clicking New Chat
- Location: e2e/app.spec.ts:93:7

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: locator.click: Test timeout of 30000ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'New chat' })
    - locator resolved to <button data-state="closed" aria-label="New chat" class="_root_13eh2_1 _variant-subtle_13eh2_31 _size-sm_13eh2_26 _newBtn_imtob_245">…</button>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is visible, enabled and stable
      - scrolling into view if needed
      - done scrolling
      - <div class="_overlay_4o0m5_1">…</div> intercepts pointer events
    - retrying click action
    - waiting 20ms
    2 × waiting for element to be visible, enabled and stable
      - element is visible, enabled and stable
      - scrolling into view if needed
      - done scrolling
      - <div class="_overlay_4o0m5_1">…</div> intercepts pointer events
    - retrying click action
      - waiting 100ms
    56 × waiting for element to be visible, enabled and stable
       - element is visible, enabled and stable
       - scrolling into view if needed
       - done scrolling
       - <div class="_overlay_4o0m5_1">…</div> intercepts pointer events
     - retrying click action
       - waiting 500ms

```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic [ref=e3]:
    - main [ref=e4]:
      - generic [ref=e5]:
        - generic [ref=e7]:
          - generic [ref=e8]:
            - button "Delete all chats" [disabled] [ref=e10]:
              - img [ref=e11]
            - button "New chat" [ref=e15] [cursor=pointer]:
              - img [ref=e16]
          - generic [ref=e17]:
            - generic:
              - generic:
                - generic: bonobo
                - generic: terminal
            - generic [ref=e23]:
              - generic [ref=e24]:
                - button "No model loaded" [ref=e25] [cursor=pointer]:
                  - generic [ref=e26]: No model loaded
                  - img [ref=e27]
                - generic [ref=e29]:
                  - button "Model settings" [ref=e30] [cursor=pointer]:
                    - img [ref=e31]
                  - button "Start model" [ref=e34] [cursor=pointer]:
                    - img [ref=e35]
              - generic [ref=e37]:
                - button "Attach file" [ref=e38] [cursor=pointer]:
                  - img [ref=e39]
                - generic [ref=e41]: ">_"
                - textbox "Type a message... (/ for commands)" [ref=e43]
                - button "Send message" [disabled] [ref=e44]:
                  - img [ref=e45]
        - separator [ref=e48]
        - generic [ref=e51]:
          - tablist [ref=e52]:
            - generic [ref=e53]:
              - tab "Terminal" [selected] [ref=e54] [cursor=pointer]:
                - img [ref=e56]
                - text: Terminal
              - tab "Graph" [ref=e58] [cursor=pointer]:
                - img [ref=e60]
                - text: Graph
              - tab "Downloads" [ref=e72] [cursor=pointer]:
                - img [ref=e74]
                - text: Downloads
              - tab "Screenshots" [ref=e77] [cursor=pointer]:
                - img [ref=e79]
                - text: Screenshots
              - tab "Benchmarks" [ref=e82] [cursor=pointer]:
                - img [ref=e84]
                - text: Benchmarks
              - tab "KB" [ref=e89] [cursor=pointer]:
                - img [ref=e91]
                - text: KB
              - tab "Projects" [ref=e95] [cursor=pointer]:
                - img [ref=e97]
                - text: Projects
          - tabpanel "Terminal" [ref=e102]:
            - generic [ref=e104]: Terminal will appear here once a conversation starts.
    - contentinfo [ref=e105]:
      - generic [ref=e106]:
        - generic [ref=e107]: 0 tok
        - generic [ref=e108]:
          - button "Record screen" [ref=e109] [cursor=pointer]:
            - img [ref=e110]
          - button "VPN proxy settings" [ref=e114] [cursor=pointer]:
            - img [ref=e115]
          - button "Updates" [ref=e117] [cursor=pointer]:
            - img [ref=e118]
          - button "Settings" [ref=e121] [cursor=pointer]:
            - img [ref=e122]
          - link "Open component library" [ref=e125] [cursor=pointer]:
            - /url: /components
            - img [ref=e126]
  - generic [ref=e131]:
    - generic [ref=e132]:
      - button "Local" [ref=e134] [cursor=pointer]:
        - img [ref=e136]
        - text: Local
        - img [ref=e139]
      - button "Toolbox" [ref=e141] [cursor=pointer]:
        - img [ref=e143]
        - text: Toolbox
      - button "Agents" [ref=e150] [cursor=pointer]:
        - img [ref=e152]
        - text: Agents
      - button "KB" [ref=e159] [cursor=pointer]:
        - img [ref=e161]
        - text: KB
      - button "General" [ref=e165] [cursor=pointer]:
        - img [ref=e167]
        - text: General
    - generic [ref=e170]:
      - generic [ref=e171]:
        - generic [ref=e172]:
          - img [ref=e174]
          - generic [ref=e176]: Appearance
        - generic [ref=e177]:
          - generic [ref=e178]:
            - generic [ref=e180]: Dark mode
            - checkbox [checked] [ref=e183]
          - generic [ref=e186]:
            - generic [ref=e188]: Code word wrap
            - checkbox [ref=e191]
          - generic [ref=e194]:
            - generic [ref=e196]: Terminal theme
            - combobox [ref=e199] [cursor=pointer]:
              - generic [ref=e200]: Default
              - generic:
                - img
          - generic [ref=e201]:
            - generic [ref=e203]: Terminal font size
            - combobox [ref=e206] [cursor=pointer]:
              - generic [ref=e207]: "14"
              - generic:
                - img
      - generic [ref=e208]:
        - generic [ref=e209]:
          - img [ref=e211]
          - generic [ref=e213]: Panel Tabs
        - generic [ref=e214]:
          - generic:
            - generic:
              - generic:
                - generic:
                  - img
                  - text: Terminal
            - generic:
              - generic:
                - checkbox [checked] [disabled]
          - generic [ref=e215]:
            - generic [ref=e218]:
              - img [ref=e219]
              - text: Graph
            - checkbox [checked] [ref=e233]
          - generic [ref=e236]:
            - generic [ref=e239]:
              - img [ref=e240]
              - text: Downloads
            - checkbox [checked] [ref=e245]
          - generic [ref=e248]:
            - generic [ref=e251]:
              - img [ref=e252]
              - text: Screenshots
            - checkbox [checked] [ref=e257]
          - generic [ref=e260]:
            - generic [ref=e263]:
              - img [ref=e264]
              - text: Benchmarks
            - checkbox [checked] [ref=e271]
          - generic [ref=e274]:
            - generic [ref=e277]:
              - img [ref=e278]
              - text: Knowledge Base
            - checkbox [checked] [ref=e284]
          - generic [ref=e287]:
            - generic [ref=e290]:
              - img [ref=e291]
              - text: Projects
            - checkbox [checked] [ref=e297]
      - generic [ref=e300]:
        - generic [ref=e301]:
          - img [ref=e303]
          - generic [ref=e305]: Authentication
        - generic [ref=e308]:
          - generic [ref=e309]:
            - textbox "Bearer token" [ref=e310]
            - button "Show password" [ref=e311] [cursor=pointer]:
              - img [ref=e312]
          - generic [ref=e315]: From server console or .auth-token file
      - generic [ref=e317]:
        - img [ref=e319]
        - generic [ref=e322]: API Keys
      - generic [ref=e325]:
        - generic [ref=e326]:
          - img [ref=e328]
          - generic [ref=e330]: VPN Proxy
        - generic [ref=e333]: Local network and SSH traffic is always direct.
    - generic [ref=e334]:
      - generic [ref=e335]:
        - generic [ref=e336]: "Current:"
        - combobox [disabled] [ref=e338]:
          - generic [ref=e339]: No profile
          - generic:
            - img
      - button "Load" [ref=e340] [cursor=pointer]:
        - img [ref=e342]
        - text: Load
      - button "Save" [ref=e344] [cursor=pointer]:
        - img [ref=e346]
        - text: Save
      - button "Manage profiles" [ref=e350] [cursor=pointer]:
        - img [ref=e351]
```

# Test source

```ts
  1   | import { test, expect } from "@playwright/test";
  2   | 
  3   | test.describe("App loads correctly", () => {
  4   |   test("shows the header and main layout", async ({ page }) => {
  5   |     await page.goto("/");
  6   |     await expect(page.getByText("Bonobo Terminal")).toBeVisible();
  7   |   });
  8   | 
  9   |   test("has chat input area", async ({ page }) => {
  10  |     await page.goto("/");
  11  |     await expect(
  12  |       page.getByPlaceholder("Message... (Enter to send, Shift+Enter for new line)")
  13  |     ).toBeVisible();
  14  |   });
  15  | 
  16  |   test("has settings button", async ({ page }) => {
  17  |     await page.goto("/");
  18  |     await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  19  |   });
  20  | 
  21  |   test("has new chat button", async ({ page }) => {
  22  |     await page.goto("/");
  23  |     await expect(page.getByRole("button", { name: "New chat" })).toBeVisible();
  24  |   });
  25  | 
  26  |   test("has chats sidebar button", async ({ page }) => {
  27  |     await page.goto("/");
  28  |     await expect(page.getByRole("button", { name: "Chats" })).toBeVisible();
  29  |   });
  30  | 
  31  |   test("has send button (disabled when empty)", async ({ page }) => {
  32  |     await page.goto("/");
  33  |     const sendBtn = page.getByRole("button", { name: "Send message" });
  34  |     await expect(sendBtn).toBeVisible();
  35  |     await expect(sendBtn).toBeDisabled();
  36  |   });
  37  | 
  38  |   test("has file attach button", async ({ page }) => {
  39  |     await page.goto("/");
  40  |     await expect(page.getByRole("button", { name: "Attach file" })).toBeVisible();
  41  |   });
  42  | });
  43  | 
  44  | test.describe("Settings drawer", () => {
  45  |   test("opens when clicking Settings button", async ({ page }) => {
  46  |     await page.goto("/");
  47  |     await page.getByRole("button", { name: "Settings" }).click();
  48  |     // Settings drawer should open — look for LLM-related content
  49  |     await expect(page.getByText("ik_llama.cpp")).toBeVisible({ timeout: 3000 });
  50  |   });
  51  | 
  52  |   test("closes settings drawer", async ({ page }) => {
  53  |     await page.goto("/");
  54  |     await page.getByRole("button", { name: "Settings" }).click();
  55  |     await expect(page.getByText("ik_llama.cpp")).toBeVisible({ timeout: 3000 });
  56  |     // Close via clicking overlay or X button
  57  |     await page.keyboard.press("Escape");
  58  |     await expect(page.getByText("ik_llama.cpp")).not.toBeVisible({ timeout: 3000 });
  59  |   });
  60  | });
  61  | 
  62  | test.describe("Chat sidebar", () => {
  63  |   test("opens chats sidebar", async ({ page }) => {
  64  |     await page.goto("/");
  65  |     await page.getByRole("button", { name: "Chats" }).click();
  66  |     // Drawer title "Chats" should be visible
  67  |     await expect(page.getByRole("heading", { name: "Chats" })).toBeVisible({
  68  |       timeout: 3000,
  69  |     });
  70  |   });
  71  | });
  72  | 
  73  | test.describe("Chat input interaction", () => {
  74  |   test("enables send button when text is typed", async ({ page }) => {
  75  |     await page.goto("/");
  76  |     const input = page.getByPlaceholder(
  77  |       "Message... (Enter to send, Shift+Enter for new line)"
  78  |     );
  79  |     await input.fill("Hello world");
  80  |     const sendBtn = page.getByRole("button", { name: "Send message" });
  81  |     await expect(sendBtn).toBeEnabled();
  82  |   });
  83  | 
  84  |   test("shows character count when typing", async ({ page }) => {
  85  |     await page.goto("/");
  86  |     const input = page.getByPlaceholder(
  87  |       "Message... (Enter to send, Shift+Enter for new line)"
  88  |     );
  89  |     await input.fill("Hello world");
  90  |     await expect(page.getByText("11 chars")).toBeVisible();
  91  |   });
  92  | 
  93  |   test("creates new chat when clicking New Chat", async ({ page }) => {
  94  |     await page.goto("/");
> 95  |     await page.getByRole("button", { name: "New chat" }).click();
      |                                                          ^ Error: locator.click: Test timeout of 30000ms exceeded.
  96  |     // Input should be available and empty
  97  |     const input = page.getByPlaceholder(
  98  |       "Message... (Enter to send, Shift+Enter for new line)"
  99  |     );
  100 |     await expect(input).toBeVisible();
  101 |     await expect(input).toHaveValue("");
  102 |   });
  103 | });
  104 | 
```