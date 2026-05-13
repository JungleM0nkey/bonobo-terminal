#!/usr/bin/env bun
/**
 * CLI wrapper around `server/src/services/tls/selfSignedCert.ts` — kept
 * thin so the same cert-lifecycle code paths run from both `bun run
 * dev:https` and the `POST /api/system/tls/provision` route.
 */

import { ensureSelfSignedCert } from "../server/src/services/tls/selfSignedCert.js";

async function main(): Promise<void> {
  await ensureSelfSignedCert();
  console.log(
    `[tls] First visit per device shows a "Not Secure" warning. Click Advanced → Proceed once;\n      after that the page is a secure context for the session (recording will work).`,
  );
}

main().catch((err) => {
  console.error("[tls] generation failed:", err);
  process.exit(1);
});
