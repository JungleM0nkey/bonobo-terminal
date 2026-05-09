# Network Diagram - Bonobo Terminal Architecture

## Overview

This diagram shows the network topology, services, and data flow for the Bonobo Terminal AI-powered terminal application.

## Architecture Flow

```mermaid
flowchart TB
    subgraph CLIENT["Client Layer"]
        BROWSER["Browser<br/>React 19 + Mantine 8 + xterm.js"]
    end

    subgraph LOCALHOST["Localhost Services"]
        IK_LLAMA["ik_llama.cpp<br/>:8080<br/>OpenAI-compatible API<br/>Qwen3.5-9B"]
        BUN_SERVER["Bun Server<br/>:3000<br/>Hono + TypeScript"]
        VITE["Vite Dev Server<br/>:5173"]
        EXE["exe<br/>Multiple ports<br/>Code/Editor tools"]
        PROTON["Proton Mail<br/>:42487"]
        LLAMA_SERVE["llama-serve<br/>:8080"]
    end

    subgraph DOCKER["Docker Containers"]
        SERVER_CONT["Server Container<br/>Bun + Hono"]
        MINDBASE["MindBase<br/>:18003<br/>Semantic Memory"]
        MEILISEARCH["Meilisearch<br/>:7700<br/>Search Index"]
        CRAWL4AI["Crawl4AI<br/>:11235<br/>Web Scraping MCP"]
        OLLAMA["Ollama<br/>Embeddings + Summarizer"]
        SEARXNG["SearXNG MCP<br/>:3000"]
    end

    subgraph NETWORK["External Network"]
        RAIDBOX["RaidBox<br/>192.168.20.2<br/>SearXNG Search"]
        MELMBOX["MelmBox<br/>192.168.30.50<br/>Ollama + MindBase<br/>Airis MCP Gateway"]
        GATEWAY["Gateway<br/>192.168.100.1"]
    end

    BROWSER -->|HTTP /api*| BUN_SERVER
    BROWSER -->|WS /ws/terminal*| BUN_SERVER
    BROWSER -->|WS /ws/approval*| BUN_SERVER

    BUN_SERVER -->|proxy| IK_LLAMA
    IK_LLAMA -->|LLM Inference| MELMBOX

    BUN_SERVER -->|env config| MINDBASE
    BUN_SERVER -->|env config| MEILISEARCH
    BUN_SERVER -->|env config| CRAWL4AI
    BUN_SERVER -->|env config| SEARXNG

    IK_LLAMA -->|router mode| MELMBOX

    SERVER_CONT <-->|Docker networking| MINDBASE
    SERVER_CONT <-->|Docker networking| MEILISEARCH
    SERVER_CONT <-->|Docker networking| CRAWL4AI
    SERVER_CONT <-->|Docker networking| OLLAMA

    MELMBOX -->|MCP Gateway| RAIDBOX

    EXE -.->|tools| BUN_SERVER
    LLAMA_SERVE -.->|host.docker.internal:8080| IK_LLAMA

    GATEWAY -->|eth1| LOCALHOST
    GATEWAY -->|eth1| NETWORK

    style BROWSER fill:#3b82f6,stroke:#1e40af,color:#fff
    style BUN_SERVER fill:#10b981,stroke:#059669,color:#fff
    style IK_LLAMA fill:#f59e0b,stroke:#d97706,color:#fff
    style MELMBOX fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style RAIDBOX fill:#ef4444,stroke:#dc2626,color:#fff
    style DOCKER fill:#6b7280,stroke:#374151,stroke-dasharray:5
```

## Service Details

### Localhost Services
| Service | Port | Description |
|---------|------|-------------|
| ik_llama.cpp | 8080 | OpenAI-compatible LLM API with Qwen3.5-9B |
| Bun Server | 3000 | Main API server (Hono + TypeScript) |
| Vite Dev Server | 5173 | Frontend development server |
| exe | 40317, 65135, 6463 | Code/Editor tools |
| Proton Mail | 42487 | Email service |

### Docker Services
| Service | Port | Description |
|---------|------|-------------|
| Server | 3000 | Main application server |
| MindBase | 18003 | Semantic memory storage |
| Meilisearch | 7700 | Web content search index |
| Crawl4AI MCP | 11235 | Web scraping MCP server |
| Ollama | - | Embeddings + summarizer models |
| SearXNG MCP | 3000 | Internet search MCP |

## Network Topology

