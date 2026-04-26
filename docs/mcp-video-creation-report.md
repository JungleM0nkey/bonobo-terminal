# MCP Servers for Video/Clip Creation, Tutorials & Skills Development

**Research Date:** April 23, 2026
**Target Use Case:** Creating application tutorials, promotional clips/videos, and skills/plugins for Claude Code/OpenCode

---

## Executive Summary

This report evaluates Model Context Protocol (MCP) servers suitable for AI-assisted video creation, application tutorials, and promotional content generation. The MCP ecosystem now spans 22,000+ servers across categories including multimedia processing, browser automation, and design tools. For the stated use case, the optimal stack combines **Remotion-based video generation**, **browser automation for app recording**, and **AI-powered video enhancement APIs**.

---

## 1. Video Generation MCP Servers

### 1.1 IBM chuk-mcp-remotion (Recommended)

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama / Smithery |
| **Stars** | 20+ |
| **License** | Apache 2.0 |
| **Last Updated** | 2026-02-16 |

**Capabilities:**
- Create professional YouTube videos using Remotion
- Design-system-first approach
- 20+ video components
- 7 pre-built themes
- Animated elements optimized for engagement and retention

**Best For:** Tutorial series, promotional videos with consistent branding, programmatic video generation from code.

**Install:**
```bash
npx @anthropic-ai/chuk-mcp-remotion
```

---

### 1.2 Runway API MCP Server

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 13 |
| **License** | MIT |
| **Last Updated** | 2026-02-20 |

**Capabilities:**
- AI video generation from images and text prompts
- Image creation
- Video upscaling and editing
- Task management for async video jobs

**Best For:** AI-generated intro/outro sequences, promotional clips, concept visualization.

---

### 1.3 auto-cm-director

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 5 |
| **License** | MIT |
| **Last Updated** | 2026-01-27 |

**Capabilities:**
- Autonomous video director for software projects
- Generates promotional videos from simple inputs
- Uses Remotion to script, direct, and configure marketing videos

**Best For:** Automated marketing video generation without manual editing.

---

### 1.4 chuk-mcp-stage

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 9 |
| **License** | MIT |
| **Last Updated** | 2025-12-02 |

**Capabilities:**
- 3D scene creation with camera paths
- Physics-driven animations
- Scene graph definitions
- Export to React Three Fiber or Remotion

**Best For:** Animated 3D product showcases, technical visualizations, dynamic data animations.

---

### 1.5 Clean-Cut-MCP

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 4 |
| **License** | MIT |
| **Last Updated** | 2025-11-13 |

**Capabilities:**
- Professional React-powered videos through natural language
- Persistent studio environment for generating animations
- Managing video assets
- Rendering high-quality content

**Best For:** Developers who prefer code-based video creation with natural language control.

---

## 2. Screen Recording & Browser Capture

### 2.1 Playwright MCP Server (Microsoft)

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 2,474,949 |
| **License** | Apache 2.0 |
| **Last Updated** | 2026-04-22 |

**Capabilities:**
- Browser automation and web scraping
- Screenshot capture (full page, elements)
- Structured accessibility snapshots (no vision model needed)
- Interact with web pages programmatically

**Best For:** Recording app demos, capturing UI interactions, automated testing documentation.

```bash
npx @anthropic-ai/playwright-mcp
```

---

### 2.2 Browserbase

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **License** | MIT |
| **Last Updated** | 2026-04-22 |

**Capabilities:**
- Cloud browser automation using Stagehand
- LLMs interact with web pages
- Screenshot capture
- Parallel sessions in cloud browser environment

**Best For:** Scalable screenshot/demo capture without local browser management.

---

### 2.3 Chrome DevTools MCP

| Attribute | Details |
|-----------|---------|
| **Registry** | Smithery |
| **License** | MIT |

**Capabilities:**
- Control and inspect a live Chrome browser
- Capture network traffic
- Performance profiling
- Screenshot and page interaction

**Best For:** Deep browser inspection, debugging recordings, performance-focused demos.

---

## 3. Data Visualization & Graphics

### 3.1 MCP Server Chart (AntViz)

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 8,329 |
| **License** | MIT |
| **Last Updated** | 2026-02-25 |

**Capabilities:**
- Generate charts and visualizations
- Support for multiple chart types
- Data platform integration

**Best For:** Data-driven tutorials, analytics walkthroughs, infographic-style videos.

---

### 3.2 Graphistry MCP

| Attribute | Details |
|-----------|---------|
| **Registry** | Glama |
| **Stars** | 11 |
| **License** | MIT |
| **Last Updated** | 2026-03-18 |

**Capabilities:**
- GPU-accelerated graph visualization
- Network data analysis
- Complex relationship visualization

**Best For:** Architecture diagrams, dependency graphs, knowledge visualization in tutorials.

---

## 4. Skills & Plugins Development

### 4.1 Skill Creator

| Attribute | Details |
|-----------|---------|
| **Registry** | Smithery |
| **Installs** | 66,293 |

**Purpose:** Guide for creating effective skills that extend Claude/OpenCode capabilities with specialized knowledge, workflows, or tool integrations.

**Use When:**
- Creating new skills or updating existing ones
- Organizing skill content
- Learning skill structure and best practices

