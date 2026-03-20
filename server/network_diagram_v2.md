# Network Topology Diagram

## Overview

```mermaid
flowchart TB
    subgraph EXTERNAL["External Networks"]
        INTERNET[("Internet")]
        style INTERNET fill:#6366f1,stroke:#3730a3,stroke-width:3px,color:#fff
        
        RAIDBOX[RAIDBOX<br/>192.168.20.2]
        style RAIDBOX fill:#f97316,stroke:#92400e,stroke-width:2px,color:#fff,stroke-dasharray: 5 5
        
        MELMBOX[MELMBOX<br/>192.168.30.50<br/>NixOS 25.05]
        style MELMBOX fill:#06b6d4,stroke:#0e7490,stroke-width:2px,color:#fff
    end

    subgraph LOCAL["Local Workstation - BIGBOX"]
        BIGBOX[BIGBOX<br/>192.168.100.200<br/>Ubuntu 25.10<br/>RTX 5070 Ti 16GB<br/>92GB RAM]
        style BIGBOX fill:#10b981,stroke:#065f46,stroke-width:3px,color:#fff
    end

    subgraph DOCKER["Docker Containers"]
        CONTAINER_LLAMA[llama-server<br/>:8080<br/><span style="color:#10b981">● UP</span>]
        style CONTAINER_LLAMA fill:#10b981,stroke:#065f46,stroke-width:2px,color:#fff
    end

    subgraph SERVICES["Host Services"]
        POSTGRES[PostgreSQL<br/>5432]
        NFS[NFS<br/>2049]
        DOCKER[Docker<br/>2375]
        NTP[chrony<br/>123]
    end

    subgraph APPS["Applications"]
        VS_CODE[VS Code]
        BRAVE[Brave Browser]
        ELEMENT[Element Matrix]
    end

    INTERNET --> BRAVE
    BRAVE -.->|UNREACHABLE| RAIDBOX
    MELMBOX --> BIGBOX
    
    BIGBOX -->|eth1| RAIDBOX
    BIGBOX -->|eth1| MELMBOX
    
    BIGBOX --> DOCKER
    DOCKER --> CONTAINER_LLAMA
    
    POSTGRES --> VS_CODE
    NFS --> BRAVE
    VS_CODE --> BRAVE
    VS_CODE --> ELEMENT
    BRAVE --> INTERNET
    
    style BIGBOX fill:#10b981,stroke:#065f46,stroke-width:3px
    style MELMBOX fill:#06b6d4,stroke:#0e7490,stroke-width:2px
    style RAIDBOX fill:#f97316,stroke:#92400e,stroke-width:2px,stroke-dasharray: 5 5
    style CONTAINER_LLAMA fill:#10b981,stroke:#065f46,stroke-width:2px
```

## Network Summary

| Device | IP Address | Network | Status | Role |
|--------|-----------|---------|--------|------|
| **BIGBOX** (Local) | 192.168.100.200/24 | 192.168.100.0/24 | Online | Workstation |
| RAIDBOX | 192.168.20.2 | 192.168.20.0/24 | UNREACHABLE | Network Appliance |
| MELMBOX | 192.168.30.50 | 192.168.30.0/24 | REACHABLE | Inference Server |

## Docker Network Configuration

| Bridge | Subnet | Gateway | Description |
|--------|--------|---------|-------------|
| docker0 | 172.17.0.0/16 | 172.17.0.1 | Default Docker bridge |
| br-83e6bc5103d8 | 172.18.0.0/16 | - | Docker network |
| br-768c07e0a3da | 172.20.0.0/16 | - | Docker network |

## Service Status

### Running Services
- **llama-server**: 8080 (BIGBOX) - ✅ UP
- **Ollama**: 11434 (Melmbox) - ✅ UP
- **MindBase**: 18003 (Melmbox) - ✅ UP
- **Crawl4AI**: 11235 (Melmbox) - ✅ UP

### Unreachable Services
- **SearXNG MCP**: 3000 (Raibox) - ❌ UNREACHABLE
- **Meilisearch**: 7700 (Melmbox) - ❌ DOWN

## Hostname Mapping

| Hostname | IP Address |
|----------|-----------|
| BIGBOX | 127.0.1.1, 192.168.100.200 |
| RAIDBOX | 192.168.20.2 |
| MELMBOX | 192.168.30.50 |