import { useEffect, useState } from "react";
import { fetchJson } from "../services/api";
import { useSettingsStore } from "../stores/settingsStore.js";
import { useUIStore } from "../stores/uiStore.js";

/** Track VPN proxy state (proxy URL configured = protected). */
export function useVpnGateway() {
  const authToken = useSettingsStore((s) => s.authToken);
  const proxyChangedSeq = useUIStore((s) => s.proxyChangedSeq);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!authToken) return;
    fetchJson<{ proxyUrl: string | null }>("/api/vpn-gateway/proxy")
      .then((data) => { if (data) setProxyUrl(data.proxyUrl); })
      .catch(() => {});
  }, [authToken, proxyChangedSeq]);

  const proxyActive = !!proxyUrl;

  return { proxyActive, proxyUrl };
}
