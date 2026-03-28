/**
 * Authentication service — simple bearer token auth.
 *
 * On first start, generates a random token and saves it to .auth-token.
 * All HTTP and WebSocket requests must include this token.
 */

import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { timingSafeEqual } from "crypto";

const TOKEN_FILE = join(import.meta.dir, "../../.auth-token");
const TOKEN_BYTES = 32; // 256-bit token

let authToken: string | null = null;

/**
 * Initialize auth: load or generate the auth token.
 * Call once at server startup.
 */
export function initAuth(): string {
  // Allow override via env var
  if (process.env.TA_AUTH_TOKEN) {
    authToken = process.env.TA_AUTH_TOKEN;
    return authToken;
  }

  // Load existing token or generate new one
  if (existsSync(TOKEN_FILE)) {
    authToken = readFileSync(TOKEN_FILE, "utf-8").trim();
    if (authToken.length > 0) return authToken;
  }

  // Generate new token
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  authToken = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  writeFileSync(TOKEN_FILE, authToken + "\n", { mode: 0o600 });
  console.log(`\n  Auth token generated and saved to .auth-token`);
  console.log(`  Token: ${authToken}\n`);

  return authToken;
}

/**
 * Validate a bearer token from an HTTP request or WS query param.
 */
export function validateToken(token: string | null | undefined): boolean {
  if (!authToken || !token) return false;
  // Constant-time comparison to prevent timing attacks
  const a = Buffer.from(token);
  const b = Buffer.from(authToken);
  if (a.length !== b.length) {
    // Pad shorter buffer to prevent timingSafeEqual throwing, still constant-time
    const maxLen = Math.max(a.length, b.length);
    const padA = Buffer.alloc(maxLen);
    const padB = Buffer.alloc(maxLen);
    a.copy(padA);
    b.copy(padB);
    return timingSafeEqual(padA, padB); // will be false due to different content
  }
  return timingSafeEqual(a, b);
}

/**
 * Extract bearer token from Authorization header.
 */
export function extractBearerToken(authHeader: string | null | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/**
 * Extract token from WebSocket URL query parameter.
 * @deprecated Auth tokens are now sent as the first WebSocket message instead of via URL params.
 */
export function extractWsToken(url: URL): string | null {
  return url.searchParams.get("token");
}

/**
 * Read the dev auth token from the .auth-token file.
 * Returns null in production or if the file is missing/empty.
 */
export function getDevAuthToken(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  try {
    if (existsSync(TOKEN_FILE)) {
      return readFileSync(TOKEN_FILE, "utf-8").trim() || null;
    }
  } catch {
    // Ignore read errors — token is optional
  }
  return null;
}
