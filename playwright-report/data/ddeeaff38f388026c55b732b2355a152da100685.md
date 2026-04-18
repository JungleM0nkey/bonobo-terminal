# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: dark-mode.spec.ts >> settings drawer stability >> settings drawer + SettingSection toggle produce no hydration or nested-button warnings
- Location: e2e/dark-mode.spec.ts:257:7

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText('ik_llama.cpp')
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" with timeout 5000ms
  - waiting for getByText('ik_llama.cpp')

```

# Page snapshot

```yaml
- generic [ref=e1]:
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
                - button "Qwen3.5-9B Q8_0 — stopped" [ref=e25] [cursor=pointer]:
                  - generic [ref=e26]: Qwen3.5-9B Q8_0 — stopped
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
        - generic [ref=e107]: smart-ctx
        - generic [ref=e109]: 0 tok
        - generic [ref=e110]: 0/32,768 ctx
        - generic [ref=e111]: 6.9/16G
        - generic [ref=e114]:
          - button "Record screen" [ref=e115] [cursor=pointer]:
            - img [ref=e116]
          - button "VPN proxy settings" [ref=e120] [cursor=pointer]:
            - img [ref=e121]
          - button "Updates" [ref=e123] [cursor=pointer]:
            - img [ref=e124]
          - button "Settings" [active] [ref=e127] [cursor=pointer]:
            - img [ref=e128]
          - link "Open component library" [ref=e131] [cursor=pointer]:
            - /url: /components
            - img [ref=e132]
  - generic [ref=e137]:
    - generic [ref=e138]:
      - button "Local" [ref=e140] [cursor=pointer]:
        - img [ref=e142]
        - text: Local
        - img [ref=e145]
      - button "Toolbox" [ref=e147] [cursor=pointer]:
        - img [ref=e149]
        - text: Toolbox
      - button "Agents" [ref=e156] [cursor=pointer]:
        - img [ref=e158]
        - text: Agents
      - button "KB" [ref=e165] [cursor=pointer]:
        - img [ref=e167]
        - text: KB
      - button "General" [ref=e171] [cursor=pointer]:
        - img [ref=e173]
        - text: General
    - generic [ref=e177]:
      - generic [ref=e178] [cursor=pointer]:
        - img [ref=e180]
        - generic [ref=e182]: Search HuggingFace Models
        - img [ref=e183]
      - generic [ref=e185]:
        - generic [ref=e186]:
          - text: stopped
          - generic [ref=e188]: :8080
          - button "7 more" [ref=e189] [cursor=pointer]:
            - text: 7 more
            - img [ref=e190]
        - button "Qwen3.5-9B Q8_0 8.9 GB 72 t/s 32K Highest quality 9B quantisation. Default choice for agentic work and tool use." [ref=e192] [cursor=pointer]:
          - generic [ref=e193]:
            - generic [ref=e194]:
              - generic [ref=e195]:
                - generic [ref=e196]: Qwen3.5-9B Q8_0
                - generic [ref=e197]: 8.9 GB
              - generic [ref=e198]:
                - generic [ref=e199]: 72 t/s
                - generic [ref=e200]: 32K
            - generic [ref=e201]: Highest quality 9B quantisation. Default choice for agentic work and tool use.
            - generic [ref=e202]:
              - img [ref=e204]
              - img [ref=e208]
              - img [ref=e211]
        - generic [ref=e218]:
          - generic [ref=e219]: VRAM 6.9/16G
          - generic [ref=e220]: RAM 35/90G
          - button "Start model" [ref=e222] [cursor=pointer]:
            - img [ref=e223]
            - text: Start
        - generic:
          - generic:
            - button "Qwen3.5-9B Q4_K_M 5.3 GB 120 t/s 40K Fastest local model. Best for quick tasks, drafting, and real-time interaction." [ref=e226] [cursor=pointer]:
              - generic [ref=e227]:
                - generic [ref=e228]:
                  - generic [ref=e229]:
                    - generic [ref=e230]: Qwen3.5-9B Q4_K_M
                    - generic [ref=e231]: 5.3 GB
                  - generic [ref=e232]:
                    - generic [ref=e233]: 120 t/s
                    - generic [ref=e234]: 40K
                - generic [ref=e235]: Fastest local model. Best for quick tasks, drafting, and real-time interaction.
                - generic [ref=e236]:
                  - img [ref=e238]
                  - img [ref=e242]
                  - img [ref=e245]
            - button "Qwen3.5-9B Q6_K 6.9 GB 99 t/s 32K Balanced quality and speed. Good all-rounder for coding, reasoning, and vision." [ref=e249] [cursor=pointer]:
              - generic [ref=e250]:
                - generic [ref=e251]:
                  - generic [ref=e252]:
                    - generic [ref=e253]: Qwen3.5-9B Q6_K
                    - generic [ref=e254]: 6.9 GB
                  - generic [ref=e255]:
                    - generic [ref=e256]: 99 t/s
                    - generic [ref=e257]: 32K
                - generic [ref=e258]: Balanced quality and speed. Good all-rounder for coding, reasoning, and vision.
                - generic [ref=e259]:
                  - img [ref=e261]
                  - img [ref=e265]
                  - img [ref=e268]
            - button "Qwen3.5-9B Uncensored Q8_0 8.9 GB 32K Zero-refusal variant. Same quality as Q8, no content filtering." [ref=e272] [cursor=pointer]:
              - generic [ref=e273]:
                - generic [ref=e274]:
                  - generic [ref=e275]:
                    - generic [ref=e276]: Qwen3.5-9B Uncensored Q8_0
                    - generic [ref=e277]: 8.9 GB
                  - generic [ref=e279]: 32K
                - generic [ref=e280]: Zero-refusal variant. Same quality as Q8, no content filtering.
                - generic [ref=e281]:
                  - img [ref=e283]
                  - img [ref=e287]
                  - img [ref=e290]
            - button "Qwen3.5-35B-A3B MoE Q3_K_S 14.2 GB 47 t/s 32K 35B mixture-of-experts, 3B active. Smarter reasoning and tool use than 9B models." [ref=e294] [cursor=pointer]:
              - generic [ref=e295]:
                - generic [ref=e296]:
                  - generic [ref=e297]:
                    - generic [ref=e298]: Qwen3.5-35B-A3B MoE Q3_K_S
                    - generic [ref=e299]: 14.2 GB
                  - generic [ref=e300]:
                    - generic [ref=e301]: 47 t/s
                    - generic [ref=e302]: 32K
                - generic [ref=e303]: 35B mixture-of-experts, 3B active. Smarter reasoning and tool use than 9B models.
                - generic [ref=e304]:
                  - img [ref=e306]
                  - img [ref=e310]
                  - img [ref=e313]
            - button "Qwen3.5-35B-A3B MoE Q4_K_M 20.5 GB 25 t/s 32K Higher-fidelity MoE quantisation. Best local quality for complex multi-step tasks." [ref=e318] [cursor=pointer]:
              - generic [ref=e319]:
                - generic [ref=e320]:
                  - generic [ref=e321]:
                    - generic [ref=e322]: Qwen3.5-35B-A3B MoE Q4_K_M
                    - generic [ref=e323]: 20.5 GB
                  - generic [ref=e324]:
                    - generic [ref=e325]: 25 t/s
                    - generic [ref=e326]: 32K
                - generic [ref=e327]: Higher-fidelity MoE quantisation. Best local quality for complex multi-step tasks.
                - generic [ref=e328]:
                  - img [ref=e330]
                  - img [ref=e334]
                  - img [ref=e337]
            - button "Foundation-Sec-8B Reasoning Q8_0 8.0 GB 32K Cisco's 8B security model, abliterated. Zero refusals for pentest and red team work." [ref=e342] [cursor=pointer]:
              - generic [ref=e343]:
                - generic [ref=e344]:
                  - generic [ref=e345]:
                    - generic [ref=e346]: Foundation-Sec-8B Reasoning Q8_0
                    - generic [ref=e347]: 8.0 GB
                  - generic [ref=e349]: 32K
                - generic [ref=e350]: Cisco's 8B security model, abliterated. Zero refusals for pentest and red team work.
                - img [ref=e353]
            - button "OmniCoder-9B Q8_0 8.9 GB 64K Code-specialised agent trained on 425K trajectories. Strong at file editing and CLI." [ref=e358] [cursor=pointer]:
              - generic [ref=e359]:
                - generic [ref=e360]:
                  - generic [ref=e361]:
                    - generic [ref=e362]: OmniCoder-9B Q8_0
                    - generic [ref=e363]: 8.9 GB
                  - generic [ref=e365]: 64K
                - generic [ref=e366]: Code-specialised agent trained on 425K trajectories. Strong at file editing and CLI.
                - generic [ref=e367]:
                  - img [ref=e369]
                  - img [ref=e373]
                  - img [ref=e377]
                  - img [ref=e380]
      - generic [ref=e384]:
        - button "Tuning Parameters" [ref=e385] [cursor=pointer]:
          - generic [ref=e386]: Tuning Parameters
          - img [ref=e387]
        - generic [ref=e391]:
          - generic [ref=e392]: GPU / Offloading
          - generic [ref=e393]:
            - generic [ref=e394]:
              - generic [ref=e395]: Auto-fit VRAM
              - generic [ref=e396]: Probe free GPU memory and place tensors optimally. Overrides GPU layers.
            - checkbox [checked] [ref=e398]
          - generic [ref=e401]:
            - generic [ref=e402]:
              - generic [ref=e403]: Fit margin
              - generic [ref=e404]: VRAM safety margin for KV cache growth during auto-placement.
            - combobox [ref=e406] [cursor=pointer]:
              - generic [ref=e407]: "512"
              - generic:
                - img
          - generic [ref=e408]: Context / Memory
          - generic [ref=e409]:
            - generic [ref=e410]:
              - generic [ref=e411]: Context size
              - generic [ref=e412]: Context window in tokens. Larger = more memory per slot.
            - combobox [ref=e414] [cursor=pointer]:
              - generic [ref=e415]: "32768"
              - generic:
                - img
          - generic [ref=e416]:
            - generic [ref=e417]:
              - generic [ref=e418]: Batch size
              - generic [ref=e419]: Prompt processing batch. Larger = faster prefill, more VRAM.
            - combobox [ref=e421] [cursor=pointer]:
              - generic [ref=e422]: default
              - generic:
                - img
          - generic [ref=e423]:
            - generic [ref=e424]:
              - generic [ref=e425]: Micro-batch
              - generic [ref=e426]: Physical batch size, must be <= batch. Reduces peak GPU during prefill.
            - combobox [ref=e428] [cursor=pointer]:
              - generic [ref=e429]: default
              - generic:
                - img
          - generic [ref=e430]:
            - generic [ref=e431]:
              - generic [ref=e432]: KV cache K
              - generic [ref=e433]: Key quantization. Lower = less VRAM, slight quality trade-off.
            - combobox [ref=e435] [cursor=pointer]:
              - generic [ref=e436]: q8_0
              - generic:
                - img
          - generic [ref=e437]:
            - generic [ref=e438]:
              - generic [ref=e439]: KV cache V
              - generic [ref=e440]: Value quantization. Usually same as K.
            - combobox [ref=e442] [cursor=pointer]:
              - generic [ref=e443]: q8_0
              - generic:
                - img
          - generic [ref=e444]:
            - generic [ref=e445]:
              - generic [ref=e446]: Prompt cache
              - generic [ref=e447]: Host-memory KV cache for instant prefix reuse.
            - combobox [ref=e449] [cursor=pointer]:
              - generic [ref=e450]: "16384"
              - generic:
                - img
          - generic [ref=e451]: Performance
          - generic [ref=e452]:
            - generic [ref=e453]:
              - generic [ref=e454]: CPU threads
              - generic [ref=e455]: Threads for generation. Auto-detected if unset.
            - combobox [ref=e457] [cursor=pointer]:
              - generic [ref=e458]: "8"
              - generic:
                - img
          - generic [ref=e459]:
            - generic [ref=e460]:
              - generic [ref=e461]: Flash attention
              - generic [ref=e462]: Reduces VRAM and speeds up long-context. Disable for compat debugging.
            - combobox [ref=e464] [cursor=pointer]:
              - generic [ref=e465]: "on"
              - generic:
                - img
          - generic [ref=e466]: Speculative Decoding
          - generic:
            - generic:
              - generic: Spec type
              - generic: Incompatible with native tool calling
            - generic:
              - combobox [disabled]:
                - generic: disabled
                - generic:
                  - img
          - generic [ref=e467]: Reasoning / Tools
          - generic [ref=e468]:
            - generic [ref=e469]:
              - generic [ref=e470]: Tool calling
              - generic [ref=e471]: Native = grammar JSON. XML injects tools in prompt, allows spec decoding.
            - combobox [ref=e473] [cursor=pointer]:
              - generic [ref=e474]: Native (grammar)
              - generic:
                - img
          - generic [ref=e475]:
            - generic [ref=e476]:
              - generic [ref=e477]: Thinking budget
              - generic [ref=e478]: Max reasoning tokens per turn.
            - combobox [ref=e480] [cursor=pointer]:
              - generic [ref=e481]: "8192"
              - generic:
                - img
          - generic [ref=e482]: Sampling
          - generic [ref=e483]:
            - generic [ref=e484]:
              - generic [ref=e485]: Temperature
              - generic [ref=e486]: Controls randomness. Sent per-request, no restart needed.
            - combobox [ref=e488] [cursor=pointer]:
              - generic [ref=e489]: "0.7"
              - generic:
                - img
          - generic [ref=e490]:
            - generic [ref=e491]:
              - generic [ref=e492]: Repeat penalty
              - generic [ref=e493]: Discourages repetition in output.
            - combobox [ref=e495] [cursor=pointer]:
              - generic [ref=e496]: "1"
              - generic:
                - img
    - generic [ref=e498]:
      - generic [ref=e499]:
        - generic [ref=e500]: "Current:"
        - combobox [disabled] [ref=e502]:
          - generic [ref=e503]: No profile
          - generic:
            - img
      - button "Load" [ref=e504] [cursor=pointer]:
        - img [ref=e506]
        - text: Load
      - button "Save" [ref=e508] [cursor=pointer]:
        - img [ref=e510]
        - text: Save
      - button "Manage profiles" [ref=e514] [cursor=pointer]:
        - img [ref=e515]
