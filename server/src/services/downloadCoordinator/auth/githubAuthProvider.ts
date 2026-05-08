import type { AuthProvider } from "./hfAuthProvider.js";

export class GitHubAuthProvider implements AuthProvider {
  constructor(private readonly tokenReader: () => string | null | undefined = () => process.env.GITHUB_TOKEN) {}

  headersFor(url: string): Record<string, string> | null {
    if (!url.includes("api.github.com") && !url.includes("github.com/")) return null;

    const token = this.tokenReader();
    return token ? { Authorization: `Bearer ${token}` } : null;
  }
}
