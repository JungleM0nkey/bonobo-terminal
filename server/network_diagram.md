# Network Diagram

```mermaid
flowchart TD
    %% Network Segments
    LAN["192.168.20.0/24 - RAID Segment"]
    DEV["192.168.30.0/24 - Development Segment"]

    %% Nodes
    RAIDBOX["RAIDBOX<br/>192.168.20.2"]
    BIGBOX["BIGBOX<br/>192.168.20.1<br/>(localhost)"]
    MELMBOX["MELMBOX<br/>192.168.30.50"]

    %% Connections
    LAN ---|"Internal Network"| RAIDBOX
    LAN ---|"Internal Network"| BIGBOX
    DEV ---|"Internal Network"| MELMBOX

    %% Cross-segment communication
    RAIDBOX <-->|Network Traffic| MELMBOX
    BIGBOX <-->|Network Traffic| MELMBOX

    %% Styling
    classDef raid fill:#e1f5fe,stroke:#01579b,stroke-width:2px
    classDef dev fill:#fff3e0,stroke:#e65100,stroke-width:2px
    classDef network fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px

    class RAIDBOX raid
    class DEV dev
    class LAN network
    class DEV network
```

## Network Configuration Summary

### Identified Hosts:
- **BIGBOX** (192.168.20.1) - Localhost
- **RAIDBOX** (192.168.20.2) - Storage server
- **MELMBOX** (192.168.30.50) - Development server

### Network Segments:
- **192.168.20.0/24** - RAID/Storage segment
- **192.168.30.0/24** - Development segment

Would you like me to:
1. Create a more detailed diagram with specific services?
2. Add firewall rules visualization?
3. Include DNS resolution flow?
4. Create a subnet topology diagram?