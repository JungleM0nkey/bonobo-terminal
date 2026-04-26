import { HFAuthProvider } from "./hfAuthProvider.js";
import { GitHubAuthProvider } from "./githubAuthProvider.js";
import type { AuthProvider } from "./hfAuthProvider.js";

export { HFAuthProvider } from "./hfAuthProvider.js";
export { GitHubAuthProvider } from "./githubAuthProvider.js";
export type { AuthProvider } from "./hfAuthProvider.js";

export const authChain: AuthProvider[] = [new HFAuthProvider(), new GitHubAuthProvider()];

export function resolveHeaders(url: string, override?: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const provider of authChain) {
    const headers = provider.headersFor(url);
    if (headers) {
      Object.assign(merged, headers);
    }
  }
  if (override) {
    Object.assign(merged, override);
  }
  return merged;
}
