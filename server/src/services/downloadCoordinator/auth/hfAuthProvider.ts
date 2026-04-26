import { getHfToken } from "../../modelPortal/hf/client.js";

export interface AuthProvider {
  headersFor(url: string): Record<string, string> | null;
}

export class HFAuthProvider implements AuthProvider {
  constructor(private readonly tokenReader: () => string | null | undefined = getHfToken) {}

  headersFor(url: string): Record<string, string> | null {
    if (url.includes("cdn-lfs.hf.co")) return null;
    if (!url.includes("huggingface.co")) return null;

    const token = this.tokenReader();
    return token ? { Authorization: `Bearer ${token}` } : null;
  }
}
