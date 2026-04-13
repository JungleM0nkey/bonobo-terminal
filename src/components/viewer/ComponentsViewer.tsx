import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Skeleton, Stack } from "@mantine/core";
import { PageHeader, SplitPaneShell, ErrorBlock } from "@bonobo/ui";
import { ViewerSidebar } from "./ViewerSidebar";
import { ComponentPage } from "./ComponentPage";
import { VersionDropdown } from "./VersionDropdown";
import { findComponent } from "./manifest";
import { resolveRemoteUrl, type ResolveMode } from "./remoteResolver";
import { loadManifest, type ManifestModule } from "./remoteLoader";
import styles from "./viewer.module.css";

const LOCAL_MODE = import.meta.env.VITE_BONOBO_UI_LOCAL === "1";
const STORAGE_KEY = "bonobo-ui.viewer.version";

function slugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/components\/?([^/]*)\/?$/);
  if (!match) return null;
  return match[1] || null;
}

function loadStoredMode(): ResolveMode {
  if (LOCAL_MODE) return "local";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return "latest";
    const parsed = JSON.parse(raw);
    if (parsed === "latest" || (parsed && typeof parsed === "object" && "tag" in parsed)) {
      return parsed;
    }
  } catch {
    /* noop */
  }
  return "latest";
}

function persistMode(mode: ResolveMode) {
  if (LOCAL_MODE) return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(mode));
}

export function ComponentsViewer() {
  const [slug, setSlug] = useState<string | null>(() => slugFromPath(window.location.pathname));
  const [mode, setMode] = useState<ResolveMode>(() => loadStoredMode());
  const [manifest, setManifest] = useState<ManifestModule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadToken = useRef(0);

  useEffect(() => {
    const handler = () => setSlug(slugFromPath(window.location.pathname));
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);

  useEffect(() => {
    const token = ++loadToken.current;
    setError(null);
    setManifest(null);
    (async () => {
      try {
        const url = await resolveRemoteUrl(mode);
        const m = await loadManifest(url, { fallbackToCache: true });
        if (loadToken.current === token) setManifest(m);
      } catch (e) {
        if (loadToken.current === token) setError(String((e as Error).message ?? e));
      }
    })();
  }, [mode]);

  const select = (next: string) => {
    window.history.pushState({}, "", `/components/${next}`);
    setSlug(next);
  };

  const setModeAndPersist = (next: ResolveMode) => {
    persistMode(next);
    setMode(next);
  };

  const bundles = manifest?.components ?? [];
  const entry = slug ? findComponent(bundles, slug) : null;

  const header: ReactNode = (
    <VersionDropdown
      mode={mode}
      onChange={setModeAndPersist}
      disabled={LOCAL_MODE}
      activeVersion={manifest?.version}
    />
  );

  return (
    <SplitPaneShell
      sidebar={<ViewerSidebar activeSlug={slug} onSelect={select} bundles={bundles} />}
      mainClassName={styles.mainBg}
    >
      {error && (
        <div className={styles.content}>
          <ErrorBlock message={`Could not load component library: ${error}`} />
        </div>
      )}
      {!error && !manifest && (
        <Stack p="xl" gap="md">
          <Skeleton height={40} width="40%" />
          <Skeleton height={200} />
          <Skeleton height={200} />
        </Stack>
      )}
      {manifest && entry && <ComponentPage entry={entry} headerExtra={header} />}
      {manifest && !entry && <Landing total={bundles.length} headerExtra={header} />}
    </SplitPaneShell>
  );
}

function Landing({ total, headerExtra }: { total: number; headerExtra: ReactNode }) {
  return (
    <div className={styles.content}>
      <PageHeader
        overline="Component Library"
        title="Bonobo UI"
        description="Internal React component library powering the Bonobo terminal. Pick a component from the left to see its stories, toggle the code block, and copy snippets to your clipboard."
        actions={headerExtra}
      />
      <p className={styles.landingStats}>
        {total} components · grouped by Inputs, Display, Layout, Status, and Specialized.
      </p>
    </div>
  );
}
