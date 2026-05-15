import { useState } from "react";
import { Button, Modal } from "@bonobo/ui";
import { IconPlus } from "@tabler/icons-react";
import { useHosts } from "../../../hooks/hosts/useHosts.js";
import { useHostHealth } from "../../../hooks/hosts/useHostHealth.js";
import { SettingsSkeleton } from "../shared/SettingsSkeleton.js";
import { HostCard } from "./HostCard.js";
import { AddHostWizard } from "./AddHostWizard.js";
import classes from "./HostsPanel.module.css";

/**
 * Hosts tab — Settings drawer → Hosts rail item. Empty state shows a
 * prominent "+ Add host" CTA so fresh installs have a clear path forward.
 * Populated state lists one `<HostCard>` per host with a compact
 * "+ Add host" button at the bottom.
 *
 * The "+ Add host" CTA opens an in-panel `<AddHostWizard>` modal. The
 * wizard is internally owned (rather than driven by a parent
 * `onOpenWizard` prop) so callers don't have to plumb extra state through
 * the Settings drawer.
 *
 * Live status pulses come from `useHostHealth`, which subscribes to
 * `/api/system/host-health` SSE. The hook handles reconnect on its own.
 */
export function HostsPanel() {
  const { hosts, loading, refresh, remove } = useHosts();
  const health = useHostHealth();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  function openWizard() {
    setWizardOpen(true);
  }

  function closeWizard() {
    setWizardOpen(false);
  }

  async function onWizardComplete() {
    await refresh();
  }

  if (loading) {
    return <SettingsSkeleton label="Loading hosts" />;
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleDelete(id: string, label: string) {
    if (!confirm(`Delete host "${label}"? This cannot be undone.`)) return;
    try {
      await remove(id);
    } catch (err) {
      console.error("[HostsPanel] delete failed:", err);
      alert(`Failed to delete host: ${(err as Error).message}`);
    }
  }

  if (hosts.length === 0) {
    return (
      <>
        <div className={classes.empty}>
          <h2 className={classes.emptyTitle}>No hosts added yet</h2>
          <p className={classes.emptyBody}>
            Add an inference server, vector DB, or other service so the app
            can reach external capabilities.
          </p>
          <Button onClick={openWizard} leftSection={<IconPlus size={14} />}>
            Add host
          </Button>
        </div>
        {wizardOpen && (
          <Modal
            opened
            onClose={closeWizard}
            title="Add host"
            size="lg"
          >
            <AddHostWizard
              onClose={closeWizard}
              onComplete={onWizardComplete}
            />
          </Modal>
        )}
      </>
    );
  }

  return (
    <div className={classes.root}>
      {hosts.map((host) => (
        <HostCard
          key={host.id}
          host={host}
          health={health[host.id] ?? []}
          collapsed={collapsed[host.id] ?? false}
          onToggleCollapse={() =>
            setCollapsed((prev) => ({
              ...prev,
              [host.id]: !(prev[host.id] ?? false),
            }))
          }
          onDelete={() => handleDelete(host.id, host.label)}
          onRefresh={handleRefresh}
          refreshing={refreshing}
        />
      ))}
      <div className={classes.addBtnRow}>
        <Button
          onClick={openWizard}
          size="xs"
          leftSection={<IconPlus size={12} />}
        >
          Add host
        </Button>
      </div>
      {wizardOpen && (
        <Modal opened onClose={closeWizard} title="Add host" size="lg">
          <AddHostWizard
            onClose={closeWizard}
            onComplete={onWizardComplete}
          />
        </Modal>
      )}
    </div>
  );
}
