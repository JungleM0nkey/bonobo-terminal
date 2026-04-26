# MCP-Based Video & Plugin Tooling — Verified Research

**Research date:** 2026-04-23
**Supersedes:** `mcp-video-creation-report.md` (original report had fabricated install commands, inflated star counts, and wrong attributions — see §9).
**Target use case:** Tutorial videos of the Bonobo Terminal app, promotional clips, and authoring skills/plugins for Claude Code + OpenCode.
**Confidence legend:** [H] high — verified via official docs/GitHub, [M] medium — verified via secondary source, [L] low — single source.

---

## 1. Executive Summary

Two things worth internalising before the detailed survey:

1. The **Remotion ecosystem is the center of the MCP video world** (≈6 distinct servers + 1 Claude Code plugin). The official `@remotion/mcp` is a **documentation indexer** — it teaches the LLM Remotion, it does not itself render video. The actual video-building capability comes from community MCPs that wrap Remotion + media generation.

2. **For the stated use case (app tutorials), you likely want two Claude Code plugins/MCPs and not much else:**
   - `wilwaldon/Claude-Code-Video-Toolkit` — purpose-built for software tutorials (Remotion + Manim + Playwright recording + FFmpeg post) [H]
   - `DojoCodingLabs/remotion-superpowers` — turnkey Claude Code plugin with 5 MCP servers + 13 commands covering voiceover/music/footage/captions/transitions [H]

Everything else is a component of those pipelines or a more specialised wrapper around the same providers (ElevenLabs, Runway, Veo, Suno).

---

## 2. Remotion MCP Ecosystem — Corrected Map

| Server | Maintainer | Role | Install | Conf |
|---|---|---|---|---|
| `@remotion/mcp` | Remotion (official) | **Docs indexer** — exposes Remotion documentation to the LLM via vector search (CrawlChat). Does not render video. | `npx @remotion/mcp@latest` | [H] |
| `DojoCodingLabs/remotion-superpowers` | Dojo Coding | **Claude Code plugin** bundling 5 MCP servers + 13 commands. Full pipeline: voiceover, music, stock footage, image/video gen, TikTok captions, 3D, transitions, AI review loop. MIT. | `/plugin marketplace add DojoCodingLabs/remotion-superpowers` then `/plugin install remotion-superpowers@remotion-superpowers` | [H] |
| `stephengpope/remotion-media-mcp` | Stephen Pope | **Media generation** for Remotion projects: ElevenLabs TTS (21 voices) + SFX V2, Suno music, Nano Banana Pro images, Veo 3.1 video, local Whisper subtitles. Writes to `public/` for `staticFile()`. | Node, see repo README | [H] |
| `dev-arctik/remotion-video-mcp` | dev-arctik | **Scaffold + render** — creates Remotion project, writes scenes, syncs audio, previews frames, renders MP4. Uses MCP SDK v2 + Remotion v4. | Node, see repo README | [H] |
| `chrishayuk/chuk-mcp-remotion` | Chris Hay (personal) | **Design-system-first** — shadcn/ui-style components, 7 themes, layouts (Grid, ThreeColumn, OverTheShoulder, DialogueFrame, etc.). Python. | `uvx`-based per chuk toolkit convention | [H] |
| `IBM/chuk-motion` | IBM | Related IBM-hosted repo. **Distinct name from `chuk-mcp-remotion`.** Part of the broader `IBM/chuk-mcp-*` family (chuk-mcp-server, chuk-mcp-physics, chuk-mcp-solver, chuk-tool-processor). | Python | [H] |
| `chrishayuk/chuk-mcp-stage` | Chris Hay | **3D scene + camera director** — scene graph, camera paths (orbit/chase/dolly), physics bridge, bakes animation to R3F / Remotion / glTF. Pairs with chuk-mcp-physics. | `uvx stage.chukai.io/mcp` | [H] |
| `endlessblink/clean-cut-mcp` | endlessblink | Docker studio with Remotion + MCP server on port 6970. Includes animation validation, auto-fix for TS errors, MCP singleton management. | `docker run … endlessblink/clean-cut-mcp:latest` | [H] |
| `mcp-use/remotion-mcp-app` | mcp-use | Live interactive player with editing layer, built as an "MCP App". | Node, see repo README | [M] |

