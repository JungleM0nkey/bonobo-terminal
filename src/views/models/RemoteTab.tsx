import { useEffect, useMemo, useState } from "react";
import { ActionIcon, Button, Modal, PasswordInput, Tabs, Tooltip } from "@bonobo/ui";
import {
  IconAlertTriangle,
  IconDeviceFloppy,
  IconKey,
  IconKeyOff,
  IconPencil,
  IconRosetteDiscountCheck,
  IconShieldCheck,
  IconX,
} from "@tabler/icons-react";
import type { ProviderId, RemoteProvider } from "@bonobo/shared-schemas";
import { useRemoteModelsStore } from "../../stores/remoteModelsStore.js";
import { RemoteCatalogPanel } from "./components/RemoteCatalogPanel.js";
import { ProviderAvatar } from "./components/ProviderAvatar.js";
import { PanelLoading } from "../../components/shared/PanelLoading.js";
import classes from "./RemoteTab.module.css";

/**
 * Remote-models tab — peer of Browse / Installed / Updates inside the
 * Models page. Top-level Tabs scope the catalog to a single provider at a
 * time, then defer to <RemoteCatalogPanel> for the search/enable/refresh
 * surface.
 */
export function RemoteTab() {
  const providers = useRemoteModelsStore((s) => s.providers);
  const providersLoading = useRemoteModelsStore((s) => s.providersLoading);
  const loadProviders = useRemoteModelsStore((s) => s.loadProviders);
  const [activeProviderId, setActiveProviderId] = useState<ProviderId | null>(null);

  useEffect(() => {
    if (providers.length === 0 && !providersLoading) {
      void loadProviders();
    }
  }, [providers.length, providersLoading, loadProviders]);

  // Default the tab selection to the first provider once the list loads.
  useEffect(() => {
    if (activeProviderId === null && providers.length > 0) {
      setActiveProviderId(providers[0].providerId);
    }
  }, [activeProviderId, providers]);

  const activeProvider = useMemo<RemoteProvider | null>(
    () =>
      activeProviderId
        ? providers.find((p) => p.providerId === activeProviderId) ?? null
        : null,
    [activeProviderId, providers],
  );

  if (providersLoading && providers.length === 0) {
    return <PanelLoading variant="list" rows={4} rowHeight={56} />;
  }
  if (providers.length === 0) {
    return (
      <div className={classes.bootEmpty}>
        Couldn’t reach the remote-models service. Check the server logs.
      </div>
    );
  }

  return (
    <div className={classes.root}>
      <Tabs
        value={activeProviderId ?? providers[0].providerId}
        onChange={(v) => v && setActiveProviderId(v as ProviderId)}
        className={classes.providerTabs}
      >
        <Tabs.List>
          {providers.map((p) => (
            <Tabs.Tab
              key={p.providerId}
              value={p.providerId}
              leftSection={
                <span
                  className={`${classes.tabAvatar} ${
                    p.keySet ? classes.tabAvatarOk : classes.tabAvatarMissing
                  }`}
                  title={p.keySet ? "API key set" : "No API key"}
                >
                  <ProviderAvatar provider={p} size={16} />
                </span>
              }
            >
              {p.displayName}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>

      {activeProvider && (
        <ProviderSection
          // Reset internal panel state when the provider changes.
          key={activeProvider.providerId}
          provider={activeProvider}
        />
      )}
    </div>
  );
}

interface ProviderSectionProps {
  provider: RemoteProvider;
}

function ProviderSection({ provider }: ProviderSectionProps) {
  const setApiKey = useRemoteModelsStore((s) => s.setApiKey);
  const [keyInput, setKeyInput] = useState("");
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  // When `keySet` is true we show a masked summary above the input until the
  // user clicks Edit — avoids surprising a saved-key user with an empty field.
  const [editing, setEditing] = useState(false);
  // `validated` gates the Save button. Validation is a client-side shape
  // check (trimmed length ≥ 16, no internal whitespace) since the providers
  // we support don't expose a cheap "ping with this key" endpoint.
  const [validated, setValidated] = useState(false);
  const [validateError, setValidateError] = useState<string | null>(null);

  const openKeyModal = (): void => {
    setKeyInput("");
    setEditing(!provider.keySet);
    setValidated(false);
    setValidateError(null);
    setKeyModalOpen(true);
  };

  const closeKeyModal = (): void => {
    if (keyBusy) return;
    setKeyModalOpen(false);
    setKeyInput("");
    setEditing(false);
    setValidated(false);
    setValidateError(null);
  };

  const startEditing = (): void => {
    setEditing(true);
    setKeyInput("");
    setValidated(false);
    setValidateError(null);
  };

  const handleValidate = (): void => {
    const trimmed = keyInput.trim();
    if (trimmed.length < 16) {
      setValidated(false);
      setValidateError("API keys are usually at least 16 characters.");
      return;
    }
    if (/\s/.test(trimmed)) {
      setValidated(false);
      setValidateError("Key contains whitespace — check for stray newlines.");
      return;
    }
    setValidateError(null);
    setValidated(true);
  };

  const handleSaveKey = async (): Promise<void> => {
    const trimmed = keyInput.trim();
    if (!trimmed || !validated) return;
    setKeyBusy(true);
    try {
      await setApiKey(provider.providerId, trimmed);
      setKeyInput("");
      setEditing(false);
      setValidated(false);
      setKeyModalOpen(false);
    } finally {
      setKeyBusy(false);
    }
  };

  const keyTooltip = provider.keySet
    ? `Replace API key (${provider.apiKeyEnv})`
    : `Set API key (${provider.apiKeyEnv})`;

  return (
    <section className={classes.section}>
      <header className={classes.sectionHeader}>
        <ProviderAvatar provider={provider} size={28} />
        <h2 className={classes.sectionTitle}>{provider.displayName}</h2>
        <Tooltip label={keyTooltip}>
          <ActionIcon
            variant="subtle"
            size="sm"
            color={provider.keySet ? "green" : "yellow"}
            onClick={openKeyModal}
            aria-label={keyTooltip}
          >
            {provider.keySet ? <IconKey size={14} /> : <IconKeyOff size={14} />}
          </ActionIcon>
        </Tooltip>
      </header>

      <Modal
        opened={keyModalOpen}
        onClose={closeKeyModal}
        size="md"
        title={
          <span className={classes.modalTitle}>
            <IconKey size={14} />
            Provider API Key
            <span className={classes.modalProvider}>· {provider.displayName}</span>
          </span>
        }
      >
        <div className={classes.modalBody}>
          {provider.keySet && (
            <div className={classes.currentKeyRow}>
              <span className={classes.currentKeyLabel}>Current</span>
              <code className={classes.currentKeyMask}>••••••••••••••••</code>
              <Tooltip label={editing ? "Cancel edit" : "Replace key"}>
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  color="gray"
                  onClick={() => {
                    if (editing) {
                      setEditing(false);
                      setKeyInput("");
                      setValidated(false);
                      setValidateError(null);
                    } else {
                      startEditing();
                    }
                  }}
                  disabled={keyBusy}
                  aria-label={editing ? "Cancel edit" : "Replace key"}
                >
                  {editing ? <IconX size={14} /> : <IconPencil size={14} />}
                </ActionIcon>
              </Tooltip>
            </div>
          )}
          {(editing || !provider.keySet) && (
            <>
              <div className={classes.keyEditRow}>
                <PasswordInput
                  size="sm"
                  visibilityToggle={false}
                  placeholder="API key"
                  value={keyInput}
                  onChange={(e) => {
                    setKeyInput(e.currentTarget.value);
                    if (validated) setValidated(false);
                    if (validateError) setValidateError(null);
                  }}
                  disabled={keyBusy}
                  autoFocus
                />
                <Tooltip label={validated ? "Key looks valid" : "Validate key"}>
                  <ActionIcon
                    variant={validated ? "filled" : "subtle"}
                    size="lg"
                    color={validated ? "green" : "gray"}
                    onClick={handleValidate}
                    disabled={keyBusy || keyInput.trim().length === 0}
                    aria-label={validated ? "Key looks valid" : "Validate key"}
                  >
                    {validated ? (
                      <IconRosetteDiscountCheck size={18} />
                    ) : (
                      <IconShieldCheck size={18} />
                    )}
                  </ActionIcon>
                </Tooltip>
              </div>
              {validateError && (
                <div className={classes.keyValidationError}>
                  <IconAlertTriangle size={12} />
                  <span>{validateError}</span>
                </div>
              )}
            </>
          )}
        </div>
        <Modal.Footer>
          <Button
            size="sm"
            variant="subtle"
            leftSection={<IconX size={14} />}
            onClick={closeKeyModal}
            disabled={keyBusy}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            variant="filled"
            leftSection={<IconDeviceFloppy size={14} />}
            onClick={() => void handleSaveKey()}
            loading={keyBusy}
            disabled={keyBusy || !validated || !(editing || !provider.keySet)}
          >
            Save
          </Button>
        </Modal.Footer>
      </Modal>

      <RemoteCatalogPanel provider={provider} />
    </section>
  );
}
