import { Hono } from "hono";
import { getErrorMessage } from "../../utils/errorMessage.js";

const GITEA_BASE = process.env.BONOBO_UI_GITEA_BASE ?? "http://192.168.20.2:3032";
const GITEA_ORG = process.env.BONOBO_UI_GITEA_ORG ?? "m0nkey";
const GITEA_REPO = process.env.BONOBO_UI_GITEA_REPO ?? "bonobo-ui";
const GITEA_TOKEN = process.env.BONOBO_UI_GITEA_TOKEN ?? "";

const bonoboUiRoutes = new Hono();

function giteaHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (GITEA_TOKEN) headers["Authorization"] = `token ${GITEA_TOKEN}`;
  return headers;
}

// GET /api/bonobo-ui/releases — list recent releases, shape { tag, publishedAt }[]
bonoboUiRoutes.get("/bonobo-ui/releases", async (c) => {
  if (!GITEA_TOKEN) {
    return c.json({ error: "BONOBO_UI_GITEA_TOKEN not configured on server" }, 500);
  }
  try {
    const url = `${GITEA_BASE}/api/v1/repos/${GITEA_ORG}/${GITEA_REPO}/releases?limit=20`;
    const res = await fetch(url, { headers: giteaHeaders() });
    if (!res.ok) return c.json({ error: `Gitea ${res.status}` }, 502);
    const releases = (await res.json()) as Array<{ tag_name: string; published_at: string }>;
    return c.json(
      releases.map((r) => ({ tag: r.tag_name, publishedAt: r.published_at })),
    );
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 502);
  }
});

// GET /api/bonobo-ui/releases/:tag — metadata for a specific tag (or "latest")
//   returns { tag, assets: [{ name, size, url }] } where `url` is the terminal-side proxy URL.
bonoboUiRoutes.get("/bonobo-ui/releases/:tag", async (c) => {
  if (!GITEA_TOKEN) {
    return c.json({ error: "BONOBO_UI_GITEA_TOKEN not configured on server" }, 500);
  }
  const tag = c.req.param("tag");
  try {
    const path = tag === "latest" ? "/releases/latest" : `/releases/tags/${tag}`;
    const url = `${GITEA_BASE}/api/v1/repos/${GITEA_ORG}/${GITEA_REPO}${path}`;
    const res = await fetch(url, { headers: giteaHeaders() });
    if (!res.ok) return c.json({ error: `Gitea ${res.status}` }, res.status === 404 ? 404 : 502);
    const release = (await res.json()) as {
      tag_name: string;
      assets: Array<{ name: string; size: number }>;
    };
    return c.json({
      tag: release.tag_name,
      assets: release.assets.map((a) => ({
        name: a.name,
        size: a.size,
        url: `/api/bonobo-ui/asset/${release.tag_name}/${encodeURIComponent(a.name)}`,
      })),
    });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 502);
  }
});

// GET /api/bonobo-ui/asset/:tag/* — stream an asset through the server.
//   remoteEntry.js references chunks as `./assets/<chunk>.js`. Gitea release assets can't contain
//   `/`, so releases are stored either as flat basenames (CI-uploaded, akkuman/gitea-release-action)
//   or with `__` separating path segments (manual curl-uploaded loop). We try the `__` form first,
//   then fall back to bare basename.
bonoboUiRoutes.get("/bonobo-ui/asset/:tag/*", async (c) => {
  if (!GITEA_TOKEN) {
    return c.json({ error: "BONOBO_UI_GITEA_TOKEN not configured on server" }, 500);
  }
  const tag = c.req.param("tag");
  const fullPath = c.req.path.replace(/^\/api\/bonobo-ui\/asset\/[^/]+\//, "");
  if (!fullPath) return c.json({ error: "asset name missing" }, 400);
  const underscored = fullPath.replace(/\//g, "__");
  const flat = fullPath.split("/").pop() ?? "";
  const candidates = underscored === flat ? [flat] : [underscored, flat];
  try {
    let res: Response | null = null;
    let name = "";
    for (const candidate of candidates) {
      const url = `${GITEA_BASE}/${GITEA_ORG}/${GITEA_REPO}/releases/download/${tag}/${candidate}`;
      const attempt = await fetch(url, { headers: giteaHeaders(), redirect: "follow" });
      if (attempt.ok) {
        res = attempt;
        name = candidate;
        break;
      }
      attempt.body?.cancel();
    }
    if (!res) return c.json({ error: `Gitea 404 for ${candidates.join(" | ")}` }, 404);
    // Force JS/CSS MIME based on extension — Gitea serves all release assets as text/plain,
    // which breaks dynamic import() with X-Content-Type-Options: nosniff.
    let contentType: string;
    if (name.endsWith(".js")) contentType = "application/javascript; charset=utf-8";
    else if (name.endsWith(".css")) contentType = "text/css; charset=utf-8";
    else if (name.endsWith(".json")) contentType = "application/json; charset=utf-8";
    else if (name.endsWith(".map")) contentType = "application/json; charset=utf-8";
    else contentType = res.headers.get("content-type") ?? "application/octet-stream";
    return new Response(res.body, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "public, max-age=3600",
      },
    });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 502);
  }
});

export { bonoboUiRoutes };
