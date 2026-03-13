# Network Diagram

## Host Overview

**Host:** BIGBOX  
**IP Address:** 192.168.100.200/24  
**Hostname:** BIGBOX

---

## Network Topology

```mermaid
graph TB
    subgraph "External Network"
        ISP["ISP Gateway<br/>192.168.100.1"]
    end

    subgraph "Internal Network - 192.168.100.0/24"
        BIGBOX["BIGBOX<br/>192.168.100.200<br/>eth1: 192.168.100.200/24"]
        RAIDBOX["RAIDBOX<br/>192.168.20.2<br/>RAID array server"]
        MELMBOX["MELMBOX<br/>192.168.30.50<br/>MEL server"]
        UNKNOWN1["Unknown Host<br/>192.168.100.167"]
        UNKNOWN2["Unknown Host<br/>192.168.100.133"]
        UNKNOWN3["Unknown Host<br/>192.168.100.179"]
        OTHER1["Other Device<br/>192.168.88.1"]
    end

    subgraph "Docker Networks"
        DOCKER_BRIDGE["docker0<br/>172.17.0.0/16<br/>IP: 172.17.0.1<br/>State: linkdown"]
        BR_768C["br-768c07e0a3da<br/>172.20.0.0/16<br/>IP: 172.20.0.1<br/>State: UP"]
        BR_83E6["br-83e6bc5103d8<br/>172.18.0.0/16<br/>IP: 172.18.0.1<br/>State: DOWN"]
    end

    BIGBOX -->|"eth1"| ISP
    BIGBOX -->|"eth1"| RAIDBOX
    BIGBOX -->|"eth1"| MELMBOX
    BIGBOX -->|"eth1"| UNKNOWN1
    BIGBOX -->|"eth1"| UNKNOWN2
    BIGBOX -->|"eth1"| UNKNOWN3
    BIGBOX -->|"eth1"| OTHER1

    BIGBOX -.->|Docker 0| DOCKER_BRIDGE
    BIGBOX -.->|Bridge| BR_768C
    BIGBOX -.->|Bridge| BR_83E6

    DOCKER_BRIDGE -.->|veth pair| CONTAINER_1["Container"]
    BR_768C -.->|veth pair| CONTAINER_2["Container"]
```

---

## Network Interfaces

| Interface | Type | IP Address | State | Description |
|-----------|------|------------|-------|-------------|
| lo | Loopback | 127.0.0.1/8 | UNKNOWN | Localhost |
| eth0 | Ethernet | - | UP | Secondary NIC (no IP) |
| eth1 | Ethernet | 192.168.100.200/24 | UP | Primary network interface |
| enx3c18a0749f49 | Ethernet | - | UP | Secondary NIC (no IP) |
| enx00e04c40cef2 | Ethernet | - | UP | Secondary NIC (no IP) |
| wlp10s0 | Wireless | - | DOWN | WiFi interface (no carrier) |
| docker0 | Bridge | 172.17.0.1/16 | DOWN | Docker default bridge |
| br-768c07e0a3da | Bridge | 172.20.0.1/16 | UP | Docker bridge (active) |
| br-83e6bc5103d8 | Bridge | 172.18.0.1/16 | DOWN | Docker bridge (inactive) |

---

## Routing Table

```
Destination        Gateway         Genmask         Flags Metric Iface
default            192.168.100.1   0.0.0.0         UG    100   eth1
172.17.0.0/16      -               255.255.0.0     U     0     docker0
172.18.0.0/16      -               255.255.0.0     U     0     br-83e6bc5103d8
172.20.0.0/16      -               255.255.0.0     U     0     br-768c07e0a3da
192.168.100.0/24   -               255.255.255.0   U     100   eth1
```

---

## DNS Configuration

- **Primary DNS:** 192.168.100.1
- **Secondary DNS:** 1.1.1.1
- **Resolver:** systemd-resolved (stub mode)
- **Search domains:** (none configured)

---

## Known Hosts on Network

| IP Address | Hostname | MAC Address | Status |
|------------|----------|-------------|--------|
| 192.168.100.1 | Gateway | f4:1e:57:37:09:fa | REACHABLE |
| 192.168.20.2 | RAIDBOX | 90:09:d0:4d:4f:74 | STALE |
| 192.168.30.50 | MELMBOX | - | STALE |
| 192.168.100.167 | - | ec:b5:fa:a1:68:81 | STALE |
| 192.168.100.133 | - | b2:68:df:0a:74:44 | STALE |
| 192.168.100.179 | - | c4:98:5c:b7:c4:59 | STALE |
| 192.168.88.1 | - | f4:1e:57:37:09:fa | STALE |

---

## Notes

- The host BIGBOX acts as a gateway between multiple network segments
- Docker containers use virtual bridges (docker0, br-768c07e0a3da, br-83e6bc5103d8)
- eth1 is the primary active interface with default routing
- Three Docker bridges exist, but only one (br-768c07e0a3da) is currently UP
- WiFi interface (wlp10s0) is down with no carrier signal