import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconX, IconActivity, IconChevronRight } from "@tabler/icons-react";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";
import classes from "./ResourcesOverlay.module.css";

// ---------------------------------------------------------------------------
// Types (mirrors backend SystemResourcesPayload)
// ---------------------------------------------------------------------------

interface ProcessInfo {
  name: string;
  value: number;
  unit: "KB" | "MiB";
}

interface HostMetrics {
  label: string;
  hostname?: string;
  error?: string;
  cpu?: {
    usagePercent: number;
    loadAvg1: number;
    cores: number;
    tempC?: number;
  };
  memory?: {
    usedBytes: number;
    totalBytes: number;
    usedPercent: number;
    topProcesses?: ProcessInfo[];
  };
  gpu?: {
    name: string;
    vramUsedMB: number;
    vramTotalMB: number;
    utilPercent: number;
    tempC: number;
    topProcesses?: ProcessInfo[];
  };
  disk?: {
    usedGB: number;
    totalGB: number;
    usedPercent: number;
  };
  network?: {
    rxBytesTotal: number;
    txBytesTotal: number;
  };
  collectedAt: number;
}

interface ResourcesPayload {
  hosts: HostMetrics[];
  collectedAt: number;
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function formatBytes(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(0)} KB`;
  return `${bytes} B`;
}

function formatRate(bps: number): string {
  if (bps >= 1e9) return `${(bps / 1e9).toFixed(1)} GB/s`;
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(1)} MB/s`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(0)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

function barClass(pct: number): string {
  if (pct >= 85) return classes.barHigh;
  if (pct >= 60) return classes.barMed;
  return classes.barLow;
}

// ---------------------------------------------------------------------------
// Format process value for display
// ---------------------------------------------------------------------------

function formatProcessValue(proc: ProcessInfo): string {
  if (proc.unit === "MiB") {
    return proc.value >= 1024
      ? `${(proc.value / 1024).toFixed(1)} GB`
      : `${proc.value} MB`;
  }
  // KB
  if (proc.value >= 1048576) return `${(proc.value / 1048576).toFixed(1)} GB`;
  if (proc.value >= 1024) return `${(proc.value / 1024).toFixed(0)} MB`;
  return `${proc.value} KB`;
}

// ---------------------------------------------------------------------------
// MetricRow
// ---------------------------------------------------------------------------

function MetricRow({
  label,
  value,
  pct,
  processes,
}: {
  label: string;
  value: string;
  pct?: number;
  processes?: ProcessInfo[];
}) {
  const [expanded, setExpanded] = useState(false);
  const expandable = processes && processes.length > 0;

  return (
    <div className={expandable ? classes.metricRowExpandable : undefined}>
      <div
        className={`${classes.metricRow} ${expandable ? classes.metricRowClickable : ""}`}
        onClick={expandable ? () => setExpanded((v) => !v) : undefined}
      >
        <IconChevronRight
          size={9}
          stroke={2}
          className={`${classes.chevron} ${expanded ? classes.chevronOpen : ""} ${!expandable ? classes.chevronHidden : ""}`}
        />
        <span className={classes.metricLabel}>{label}</span>
        {pct !== undefined && (
          <div className={classes.metricBarWrap}>
            <div
              className={`${classes.metricBar} ${barClass(pct)}`}
              style={{ width: `${Math.min(100, pct)}%` }}
            />
          </div>
        )}
        <span className={classes.metricValue}>{value}</span>
      </div>
      {expandable && expanded && (
        <div className={classes.processList}>
          {processes.map((proc) => (
            <div key={proc.name} className={classes.processRow}>
              <span className={classes.processName}>{proc.name}</span>
              <span className={classes.processValue}>{formatProcessValue(proc)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// HostCard
// ---------------------------------------------------------------------------

interface PrevNetwork {
  rx: number;
  tx: number;
  ts: number;
}

function HostCard({
  host,
  prevNet,
}: {
  host: HostMetrics;
  prevNet?: PrevNetwork;
}) {
  if (host.error) {
    return (
      <div className={classes.hostCard}>
        <div className={classes.hostHeader}>
          <div className={`${classes.hostDot} ${classes.hostDotError}`} />
          <span className={classes.hostLabel}>{host.label}</span>
          {host.hostname && host.hostname !== host.label && (
            <span className={classes.hostHostname}>{host.hostname}</span>
          )}
        </div>
        <div className={classes.hostError}>{host.error}</div>
      </div>
    );
  }

  // Network rates
  let rxRate = "";
  let txRate = "";
  if (host.network && prevNet && prevNet.ts > 0) {
    const dt = (host.collectedAt - prevNet.ts) / 1000;
    if (dt > 0) {
      rxRate = formatRate((host.network.rxBytesTotal - prevNet.rx) / dt);
      txRate = formatRate((host.network.txBytesTotal - prevNet.tx) / dt);
    }
  }

  return (
    <div className={classes.hostCard}>
      <div className={classes.hostHeader}>
        <div className={`${classes.hostDot} ${classes.hostDotOk}`} />
        <span className={classes.hostLabel}>{host.label}</span>
        {host.hostname && host.hostname !== host.label && (
          <span className={classes.hostHostname}>{host.hostname}</span>
        )}
      </div>
      <div className={classes.metricsGrid}>
        {host.cpu && (
          <MetricRow
            label="cpu"
            pct={host.cpu.usagePercent}
            value={`${host.cpu.usagePercent}% (${host.cpu.loadAvg1.toFixed(1)} / ${host.cpu.cores})${host.cpu.tempC != null ? ` ${host.cpu.tempC}\u00B0C` : ""}`}
          />
        )}
        {host.memory && (
          <MetricRow
            label="ram"
            pct={host.memory.usedPercent}
            value={`${formatBytes(host.memory.usedBytes)} / ${formatBytes(host.memory.totalBytes)}`}
            processes={host.memory.topProcesses}
          />
        )}
        {host.gpu && (
          <>
            <MetricRow
              label="gpu"
              pct={host.gpu.utilPercent}
              value={`${host.gpu.utilPercent}% ${host.gpu.tempC}\u00B0C`}
            />
            <MetricRow
              label="vram"
              pct={Math.round((host.gpu.vramUsedMB / host.gpu.vramTotalMB) * 100)}
              value={`${host.gpu.vramUsedMB} / ${host.gpu.vramTotalMB} MB`}
              processes={host.gpu.topProcesses}
            />
          </>
        )}
        {host.disk && (
          <MetricRow
            label="disk"
            pct={host.disk.usedPercent}
            value={`${host.disk.usedGB} / ${host.disk.totalGB} GB`}
          />
        )}
        {host.network && (rxRate || txRate) && (
          <MetricRow
            label="net"
            value={`\u2193 ${rxRate}  \u2191 ${txRate}`}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// useDrag — lightweight drag hook using left/top positioning
// ---------------------------------------------------------------------------

function useDrag() {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origLeft: number; origTop: number } | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    // On first drag, capture current rendered position
    const el = overlayRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const currentLeft = pos?.left ?? rect.left;
    const currentTop = pos?.top ?? rect.top;

    dragRef.current = { startX: e.clientX, startY: e.clientY, origLeft: currentLeft, origTop: currentTop };
  }, [pos]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos({
      left: dragRef.current.origLeft + dx,
      top: dragRef.current.origTop + dy,
    });
  }, []);

  const onPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  return { pos, overlayRef, onPointerDown, onPointerMove, onPointerUp };
}

// ---------------------------------------------------------------------------
// ResourcesOverlay
// ---------------------------------------------------------------------------

const POLL_INTERVAL = 5000;

export function ResourcesOverlay() {
  const open = useAppStore((s) => s.resourcesOpen);
  const toggle = useAppStore((s) => s.toggleResources);

  const [data, setData] = useState<ResourcesPayload | null>(null);
  const [prevNet, setPrevNet] = useState<Map<string, PrevNetwork>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);

  // Ref holds the "next" prev snapshot; state holds the render-stable one
  const nextPrevRef = useRef<Map<string, PrevNetwork>>(new Map());

  const { pos, overlayRef, onPointerDown, onPointerMove, onPointerUp } = useDrag();

  const fetchMetrics = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiFetch("/api/system/resources");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload: ResourcesPayload = await res.json();

      // Promote the previous "next" to be the render-visible prev
      setPrevNet(nextPrevRef.current);

      // Build new "next" from current readings
      const next = new Map<string, PrevNetwork>();
      for (const host of payload.hosts) {
        if (host.network) {
          next.set(host.label, {
            rx: host.network.rxBytesTotal,
            tx: host.network.txBytesTotal,
            ts: host.collectedAt,
          });
        }
      }
      nextPrevRef.current = next;

      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      // Reset state when closed
      setData(null);
      setError(null);
      setPrevNet(new Map());
      nextPrevRef.current = new Map();
      return;
    }

    setEntering(true);
    const raf = requestAnimationFrame(() => setEntering(false));
    fetchMetrics();
    const id = setInterval(fetchMetrics, POLL_INTERVAL);
    return () => {
      clearInterval(id);
      cancelAnimationFrame(raf);
    };
  }, [open, fetchMetrics]);

  if (!open) return null;

  // Before first drag: anchor bottom-right. After drag: use absolute left/top.
  const style: React.CSSProperties = pos
    ? { left: pos.left, top: pos.top }
    : { right: 16, bottom: 120 };

  return createPortal(
    <div
      ref={overlayRef}
      className={classes.overlay}
      style={style}
      data-entering={entering || undefined}
    >
      <div
        className={classes.header}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <IconActivity size={12} stroke={1.5} />
        <span className={classes.headerTitle}>Resources</span>
        <span className={classes.liveBadge}>
          <span className={classes.liveDot} />
          live
        </span>
        <button className={classes.closeBtn} onClick={toggle} title="Close">
          <IconX size={12} />
        </button>
      </div>

      {!data && loading && (
        <div className={classes.loading}>Collecting metrics...</div>
      )}

      {error && !data && (
        <div className={classes.loading}>{error}</div>
      )}

      {data?.hosts.map((host) => (
        <HostCard
          key={host.label}
          host={host}
          prevNet={prevNet.get(host.label)}
        />
      ))}
    </div>,
    document.body,
  );
}
