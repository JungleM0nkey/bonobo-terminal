import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const AUTH_TOKEN_PATH = resolve(__dirname, "../server/.auth-token");
const AUTH_STORAGE_KEY = "ta-auth-token";

async function seedAuth(page: Page) {
  const token = readFileSync(AUTH_TOKEN_PATH, "utf8").trim();
  await page.addInitScript(
    ({ k, t }) => {
      try {
        localStorage.setItem(k, t);
        localStorage.setItem(
          "bonobo-terminal-settings",
          JSON.stringify({ state: { authToken: t, username: "" }, version: 0 }),
        );
        // Pre-select the knowledge tab so its panel is mounted/visible.
        localStorage.setItem(
          "bonobo.ui.v1",
          JSON.stringify({ state: { activeRightTab: "knowledge", lastSettingsTab: "local" }, version: 0 }),
        );
      } catch {}
    },
    { k: AUTH_STORAGE_KEY, t: token },
  );
}

test("debug kmap node handle/colorSquare positions", async ({ page }) => {
  await seedAuth(page);
  page.on("console", (msg) => console.log(`[browser:${msg.type()}]`, msg.text()));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);

  // Click Graph tab (label is "Graph", not "Knowledge")
  const tab = page.getByRole("tab", { name: /graph/i }).first();
  if (await tab.count()) {
    await tab.click({ timeout: 5000 }).catch(() => {});
  }
  await page.waitForSelector(".react-flow__node", { timeout: 20000, state: "attached" });
  await page.locator(".react-flow").first().waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(2000);

  const outDir = resolve(__dirname, "../test-results/kmap-debug");
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: `${outDir}/full.png`, fullPage: false });

  // Crop to react-flow viewport
  const flow = page.locator(".react-flow").first();
  await flow.screenshot({ path: `${outDir}/canvas.png` });

  // Probe node geometry: handles, colorSquare, label
  const info = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll(".react-flow__node"));
    return nodes.slice(0, 8).map((n) => {
      const r = n.getBoundingClientRect();
      const handles = Array.from(n.querySelectorAll(".react-flow__handle")).map((h) => {
        const hr = h.getBoundingClientRect();
        return {
          type: h.classList.contains("react-flow__handle-left") ? "left"
              : h.classList.contains("react-flow__handle-right") ? "right"
              : h.classList.contains("react-flow__handle-top") ? "top"
              : h.classList.contains("react-flow__handle-bottom") ? "bottom"
              : "?",
          source: h.classList.contains("source"),
          target: h.classList.contains("target"),
          // position relative to node
          relX: hr.left + hr.width / 2 - r.left,
          relY: hr.top + hr.height / 2 - r.top,
          w: hr.width,
          h: hr.height,
        };
      });
      // colorSquare from KMapNode.module.css uses hashed class — find absolutely-positioned 6x6 elements
      const square = Array.from(n.querySelectorAll("div")).find((el) => {
        const cs = getComputedStyle(el);
        return cs.position === "absolute" && cs.width === "6px" && cs.height === "6px";
      });
      let sq: any = null;
      if (square) {
        const sr = square.getBoundingClientRect();
        sq = {
          relX: sr.left + sr.width / 2 - r.left,
          relY: sr.top + sr.height / 2 - r.top,
          bg: getComputedStyle(square).background,
        };
      }
      const label = n.querySelector("div")?.textContent?.slice(0, 40);
      return { label, w: r.width, h: r.height, handles, colorSquare: sq };
    });
  });
  console.log("KMAP_NODE_INFO\n" + JSON.stringify(info, null, 2));

  // Edge geometry
  const edges = await page.evaluate(() => {
    const es = Array.from(document.querySelectorAll(".react-flow__edge-path"));
    return es.slice(0, 6).map((e) => ({ d: e.getAttribute("d") }));
  });
  console.log("KMAP_EDGES\n" + JSON.stringify(edges, null, 2));

  expect(info.length).toBeGreaterThan(0);
});
