/**
 * Self-signed TLS cert lifecycle for local-dev HTTPS.
 *
 * Single source of truth used by both the `scripts/ensure-tls.ts` CLI
 * (run before vite/server boot) and the `POST /api/system/tls/provision`
 * route (Settings → Network "Provision cert" button).
 *
 * Cert + key live at `~/.bonobo-terminal/tls/{cert.pem,key.pem}`.
 * ECDSA P-256, 2-year validity. SAN list is auto-computed from the
 * machine's IPv4 NICs plus `localhost` / `127.0.0.1` / `::1`.
 */

// `reflect-metadata` is a runtime dep of @peculiar/x509 (via tsyringe DI).
// Must be imported BEFORE the x509 package so its decorators register.
import "reflect-metadata";

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import { createHash, webcrypto } from "node:crypto";

import * as x509 from "@peculiar/x509";

x509.cryptoProvider.set(webcrypto as unknown as Crypto);

const TLS_DIR = join(homedir(), ".bonobo-terminal", "tls");
export const CERT_PATH = join(TLS_DIR, "cert.pem");
export const KEY_PATH = join(TLS_DIR, "key.pem");
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const VALIDITY_MS = 2 * 365 * 24 * 60 * 60 * 1000; // 2 years

export interface SanList {
  dns: string[];
  ip: string[];
}

export interface TlsStatus {
  /** True when both cert.pem and key.pem exist on disk and parse. */
  provisioned: boolean;
  /** SHA-256 fingerprint, formatted as colon-separated uppercase hex bytes. */
  fingerprint: string | null;
  notBefore: string | null;
  notAfter: string | null;
  /** Whole days until `notAfter`. Negative when expired. */
  daysRemaining: number | null;
  /** SAN list extracted from the cert (NOT the live os.networkInterfaces()). */
  sans: SanList | null;
  /** SAN list computed from the live os.networkInterfaces(). Compare with
   *  `sans` above to detect drift (e.g. user moved networks). */
  liveSans: SanList;
  /** True when `sans` is missing or doesn't match `liveSans` byte-for-byte. */
  sansDrift: boolean;
  certPath: string;
  keyPath: string;
  /** Whether the running backend is currently serving TLS (i.e. it booted
   *  with `BONOBO_HTTPS=1` AND the cert files existed at boot). */
  serverHttps: boolean;
}

export function collectLiveSans(): SanList {
  const dns = new Set<string>(["localhost"]);
  const ip = new Set<string>(["127.0.0.1", "::1"]);
  const ifaces = networkInterfaces();
  for (const nic of Object.values(ifaces)) {
    if (!nic) continue;
    for (const addr of nic) {
      if (addr.internal) continue;
      // Skip IPv6 link-local — zone suffix breaks x509 IP encoding and
      // peers can't reach link-local from another device anyway.
      if (addr.family === "IPv4") ip.add(addr.address);
    }
  }
  return { dns: [...dns], ip: [...ip] };
}

function sansEqual(a: SanList, b: SanList): boolean {
  if (a.dns.length !== b.dns.length || a.ip.length !== b.ip.length) return false;
  const aDns = new Set(a.dns), bDns = new Set(b.dns);
  const aIp = new Set(a.ip), bIp = new Set(b.ip);
  for (const v of aDns) if (!bDns.has(v)) return false;
  for (const v of aIp) if (!bIp.has(v)) return false;
  return true;
}

async function inspectExistingCert(): Promise<{
  notBefore: Date;
  notAfter: Date;
  sans: SanList;
  fingerprint: string;
} | null> {
  if (!existsSync(CERT_PATH) || !existsSync(KEY_PATH)) return null;
  try {
    const pem = await readFile(CERT_PATH, "utf8");
    const cert = new x509.X509Certificate(pem);
    const sanExt = cert.getExtension("2.5.29.17") as x509.SubjectAlternativeNameExtension | null;
    const sans: SanList = { dns: [], ip: [] };
    if (sanExt) {
      // `items` is typed as `readonly GeneralName[]`; cast through unknown so
      // TS lets us read the `{type,value}` shape that @peculiar exposes at
      // runtime.
      const items = sanExt.names.items as unknown as Array<{ type: string; value: string }>;
      for (const item of items) {
        if (item.type === "dns") sans.dns.push(item.value);
        else if (item.type === "ip") sans.ip.push(item.value);
      }
    }
    return {
      notBefore: cert.notBefore,
      notAfter: cert.notAfter,
      sans,
      fingerprint: await sha256Fingerprint(cert),
    };
  } catch {
    return null;
  }
}

function shouldRegenerate(
  existing: { notAfter: Date; sans: SanList } | null,
  wantedSans: SanList,
): string | null {
  if (!existing) return "no existing cert";
  const remaining = existing.notAfter.getTime() - Date.now();
  if (remaining < 0) return "cert is expired";
  if (remaining < RENEW_BEFORE_MS) {
    const days = Math.round(remaining / (24 * 60 * 60 * 1000));
    return `cert expires in ${days} days (<30)`;
  }
  if (!sansEqual(existing.sans, wantedSans)) {
    return "SAN list changed (LAN IPs / hostnames differ from cert)";
  }
  return null;
}