**Correction to original report:** `chuk-mcp-remotion` is **Chris Hay's personal project** (not IBM's). The original report conflated it with IBM's broader `chuk-mcp-*` ecosystem. IBM has `chuk-motion` (different repo, different name) and other `IBM/chuk-mcp-*` servers, but the specific `chuk-mcp-remotion` repo cited lives under `chrishayuk/`.

---

## 3. Screen / Browser Capture — Verified

| Server | Maintainer | Notes | Conf |
|---|---|---|---|
| `@playwright/mcp` | Microsoft (official) | Browser automation + **native video recording** via `--record` flag (webm/mp4, chapter markers through `video-start`/`video-chapter`/`video-stop`). Accessibility-tree based, no vision model needed. ~31.3k stars (not 2.4M as the original report claimed). | [H] |
| `korwabs/playwright-record-mcp` | korwabs | Fork of Playwright MCP with enhanced video recording + chapter markers. `--record-path`, `--record-format` flags. | [H] |
| `alaarab/video-recorder-mcp` | alaarab | Dedicated bug repro / demo recorder. Tools for macOS screen capture + Playwright browser recording. Short clips, GIFs. | [M] |
| `chacebot/mcp-screen-capture` | chacebot | Screenshots + videos + animated GIFs from web pages. Playwright + FFmpeg. Requires Node 18+ and FFmpeg. | [M] |
| Chrome DevTools MCP | (community) | Inspect live Chrome, network capture, performance profiling, screenshots. Part of `plugin_chrome-devtools-mcp` (already installed in user's env). | [H] |

**For Bonobo Terminal tutorials specifically:** The app runs at `localhost:5173` in dev. `@playwright/mcp` with `--record` is the shortest path — the user's Claude Code environment already has `playwright-skill` and `everything-claude-code:e2e` installed, both built on Playwright.

---

## 4. FFmpeg / Post-Processing

| Server | Role | Conf |
|---|---|---|
| `misbahsy/video-audio-mcp` | Comprehensive FFmpeg MCP — trim, merge, format convert, overlays, transitions, audio processing. | [H] |
| `egoist/ffmpeg-mcp` | Lightweight stdio MCP wrapper around FFmpeg. | [H] |
| `ZizoTheDev/ffmpeg-mcp` | Alternative FFmpeg MCP, feature overlap with egoist's. | [M] |
| Kush Agrawal FFmpeg MCP | Trimming / merging / conversion via NL commands. | [M] |

All of these wrap `ffmpeg` CLI — the differences are UX and which operations they pre-expose as tools.

---

## 5. TTS / Voiceover / Audio — Verified

| Server | Role | Conf |
|---|---|---|
| **`elevenlabs/elevenlabs-mcp` (official)** | TTS (voice cloning optional), voice previews, transcription, SFX from text description. Free tier: 10k credits/month. Default output `$HOME/Desktop`. | [H] |
| `stephengpope/remotion-media-mcp` (see §2) | ElevenLabs TTS + SFX V2 + Suno music in one server. | [H] |

No credible "official Anthropic" TTS MCP exists; the original report's implication that ElevenLabs-level quality ships with `@anthropic-ai/*` packages was fabricated.

---

## 6. AI Video Generation — Verified

| Provider | Status | Conf |
|---|---|---|
| **Runway MCP (official)** | `https://mcp.runway.team`, streamable HTTP. Live since June 2025. Gen-4.5 (text→video + image→video, 2–10s) via API since 2026-02-10. Veo 3.1 text→image and image→video integrated since 2025-10-15. | [H] |
| `wheattoast11/mcp-video-gen` | Community combined Runway + Luma MCP. | [M] |
| `mcp-luma` (PyPI) | Luma Dream Machine dedicated MCP. | [M] |
| Veo 3.1 via Runway | Available through Runway API rather than a standalone Veo MCP. | [H] |
| Sora (OpenAI) | No widely-adopted MCP wrapper as of research date — typically consumed via OpenAI API directly. | [L] |

**For this project:** Bonobo Terminal already has local LTX-2.3 running on melmbox ComfyUI (see memory `project_ltx_video_service.md`). For tutorial b-roll, the local LTX pipeline is cheaper than Runway; Runway is warranted for hero/marketing shots where quality dominates cost.

---

## 7. Purpose-Built Turnkey Options (most relevant for this user)

### 7.1 `wilwaldon/Claude-Code-Video-Toolkit` — **strongest fit for software tutorials** [H]

Bundles everything needed to produce a tutorial of a software application:
- **Remotion** — programmatic React video. Teaches Claude the correct APIs (`useCurrentFrame`, `interpolate`, `spring`, `<Sequence>`, `<Composition>`) so it stops emitting web-animation patterns that break during render.
- **Manim** — rendered as an MCP server. Claude writes Scene code → server returns MP4. Useful for explaining technical concepts (algorithms, data flow).
- **Playwright recording** — drives a browser, records the session, outputs video.
- **YouTube clipping** — download, AI-powered semantic chapters, segment clip, bilingual subtitle translation, subtitle burn-in.
- **FFmpeg post-processing** — standard pipeline.

Repo: https://github.com/wilwaldon/Claude-Code-Video-Toolkit

### 7.2 `DojoCodingLabs/remotion-superpowers` — **strongest fit for marketing / promo clips** [H]

Claude Code plugin (not a bare MCP). 5 MCP servers + 13 commands. Workflow:
1. Break concept → scenes + scripts
2. Generate narration + timing
3. Create voiceover + background music
4. Source / generate footage
5. Write Remotion React components with transitions
6. Generate animated captions
7. Compose + preview + render
8. AI review loop for iteration

MIT licensed, free. Install:
```bash
/plugin marketplace add DojoCodingLabs/remotion-superpowers
/plugin install remotion-superpowers@remotion-superpowers
/setup
```

Repo: https://github.com/DojoCodingLabs/remotion-superpowers

> **Narration caveat for this project.** `remotion-superpowers` bakes voiceover into its default flow (steps 2–3 of the 8-step workflow generate narration + TTS). Since Bonobo tutorials use **on-screen text instead of narration**, prefer the toolkit in §7.1 for tutorials and only reach for `remotion-superpowers` if a future promo piece needs voice-over. If installed, its voice commands can be ignored — the Remotion composition layer still works standalone.

---

## 8. Skills & Plugin Authoring — Verified Paths

### 8.1 Anthropic Agent Skills [H]

- **Canonical skill repo:** `anthropics/skills` — 17 official open-source skills covering creative design, document creation, technical development, enterprise communication.
- **Skill structure:** Folder with `SKILL.md` containing YAML frontmatter + instructions, plus optional scripts/resources. Skills work across Claude.ai, Claude Code, and the Claude API.
- **skill-creator skill:** Anthropic ships a meta-skill that includes a testing framework (unit tests, benchmarks, A/B comparisons) for authoring new skills.
- **Docs:** `platform.claude.com/docs/en/agents-and-tools/agent-skills/overview`

User's environment already has `skill-creator:skill-creator` and `plugin-dev:skill-development` installed — the correct workflow is to invoke `skill-creator` via the Skill tool when authoring new skills, not to hand-write SKILL.md from scratch.

### 8.2 Claude Code Plugins [H]

- **Manifest:** `.claude-plugin/plugin.json` at plugin root. Fields: `name`, `version`, `description`, `author` (name + email), `license`, `keywords`.
- **Component layout:** `skills/<skill-name>/SKILL.md`, `hooks/`, `agents/`, `mcp-servers/` at the plugin root (not inside `.claude-plugin/`).
- **Marketplace:** `.claude-plugin/marketplace.json` lists plugins with `name`, `description`, `version`, `author`, `source`, `category`, `tags`. Host in a git repo (typically GitHub) and users add with `/plugin marketplace add <owner>/<repo>`.
- **Strict mode:** `strict: true` (default) — plugin repo owns its components. `strict: false` — marketplace operator exposes raw files as skills/agents/hooks/MCP servers.
- **Official directory:** `anthropics/claude-plugins-official`.
- **Template starter:** `ivan-magda/claude-code-plugin-template` — scaffolding, validation commands, CI/CD.

### 8.3 OpenCode Plugins [H]

- **Plugin location:** `.opencode/plugins/` (project) or `~/.config/opencode/plugins/` (global) — TypeScript or JavaScript files, loaded automatically at startup.
- **npm distribution:** Add package name to the `plugin` array in `opencode.json`, installed via Bun at startup.
- **Hook surface:** 25+ lifecycle events; custom tools defined as TS functions.
- **Docs:** `opencode.ai/docs/`, `deepwiki.com/sst/opencode`.
- **Important:** OpenCode uses an entirely different plugin model from Claude Code. A Claude Code plugin is **not** portable to OpenCode as-is — the MCP servers inside it are (via `opencode.json`), but the skills/agents/hooks are not. If cross-compatibility matters, the dual-portable asset is the **MCP server** itself.

---

## 9. Concrete Errors in the Original Report

These are reproduced here so the table can serve as a diff audit:

| Original claim | Reality |
|---|---|
| Playwright MCP stars: **2,474,949** | ~31.3k ([microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)). Roughly 80× inflated — no GitHub repo has remotely that many stars. |
| `npx @anthropic-ai/playwright-mcp` | Non-existent package. Correct: `npx @playwright/mcp@latest`. |
| `npx @anthropic-ai/chuk-mcp-remotion` | Non-existent package. Real install is Python/uvx under `chrishayuk/`. |
| chuk-mcp-remotion is IBM's | It's Chris Hay's personal repo (`chrishayuk/chuk-mcp-remotion`). IBM has a separate `chuk-motion` repo. |
| AntV mcp-server-chart stars: **8,329** | ~3.7k (`antvis/mcp-server-chart`). ~2.2× inflated. |
| Glama registry: 22,042 servers | ~21,950 at time of verification. Within drift tolerance — the only survivable number in the original. |
| Smithery: 7,562+ MCPs | ~7,300+. Close enough. |
| Skill Creator / Canvas Design / Excalidraw / Frontend Design listed as Smithery MCP servers | These are primarily **Anthropic Skills**, not standalone MCPs. The "Installs" counts at 66,293 / 507 / 433 / 1,413 should be treated as unverified. |

**Root cause guess:** The original report was produced by an LLM that hallucinated an `@anthropic-ai` npm namespace and fabricated star counts without verification. The directional recommendations (Remotion + Playwright + charts) were reasonable; the specifics were not.

---

## 10. Recommended Stack for Bonobo Terminal

### 10.1 Application tutorials (on-screen text, no narration)

```
┌────────────────────────────────────────────────────────────┐
│  Bonobo Terminal at localhost:5173                         │
│            │                                                │
│            ▼                                                │
│  @playwright/mcp --record ────► WebM/MP4 with chapter      │
│                                  markers per step          │
│            │                                                │
│            ▼                                                │
│  wilwaldon/Claude-Code-Video-Toolkit                        │
│    - Remotion: step cards, callout boxes, key-press        │
│      overlays, annotated arrows, cursor highlight          │
│    - Manim: animated technical explainers                  │
│    - FFmpeg: concat + trim + scale + export MP4            │
└────────────────────────────────────────────────────────────┘
```

**No narration path — all information carried by on-screen text.** Each Playwright `video-chapter` marker becomes a Remotion `<Sequence>` boundary where an animated title card or callout appears. Typical overlay layers:

- **Step title** (top-left, animated slide-in) — "Step 3 · Connect an MCP server"
- **Action callout** (near cursor, short-lived) — "click Settings → Toolbox"
- **Key press / command** (bottom bar, monospace) — `Ctrl+K` or `bun run dev:hot`
- **Explanation caption** (bottom center, 2–5s dwell) — longer context when the action alone is ambiguous
- **Speed controls** — 2× playback on wait/idle frames, 1× on user actions

Pacing rule: each caption must be readable at playback speed — aim for **≥1s per 4 words** on-screen, plus a 300ms fade-in. If a step needs more than ~12 words, split it across two sequences rather than shrinking the font.

### 10.2 Promotional clips

Use `DojoCodingLabs/remotion-superpowers` end-to-end. It already wires voiceover, music, footage sourcing, captions, transitions, and the AI review loop.

For higher-quality hero shots, swap its default AI video provider for **Runway MCP (Gen-4.5)**. For budget b-roll, route to the existing **local LTX-2.3 on melmbox** (already wired in the codebase as `generate_video`) rather than paying Runway per-second.

### 10.3 Technical diagrams (architecture walkthroughs)

- **Manim** via Claude-Code-Video-Toolkit for animated technical explanations.
- **Mermaid / Excalidraw skills** (already installed in user env) for static diagrams compiled into Remotion scenes.
- **chuk-mcp-stage** if the tutorial needs 3D (e.g., showing the memory graph from the app rendered as an actual 3D scene).

### 10.4 Skills / plugins

- For **Claude Code**: follow `anthropics/claude-plugins-official` + `ivan-magda/claude-code-plugin-template`. Invoke `skill-creator` (already installed) rather than writing SKILL.md from scratch.
- For **OpenCode**: author plugins as TS files in `.opencode/plugins/`; expose shared capability as MCP servers (portable across both runtimes).
- Keep any capability that needs to be shared between Claude Code and OpenCode as an **MCP server**, not a plugin/skill — that's the only cross-portable primitive.

---

## 11. Step-by-Step Claude Code Setup (on-screen-text tutorials)

Target flow: **record Bonobo Terminal in a browser → overlay animated step text in Remotion → export MP4.** No TTS, no narration. Estimated setup time: 20–30 min; first render end-to-end: 60–90 min.

### 11.1 Prerequisites

```bash
# Verify prerequisites (all likely already present)
node -v          # >= 18
bun -v           # any recent
ffmpeg -version  # required for Playwright --record mp4 and Remotion render
```

If `ffmpeg` is missing:
```bash
sudo apt install ffmpeg       # Debian/Ubuntu
# brew install ffmpeg         # macOS
```

Claude Code must be installed and authenticated (you already are, given this conversation).

### 11.2 Step 1 — Install Playwright MCP with video recording

Recording mode is off by default; you must pass `--caps=vision` (screenshot / video extensions) and enable recording at invocation time.

```bash
# Add to Claude Code at the user scope
claude mcp add playwright-record -- npx @playwright/mcp@latest --caps=vision --save-trace --output-dir ~/bonobo-tutorials/recordings
```

Verify:
```bash
claude mcp list | grep playwright-record
```

In a Claude Code chat, confirm the tools are live:

> "List the Playwright MCP tools available — I expect `browser_take_screenshot`, `browser_snapshot`, plus the video recording tools."

If video tools (`video-start`, `video-chapter`, `video-stop`) aren't exposed, upgrade to the latest `@playwright/mcp` — recording shipped mid-2025.

### 11.3 Step 2 — Install FFmpeg MCP for post-processing

```bash
claude mcp add ffmpeg -- npx -y @misbahsy/video-audio-mcp
```

Used later to concatenate chapter clips, crop, scale, and mux the final Remotion output.

### 11.4 Step 3 — (Optional) Install the Manim plugin

There is no standalone "video toolkit" plugin installable via `/plugin`. `wilwaldon/Claude-Code-Video-Toolkit` is a README-only awesome-list (no `.claude-plugin/marketplace.json`), and `digitalsamba/claude-code-video-toolkit` is a git-clone workspace, not a marketplace.

The **Remotion skill** (which teaches correct `useCurrentFrame`/`interpolate`/`<Sequence>` patterns — without it, Claude tends to emit CSS-animation patterns that don't render) is **not** installed separately. Per [Remotion's official docs](https://www.remotion.dev/docs/ai/claude-code), it's bundled into the project scaffolder: when `npx create-video@latest` prompts "Install Skills?" in §11.5, answer **yes**.

Playwright screen recording and FFmpeg post-processing are already covered by §11.2 and §11.3.

Optional — if you also want programmatic Manim scenes (graphs, LaTeX, geometric proofs), add the Manim plugin now:

```bash
# Inside Claude Code
/plugin marketplace add Yusuke710/manim-skill
/plugin install manim-skill@manim-skill
```

Restart Claude Code once (`/exit`, relaunch) after adding the plugin. If you don't need Manim, skip this step entirely and proceed to §11.5.

**Do not** install `DojoCodingLabs/remotion-superpowers` unless you later need narration — its default workflow generates and mixes TTS (see §7.2 caveat).

### 11.5 Step 4 — Scaffold the Remotion tutorial project

Create a dedicated directory outside the Bonobo repo so the Remotion install doesn't pollute the monorepo:

```bash
mkdir -p ~/bonobo-tutorials && cd ~/bonobo-tutorials
npx create-video@latest           # pick "Blank" template, yes to TailwindCSS,
                                  # and YES to "Install Skills?" — that installs
                                  # the Remotion Claude Code skill into the project
cd <project-name>
npm install
npm run dev                       # sanity-check: preview opens at localhost:3000
```

Bun equivalent if preferred: `bun create video@latest` then `bun install && bun run dev`. **Do not** use `bun create remotion@latest` or `npx create-remotion@latest` — that's the deprecated `create-remotion` package and does not offer the "Install Skills?" prompt, so the Remotion skill will not be installed and §11.6 won't work.

Commit the scaffold to git so subsequent iterations are reviewable:

```bash
git init && git add . && git commit -m "scaffold: tutorial video project"
```

### 11.6 Step 5 — Define reusable on-screen-text components

Create `src/components/StepCard.tsx`, `src/components/Callout.tsx`, `src/components/KeyPress.tsx`. Ask Claude Code inside the `~/bonobo-tutorials/<project>` directory:

> "Using the Remotion skill, create three reusable components in `src/components/`:
> 1. `StepCard` — top-left title card, slide-in from left over 300ms, stays for the Sequence duration, fades on exit. Props: `step: number`, `title: string`.
> 2. `Callout` — small pill near a target x/y position, fades in, has an arrow pointing at a child element. Props: `x: number`, `y: number`, `text: string`, `direction: 'up' | 'down' | 'left' | 'right'`.
> 3. `KeyPress` — bottom monospace bar that shows a keystroke. Props: `keys: string[]` (e.g. `['Ctrl', 'K']`).
>
> Pacing target: ≥1s per 4 words on-screen; font sizes readable at 1080p. Use `interpolate` for fades, `spring` for slide-ins. No narration, no audio."

The Remotion skill will emit correct API usage — without it, Claude tends to write CSS-animation patterns that don't render.

### 11.7 Step 6 — Record the first Bonobo flow

In one terminal, start Bonobo in dev:

```bash
cd ~/bonobo-terminal && bun run dev:hot
```

In Claude Code, prompt:

> "Using the Playwright MCP with recording enabled:
> 1. Launch a browser, navigate to http://localhost:5173, wait for the chat panel.
> 2. Start recording to `~/bonobo-tutorials/recordings/intro.mp4`.
> 3. Insert a chapter marker 'step-1-open-settings', click the Settings icon, wait 800ms.
> 4. Insert 'step-2-open-toolbox', click the Toolbox tab, wait 800ms.
> 5. Insert 'step-3-enable-mcp', scroll to MCP servers, wait 800ms.
> 6. Stop recording.
>
> Do not auto-approve destructive actions. Report the final file path and the chapter marker timecodes."

You should get back a WebM/MP4 + a JSON manifest of chapter timecodes.

### 11.8 Step 7 — Assemble into Remotion and add on-screen text

Back in `~/bonobo-tutorials/<project>`:

> "Read `~/bonobo-tutorials/recordings/intro.json` for chapter markers. In `src/Root.tsx` create a composition `BonoboIntro` (1920x1080, 30fps, duration = length of intro.mp4 + 60 frames outro). Layer:
> - The video at full-frame using `<OffthreadVideo src={staticFile('intro.mp4')} />`.
> - For each chapter, a `<Sequence>` that starts at the chapter's `from` frame and renders `StepCard` with the chapter title.
> - A `Callout` for the 'step-3-enable-mcp' chapter pointing at the toolbox area.
> - A final 2s outro card reading 'Try it: github.com/…'."

Preview:
```bash
bun remotion preview
# visit http://localhost:3000 and scrub the timeline
```

Iterate on timings. Don't over-nest `<Sequence>` — flat structure renders faster.

### 11.9 Step 8 — Render and post-process

```bash
bun remotion render BonoboIntro out/intro-tutorial.mp4 \
  --concurrency=4 \
  --codec=h264 \
  --crf=18
```

If you need to stitch multiple per-feature tutorials into a playlist, use the FFmpeg MCP:

> "Using the FFmpeg MCP, concatenate `out/intro-tutorial.mp4`, `out/chat-tutorial.mp4`, `out/mcp-tutorial.mp4` into `out/bonobo-getting-started.mp4`, normalize to 1080p30, and produce a VTT chapter file from each source's chapter markers."

### 11.10 Step 9 — Repeat per feature

Promote the per-feature workflow to a Claude Code slash command so you can run it on any app flow without reciting the steps each time:

```bash
# In the bonobo-terminal repo:
mkdir -p .claude/commands
```

Create `.claude/commands/tutorial-record.md`:

```markdown
---
description: Record a Bonobo Terminal feature flow and scaffold a Remotion composition with on-screen text overlays
---

Record the feature described in $ARGUMENTS using Playwright MCP:
1. Navigate to http://localhost:5173
2. Insert chapter markers for each distinct UI action
3. Save to ~/bonobo-tutorials/recordings/$1.mp4
4. Then scaffold a Remotion composition named $1 with StepCard overlays per chapter

Do not generate narration or audio tracks — on-screen text only.
```

Invoke as:
```
/tutorial-record chat-panel-basics
```

### 11.11 Troubleshooting checklist

| Symptom | Fix |
|---|---|
| `video-start` not exposed | Upgrade `@playwright/mcp`: `claude mcp remove playwright-record && claude mcp add playwright-record -- npx @playwright/mcp@latest --caps=vision` |
| Remotion render fails with "useCurrentFrame outside composition" | Claude skipped the toolkit skill — re-invoke the `Remotion` skill explicitly before asking for component code |
| Text overlay renders but is cut off | Check Remotion composition dimensions match your source video (1920×1080 for Playwright default) |
| Recording is black | Playwright headless mode sometimes fails to capture on Linux — add `--headed` to the MCP args |
| Chapter timecodes missing from JSON | Use `ffprobe -show_chapters out.mp4` as fallback; older Playwright-MCP versions embed chapters only in container metadata |
| FFmpeg concat jumbles audio | Use `-c copy` only when all inputs share codec/params; otherwise re-encode: `-c:v libx264 -crf 18 -c:a aac` |

---

## 12. Sources

- [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- [@playwright/mcp (npm)](https://www.npmjs.com/package/@playwright/mcp)
- [Playwright MCP video recording](https://playwright.dev/mcp/tools/video)
- [korwabs/playwright-record-mcp](https://github.com/korwabs/playwright-record-mcp)
- [alaarab/video-recorder-mcp](https://github.com/alaarab/video-recorder-mcp)
- [@remotion/mcp (npm)](https://www.npmjs.com/package/@remotion/mcp) / [Remotion MCP docs](https://www.remotion.dev/docs/ai/mcp)
- [DojoCodingLabs/remotion-superpowers](https://github.com/DojoCodingLabs/remotion-superpowers)
- [stephengpope/remotion-media-mcp](https://github.com/stephengpope/remotion-media-mcp)
- [dev-arctik/remotion-video-mcp](https://github.com/dev-arctik/remotion-video-mcp)
- [chrishayuk/chuk-mcp-remotion (via Lobehub)](https://lobehub.com/mcp/chrishayuk-chuk-mcp-remotion)
- [IBM/chuk-motion](https://github.com/IBM/chuk-motion)
- [chuk-mcp-stage on Glama](https://glama.ai/mcp/servers/@chrishayuk/chuk-mcp-stage)
- [endlessblink/clean-cut-mcp](https://github.com/endlessblink/clean-cut-mcp)
- [wilwaldon/Claude-Code-Video-Toolkit](https://github.com/wilwaldon/Claude-Code-Video-Toolkit)
- [elevenlabs/elevenlabs-mcp](https://github.com/elevenlabs/elevenlabs-mcp)
- [Runway MCP server docs](https://docs.runway.team/api/runway-mcp-server)
- [Runway API changelog](https://docs.dev.runwayml.com/api-details/api_changelog/)
- [antvis/mcp-server-chart](https://github.com/antvis/mcp-server-chart)
- [anthropics/skills](https://github.com/anthropics/skills) / [Agent Skills overview](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview)
- [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official)
- [Claude Code plugin marketplace docs](https://code.claude.com/docs/en/plugin-marketplaces)
- [ivan-magda/claude-code-plugin-template](https://github.com/ivan-magda/claude-code-plugin-template)
- [sst/opencode](https://github.com/sst/opencode) / [OpenCode plugin development guide](https://lushbinary.com/blog/opencode-plugin-development-custom-tools-hooks-guide/)
- [misbahsy/video-audio-mcp](https://github.com/misbahsy/video-audio-mcp)
- [egoist/ffmpeg-mcp](https://github.com/egoist/ffmpeg-mcp)
- [Glama MCP Registry](https://glama.ai/mcp/servers)