```

# Test source

```ts
  177 |     // actually proves the dark-mode styles reached the root layout).
  178 |     const h = parseFloat(info!.height);
  179 |     expect(h).toBeGreaterThan(0);
  180 |   });
  181 | 
  182 |   test("no black text on a dark background in the viewport", async ({ page }) => {
  183 |     const violation = await page.evaluate(() => {
  184 |       const parseRgb = (v: string) => {
  185 |         const m = v.match(
  186 |           /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)/
  187 |         );
  188 |         if (!m) return null;
  189 |         return {
  190 |           r: +m[1],
  191 |           g: +m[2],
  192 |           b: +m[3],
  193 |           a: m[4] !== undefined ? +m[4] : 1,
  194 |         };
  195 |       };
  196 |       const lum = (rgb: { r: number; g: number; b: number }) => {
  197 |         const c = (n: number) => {
  198 |           const s = n / 255;
  199 |           return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  200 |         };
  201 |         return 0.2126 * c(rgb.r) + 0.7152 * c(rgb.g) + 0.0722 * c(rgb.b);
  202 |       };
  203 |       const effectiveBg = (el: Element): { r: number; g: number; b: number } | null => {
  204 |         let cur: Element | null = el;
  205 |         while (cur) {
  206 |           const cs = getComputedStyle(cur);
  207 |           const rgb = parseRgb(cs.backgroundColor);
  208 |           if (rgb && rgb.a > 0) return rgb;
  209 |           cur = cur.parentElement;
  210 |         }
  211 |         return null;
  212 |       };
  213 |       const W = window.innerWidth;
  214 |       const H = window.innerHeight;
  215 |       const all = document.body.querySelectorAll<HTMLElement>("*");
  216 |       for (const el of all) {
  217 |         const text = el.textContent?.trim();
  218 |         if (!text || text.length === 0) continue;
  219 |         // Skip elements whose children carry the text so we don't double-count.
  220 |         if (el.children.length > 0 && el.childElementCount === el.children.length) {
  221 |           const direct = Array.from(el.childNodes).some(
  222 |             (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()
  223 |           );
  224 |           if (!direct) continue;
  225 |         }
  226 |         const rect = el.getBoundingClientRect();
  227 |         if (rect.width === 0 || rect.height === 0) continue;
  228 |         if (rect.bottom < 0 || rect.top > H || rect.right < 0 || rect.left > W) continue;
  229 |         const cs = getComputedStyle(el);
  230 |         if (cs.visibility === "hidden" || cs.display === "none") continue;
  231 |         const color = parseRgb(cs.color);
  232 |         if (!color) continue;
  233 |         if (!(color.r === 0 && color.g === 0 && color.b === 0)) continue;
  234 |         const bg = effectiveBg(el);
  235 |         if (!bg) continue;
  236 |         if (lum(bg) < 0.3) {
  237 |           return {
  238 |             tag: el.tagName,
  239 |             snippet: text.slice(0, 80),
  240 |             bg,
  241 |           };
  242 |         }
  243 |       }
  244 |       return null;
  245 |     });
  246 | 
  247 |     expect(
  248 |       violation,
  249 |       violation
  250 |         ? `Black text on dark background: <${violation.tag}> "${violation.snippet}" bg=rgb(${violation.bg.r},${violation.bg.g},${violation.bg.b})`
  251 |         : ""
  252 |     ).toBeNull();
  253 |   });
  254 | });
  255 | 
  256 | test.describe("settings drawer stability", () => {
  257 |   test("settings drawer + SettingSection toggle produce no hydration or nested-button warnings", async ({
  258 |     page,
  259 |   }) => {
  260 |     const warnings: string[] = [];
  261 |     page.on("console", (msg) => {
  262 |       const t = msg.type();
  263 |       if (t === "warning" || t === "error") {
  264 |         const text = msg.text();
  265 |         if (
  266 |           /cannot be a descendant of <button>/i.test(text) ||
  267 |           /hydrat(ion|ing)/i.test(text) ||
  268 |           /validateDOMNesting/i.test(text)
  269 |         ) {
  270 |           warnings.push(`[${t}] ${text}`);
  271 |         }
  272 |       }
  273 |     });
  274 | 
  275 |     await page.getByRole("button", { name: "Settings", exact: true }).click();
  276 |     // Wait for drawer content to render.
> 277 |     await expect(page.getByText("ik_llama.cpp")).toBeVisible({ timeout: 5_000 });
      |                                                  ^ Error: expect(locator).toBeVisible() failed
  278 | 
  279 |     // Expand/collapse the first available SettingSection header (if any is collapsible).
  280 |     const chevrons = page.locator('[class*="headerChevron"]');
  281 |     const count = await chevrons.count();
  282 |     if (count > 0) {
  283 |       const first = chevrons.first();
  284 |       const header = first.locator("xpath=ancestor::*[1]");
  285 |       await header.click();
  286 |       await page.waitForTimeout(150);
  287 |       await header.click();
  288 |       await page.waitForTimeout(150);
  289 |     }
  290 | 
  291 |     await page.keyboard.press("Escape");
  292 | 
  293 |     expect(
  294 |       warnings,
  295 |       `Unexpected hydration / nested-button warnings:\n${warnings.join("\n")}`
  296 |     ).toHaveLength(0);
  297 |   });
  298 | });
  299 | 
```