---

### 4.2 Canvas Design

| Attribute | Details |
|-----------|---------|
| **Registry** | Smithery |
| **Installs** | 507 |

**Purpose:** Create beautiful visual art in .png and .pdf documents.

**Use When:** Creating posters, promotional graphics, static visual pieces for tutorials.

---

### 4.3 Excalidraw Diagram Generator

| Attribute | Details |
|-----------|---------|
| **Registry** | Smithery |
| **Installs** | 433 |

**Purpose:** Generate Excalidraw diagrams from natural language.

**Use When:** Creating flowcharts, mind maps, system architecture diagrams for technical tutorials.

---

### 4.4 Frontend Design

| Attribute | Details |
|-----------|---------|
| **Registry** | Smithery |
| **Installs** | 1,413 |

**Purpose:** Create distinctive, production-grade frontend interfaces.

**Use When:** Building web components, pages, or applications for tutorial content.

---

## 5. Complete Video Production Pipeline

For a full tutorial/promotional video workflow, the recommended stack is:

```
┌─────────────────────────────────────────────────────────────────┐
│                    Video Production Pipeline                     │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────┐    ┌────────────┐    ┌─────────────┐              │
│  │  Script  │───▶│  Screens   │───▶│   Charts &  │              │
│  │  & Plan  │    │  Capture   │    │  Diagrams  │              │
│  │  (LLM)   │    │(Playwright)│    │  (AntViz)  │              │
│  └──────────┘    └────────────┘    └─────────────┘              │
│        │                                     │                    │
│        ▼                                     ▼                    │
│  ┌──────────────────────────────────────────────────┐           │
│  │              Video Assembly (Remotion)             │           │
│  │  - chuk-mcp-remotion for main timeline            │           │
│  │  - chuk-mcp-stage for 3D elements                 │           │
│  └──────────────────────────────────────────────────┘           │
│                          │                                        │
│                          ▼                                        │
│  ┌──────────────────────────────────────────────────┐           │
│  │              AI Enhancement (Optional)              │           │
│  │  - Runway API for AI-generated sequences          │           │
│  │  - Video upscaling and editing                   │           │
│  └──────────────────────────────────────────────────┘           │
│                          │                                        │
│                          ▼                                        │
│  ┌──────────────────────────────────────────────────┐           │
│  │                  Export & Publish                  │           │
│  │  - YouTube upload (YouTube MCP)                  │           │
│  │  - Social media clips                           │           │
│  └──────────────────────────────────────────────────┘           │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### Recommended MCP Stack

| Stage | MCP Server | Purpose |
|-------|------------|---------|
| Planning | LLM + memory servers | Script outline, storyboarding |
| Recording | Playwright MCP | Capture app demos, screenshots |
| Graphics | AntViz / Excalidraw | Charts, diagrams, illustrations |
| Animation | chuk-mcp-remotion | Video timeline with components |
| 3D Elements | chuk-mcp-stage | Physics, camera paths, 3D scenes |
| AI Effects | Runway API | AI-generated clips, upscaling |
| Export | YouTube MCP | Direct upload/publish |

---

## 6. Registry & Discovery Resources

| Resource | URL | Notes |
|----------|-----|-------|
| **Glama Registry** | glama.ai/mcp/servers | 22,042 servers, detailed ratings |
| **Smithery** | smithery.ai | 7,562+ MCPs with auth handling |
| **MCP Servers Org** | mcpservers.org | Curated list with featured section |
| **Awesome MCP** | github.com/punkpeye/awesome-mcp-servers | Community-maintained list |

---

## 7. Quick Start Commands

### Video Creation Stack
```bash
# Remotion video generator
npx @anthropic-ai/chuk-mcp-remotion

# Browser automation for screenshots
npx @anthropic-ai/playwright-mcp

# Chart generation
npm install -g @antvis/mcp-server-chart
```

### Skills Development
```bash
# Skill creator (use via Smithery or Claude)
# Accessed through anthropics/skill-creator skill

# Canvas design for graphics
# Accessed through anthropics/canvas-design skill
```

---

## 8. Conclusions & Recommendations

### For Tutorial Videos
**Primary Stack:** `chuk-mcp-remotion` + `Playwright MCP` + `AntViz MCP`
- Remotion provides the video timeline and components
- Playwright captures real app interactions
- AntViz generates data visualizations

### For Promotional/Marketing Clips
**Primary Stack:** `auto-cm-director` + `Runway API MCP` + `chuk-mcp-stage`
- auto-cm-director handles autonomous generation
- Runway adds AI-generated sequences
- chuk-mcp-stage provides 3D visual polish

### For Skills/Plugins Development
**Tools:** Skill Creator + Frontend Design + Excalidraw
- Use Skill Creator to structure new capabilities
- Frontend Design for polished UI components
- Excalidraw for architecture and flow diagrams

### OpenCode Compatibility Note
All servers listed are MCP-compatible and work with OpenCode. The `opencode-mcp` servers on Glama enable advanced OpenCode instance management but are not required for video creation.

---

*Report generated from analysis of Glama.ai (22,042 servers), Smithery.ai (7,562+ MCPs), and official MCP documentation.*
