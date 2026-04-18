export type DetectedSite = "youtube" | "deviantart";

export function detectSite(url: string): DetectedSite | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (/^(www\.|m\.|music\.)?youtube\.com$/.test(host) || host === "youtu.be") {
    return "youtube";
  }
  if (host === "deviantart.com" || host.endsWith(".deviantart.com")) {
    return "deviantart";
  }
  return null;
}