```mermaid
flowchart TB
    subgraph LAN["192.168.100.0/24"]
        GATEWAY1["Gateway<br/>192.168.100.1"]
        BIGBOX["BigBox<br/>192.168.100.200<br/>This Host"]
    end

    subgraph LAN2["192.168.20.0/24"]
        RAIDBOX["RaidBox<br/>192.168.20.2<br/>SearXNG"]
    end

    subgraph LAN3["192.168.30.0/24"]
        MELMBOX["MelmBox<br/>192.168.30.50<br/>Ollama + MindBase"]
    end

    subgraph DOCKER_NET["Docker Networks"]
        DOCKER0["docker0<br/>172.17.0.0/16"]
        BR18["br-83e6bc5103d8<br/>172.18.0.0/16"]
        BR20["br-768c07e0a3da<br/>172.20.0.0/16"]
    end

    GATEWAY1 -->|eth1| BIGBOX
    BIGBOX -->|host.docker.internal| MELMBOX
    BIGBOX -->|host.docker.internal| RAIDBOX
    BIGBOX -->|host.docker.internal| MINDBASE
    BIGBOX -->|host.docker.internal| MEILISEARCH

    BIGBOX -->|Docker bridge| DOCKER0
    DOCKER0 --> BR18
    DOCKER0 --> BR20

    style GATEWAY1 fill:#3b82f6,stroke:#1e40af,color:#fff
    style BIGBOX fill:#10b981,stroke:#059669,color:#fff
    style MELMBOX fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style RAIDBOX fill:#ef4444,stroke:#dc2626,color:#fff
```

## Data Flow

```mermaid
flowchart TB
    subgraph USER["User Interaction"]
        INPUT["User Input<br/>Chat / Commands"]
    end

    subgraph FRONTEND["Frontend Layer"]
        UI["React UI"]
        WS["WebSocket Client"]
    end

    subgraph BACKEND["Backend Layer"]
        API["Hono API"]
        WS_SERVER["WebSocket Server"]
        LLM_MANAGER["LLM Manager"]
    end

    subgraph LLM["LLM Layer"]
        IK_LLAMA["ik_llama.cpp"]
        OLLAMA["Ollama<br/>Embeddings"]
    end

    subgraph TOOLS["Tools & MCP"]
        SEARCH["SearXNG<br/>Internet Search"]
        MEMORY["MindBase<br/>Semantic Memory"]
        WEB["Crawl4AI<br/>Web Scraping"]
        MEILI["Meilisearch<br/>Document Search"]
    end

    INPUT --> UI
    UI -->|HTTP| API
    UI -->|WebSocket| WS_SERVER

    API -->|route| LLM_MANAGER
    WS_SERVER -->|stream| LLM_MANAGER

    LLM_MANAGER --> IK_LLAMA
    LLM_MANAGER -->|embeddings| OLLAMA

    IK_LLAMA -->|call tool| SEARCH
    IK_LLAMA -->|call tool| MEMORY
    IK_LLAMA -->|call tool| WEB
    IK_LLAMA -->|call tool| MEILI

    SEARCH -->|results| IK_LLAMA
    MEMORY -->|context| IK_LLAMA
    WEB -->|content| IK_LLAMA
    MEILI -->|documents| IK_LLAMA

    style INPUT fill:#3b82f6,stroke:#1e40af,color:#fff
    style UI fill:#10b981,stroke:#059669,color:#fff
    style API fill:#f59e0b,stroke:#d97706,color:#fff
    style IK_LLAMA fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style TOOLS fill:#6b7280,stroke:#374151
```

## Environment Variables

```bash
# Server Configuration
PORT=3000
CORS_ORIGIN=http://localhost:3000

# LLM Configuration
LLM_BASE_URL=http://host.docker.internal:8080
TA_AUTH_TOKEN=

# Semantic Memory
MINDBASE_URL=http://host.docker.internal:18003
MINDBASE_TIMEOUT_MS=5000

# Search & Indexing
MEILISEARCH_URL=http://host.docker.internal:7700
MEILISEARCH_KEY=
MEILISEARCH_TIMEOUT_MS=5000

# MCP Servers
CRAWL4AI_MCP_URL=http://host.docker.internal:11235/mcp/sse
SEARXNG_MCP_URL=http://host.docker.internal:3000/mcp
```

## Key Notes

- **host.docker.internal**: Used to access services outside Docker containers
- **ik_llama.cpp**: Runs in router mode, delegates to MelmBox for embeddings/summarization
- **MCP (Model Context Protocol)**: Standardized interface for AI tools
- **Docker networking**: Multiple bridge networks for isolation
- **External services**: RaidBox (SearXNG) and MelmBox (Ollama/MindBase) are on separate LAN segments