async function generateCert(sans: SanList): Promise<{ certPem: string; keyPem: string }> {
  const alg = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  // `webcrypto.subtle.generateKey` returns node's `CryptoKeyPair`; @peculiar
  // expects the DOM `CryptoKeyPair`. They're structurally identical at
  // runtime — cast through unknown to bridge the nominal type mismatch.
  const keys = (await webcrypto.subtle.generateKey(
    alg,
    true,
    ["sign", "verify"],
  )) as unknown as CryptoKeyPair;

  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + VALIDITY_MS);

  const generalNames: Array<{ type: "dns" | "ip"; value: string }> = [
    ...sans.dns.map((value) => ({ type: "dns" as const, value })),
    ...sans.ip.map((value) => ({ type: "ip" as const, value })),
  ];

  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 32),
    name: "CN=bonobo-terminal local dev, O=bonobo, OU=self-signed",
    notBefore,
    notAfter,
    signingAlgorithm: alg,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.ExtendedKeyUsageExtension([
        "1.3.6.1.5.5.7.3.1", // serverAuth
        "1.3.6.1.5.5.7.3.2", // clientAuth
      ], true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment,
        true,
      ),
      new x509.SubjectAlternativeNameExtension(generalNames, false),
    ],
  });

  const keyPkcs8 = await webcrypto.subtle.exportKey("pkcs8", keys.privateKey);
  const keyPem = pemEncode("PRIVATE KEY", new Uint8Array(keyPkcs8));
  const certPem = cert.toString("pem");
  return { certPem, keyPem };
}

function pemEncode(label: string, der: Uint8Array): string {
  const b64 = Buffer.from(der).toString("base64");
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) lines.push(b64.slice(i, i + 64));
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

async function sha256Fingerprint(cert: x509.X509Certificate): Promise<string> {
  const hash = await webcrypto.subtle.digest("SHA-256", cert.rawData);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join(":");
}

/** Read current cert state without mutating the filesystem. Surfaces both
 *  the cert's own SAN list and the live one so callers can render a drift
 *  hint when the user has roamed onto a new network. */
export async function getTlsStatus(): Promise<TlsStatus> {
  const liveSans = collectLiveSans();
  const existing = await inspectExistingCert();
  const serverHttps =
    process.env.BONOBO_HTTPS === "1" && existsSync(CERT_PATH) && existsSync(KEY_PATH);

  if (!existing) {
    return {
      provisioned: false,
      fingerprint: null,
      notBefore: null,
      notAfter: null,
      daysRemaining: null,
      sans: null,
      liveSans,
      sansDrift: true,
      certPath: CERT_PATH,
      keyPath: KEY_PATH,
      serverHttps,
    };
  }

  const remainingMs = existing.notAfter.getTime() - Date.now();
  return {
    provisioned: true,
    fingerprint: existing.fingerprint,
    notBefore: existing.notBefore.toISOString(),
    notAfter: existing.notAfter.toISOString(),
    daysRemaining: Math.round(remainingMs / (24 * 60 * 60 * 1000)),
    sans: existing.sans,
    liveSans,
    sansDrift: !sansEqual(existing.sans, liveSans),
    certPath: CERT_PATH,
    keyPath: KEY_PATH,
    serverHttps,
  };
}

export interface EnsureOptions {
  /** When true, regenerate unconditionally (used by the "Rotate" UI action).
   *  When false/omitted, regenerate only on missing/expired/SAN-drift. */
  force?: boolean;
  /** Optional logger; falls back to console.log so the CLI script's output
   *  format is unchanged when migrating from the inline implementation. */
  log?: (msg: string) => void;
}

/** Ensure a current cert exists. Idempotent: returns the existing status
 *  when nothing needs to change. */
export async function ensureSelfSignedCert(opts: EnsureOptions = {}): Promise<TlsStatus> {
  const { force = false, log = (m: string) => console.log(m) } = opts;
  const wantedSans = collectLiveSans();
  const existing = await inspectExistingCert();
  const reason = force ? "force-rotate requested" : shouldRegenerate(existing, wantedSans);

  if (!reason && existing) {
    log(`[tls] reusing cert at ${CERT_PATH} (expires in ${daysFromNow(existing.notAfter)}d)`);
    log(`[tls] SAN dns: ${existing.sans.dns.join(", ") || "<none>"}`);
    log(`[tls] SAN ip:  ${existing.sans.ip.join(", ") || "<none>"}`);
    return await getTlsStatus();
  }

  log(`[tls] generating new self-signed cert (${reason})`);
  await mkdir(TLS_DIR, { recursive: true, mode: 0o700 });
  const { certPem, keyPem } = await generateCert(wantedSans);
  await writeFile(CERT_PATH, certPem, { mode: 0o600 });
  await writeFile(KEY_PATH, keyPem, { mode: 0o600 });

  log(`[tls] wrote ${CERT_PATH}`);
  log(`[tls] wrote ${KEY_PATH}`);
  log(`[tls] SAN dns: ${wantedSans.dns.join(", ")}`);
  log(`[tls] SAN ip:  ${wantedSans.ip.join(", ")}`);
  const status = await getTlsStatus();
  if (status.fingerprint) {
    log(`[tls] sha256 fingerprint:`);
    log(`      ${status.fingerprint}`);
  }
  return status;
}

function daysFromNow(d: Date): number {
  return Math.round((d.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}
