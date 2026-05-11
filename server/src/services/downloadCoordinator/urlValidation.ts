/**
 * URL validation for the DownloadCoordinator.
 *
 * Ported verbatim from the legacy downloadManager.ts. Rejects URLs targeting
 * private / internal networks or non-HTTP(S) schemes so the coordinator never
 * issues a request that could be used to reach loopback, RFC-1918, or cloud
 * metadata endpoints.
 */

export function validateUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid URL");
  }

  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") {
    throw new Error(`Blocked URL scheme: ${scheme}`);
  }

  const hostname = parsed.hostname.toLowerCase();

  // Block obvious names
  if (hostname === "localhost" || hostname === "::1" || hostname === "0.0.0.0") {
    throw new Error("Downloads from localhost/loopback are not allowed");
  }

  // Block IPv6 loopback in bracket form
  if (hostname === "[::1]") {
    throw new Error("Downloads from localhost/loopback are not allowed");
  }

  // Check IPv4 private ranges
  const ipv4Match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 127 ||                         // 127.0.0.0/8
      a === 10 ||                           // 10.0.0.0/8
      (a === 172 && b >= 16 && b <= 31) ||  // 172.16.0.0/12
      (a === 192 && b === 168) ||           // 192.168.0.0/16
      (a === 169 && b === 254) ||           // 169.254.0.0/16 (link-local / cloud metadata)
      a === 0                               // 0.0.0.0/8
    ) {
      throw new Error("Downloads from private/internal IP addresses are not allowed");
    }
  }
}
