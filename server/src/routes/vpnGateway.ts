/**
 * VPN Proxy routes — per-app HTTPS proxy configuration.
 *
 * Routes outbound internet traffic through a VPN proxy (TLS-wrapped socat
 * on VPS with Let's Encrypt cert) using Bun's native `fetch({ proxy })` option.
 * LAN traffic always goes direct.
 *
 * Available proxy regions (Mullvad via socat TLS wrapper):
 *   US (Phoenix):   https://vps.apehost.net:443
 *   CA (Montreal):  https://vps.apehost.net:8443
 *   NL (Amsterdam): https://vps.apehost.net:8444
 */

import { Hono } from "hono";
import { getProxyConfig, setProxyUrl, setProxyScope, testProxyHealth, PROXY_REGIONS, type ProxyScope } from "../config/proxyConfig.js";

export const vpnGatewayRoutes = new Hono();

// ---------------------------------------------------------------------------
// GET /api/vpn-gateway/proxy — get proxy config (URL, scope, regions)
// ---------------------------------------------------------------------------

vpnGatewayRoutes.get("/vpn-gateway/proxy", (c) => {
  return c.json(getProxyConfig());
});

// ---------------------------------------------------------------------------
// PUT /api/vpn-gateway/proxy — update proxy URL and/or scope
// ---------------------------------------------------------------------------

const VALID_SCOPES: ProxyScope[] = ["all", "web", "llm"];

vpnGatewayRoutes.put("/vpn-gateway/proxy", async (c) => {
  const body = await c.req.json<{ proxyUrl?: string | null; scope?: string }>();

  if (body.proxyUrl !== undefined && body.proxyUrl !== null) {
    let parsed: URL;
    try { parsed = new URL(body.proxyUrl); } catch {
      return c.json({ error: "Invalid proxy URL" }, 400);
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return c.json({ error: "Proxy URL must use http:// or https://" }, 400);
    }
  }
  if (body.proxyUrl !== undefined) setProxyUrl(body.proxyUrl);

  if (body.scope !== undefined) {
    if (!VALID_SCOPES.includes(body.scope as ProxyScope)) {
      return c.json({ error: `Invalid scope: must be one of ${VALID_SCOPES.join(", ")}` }, 400);
    }
    setProxyScope(body.scope as ProxyScope);
  }

  return c.json(getProxyConfig());
});

// ---------------------------------------------------------------------------
// POST /api/vpn-gateway/proxy/test — test proxy connectivity
// Restricted to known region URLs to prevent SSRF.
// ---------------------------------------------------------------------------

const ALLOWED_TEST_URLS = new Set(PROXY_REGIONS.map((r) => r.url));

vpnGatewayRoutes.post("/vpn-gateway/proxy/test", async (c) => {
  const { proxyUrl } = await c.req.json<{ proxyUrl: string }>();
  if (!proxyUrl) return c.json({ ok: false, error: "No proxy URL provided" }, 400);
  if (!ALLOWED_TEST_URLS.has(proxyUrl)) {
    return c.json({ ok: false, error: "Only known proxy regions can be tested" }, 400);
  }
  const result = await testProxyHealth(proxyUrl);
  return c.json(result);
});
