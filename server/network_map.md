# Network Topology Map

## Overview
Network discovered from BIGBOX (192.168.100.200) with multiple subnets and containers.

## Network Diagram

```mermaid
graph TB
    subgraph "External Network"
        GW[192.168.100.1<br/>Gateway]
    end

    subgraph "Main Subnet - 192.168.100.0/24"
        BIGBOX[192.168.100.200<br/>BIGBOX<br/>eth0:9c:6b:00:aa:e2:de<br/>Current Host]
    end

    subgraph "RAIDBOX Subnet - 192.168.20.0/24"
        R1[192.168.20.1]
        RAIDBOX[192.168.20.2<br/>RAIDBOX]
        R3[192.168.20.3]
    end

    subgraph "MELMBOX Subnet - 192.168.30.0/24"
        M1[192.168.30.1]
        MELMBOX[192.168.30.50<br/>MELMBOX]
    end

    subgraph "Docker Networks"
        DOCKER_NET[172.17.0.0/16<br/>docker0<br/>Status: DOWN]
        BRIDGE1[172.18.0.0/16<br/>br-83e6bc5103d8<br/>Status: DOWN]
        BRIDGE2[172.20.0.0/16<br/>br-768c07e0a3da<br/>Status: UP]
    end

    BIGBOX -->|eth1| GW
    GW -.->|"Unknown routing| " R1
    R1 -.-> RAIDBOX
    R1 -.-> R3
    BIGBOX -.-> M1
    M1 -.-> MELMBOX
    BIGBOX --> DOCKER_NET
    BIGBOX --> BRIDGE1
    BIGBOX --> BRIDGE2
```

## Host Inventory

| Hostname | IP Address | Subnet | MAC Address | Status |
|----------|------------|--------|-------------|--------|
| BIGBOX | 192.168.100.200 | 192.168.100.0/24 | 9c:6b:00:aa:e2:de | UP |
| RAIDBOX | 192.168.20.2 | 192.168.20.0/24 | - | UP |
| MELMBOX | 192.168.30.50 | 192.168.30.0/24 | - | UP |
| 192.168.20.1 | 192.168.20.1 | 192.168.20.0/24 | - | UP |
| 192.168.20.3 | 192.168.20.3 | 192.168.20.0/24 | - | UP |
| 192.168.30.1 | 192.168.30.1 | 192.168.30.0/24 | - | UP |

## Local Network Interfaces

| Interface | IP Address | MAC Address | Status |
|-----------|------------|-------------|--------|
| lo | 127.0.0.1/8 | - | UP |
| eth0 | 192.168.20.200/24 | 9c:6b:00:aa:e2:de | UP |
| eth1 | 192.168.100.200/24 | ae:c7:18:04:78:c3 | UP |
| wlp10s0 | - | 84:9e:56:56:15:4b | DOWN |

## Docker Containers

| Network | Gateway | Status |
|---------|---------|--------|
| docker0 | 172.17.0.1 | DOWN |
| br-83e6bc5103d8 | 172.18.0.1 | DOWN |
| br-768c07e0a3da | 172.20.0.1 | UP |

## Routing Table Summary

```
default via 192.168.100.1 dev eth1
172.17.0.0/16 via docker0
172.18.0.0/16 via br-83e6bc5103d8
172.20.0.0/16 via br-768c07e0a3da
192.168.100.0/24 via eth1
```

## Notes
- Current host (BIGBOX) is on 192.168.100.200
- Gateway is at 192.168.100.1
- Three known hosts in /etc/hosts: RAIDBOX (192.168.20.2), MELMBOX (192.168.30.50)
- Multiple Docker bridge networks detected
- Wireless interface (wlp10s0) is down