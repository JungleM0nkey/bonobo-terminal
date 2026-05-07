import { requestOptional, requestVoid } from "./http.js";
import type { DirListResult } from "./types.js";

export async function fetchDirectories(path: string): Promise<DirListResult> {
  return (
    (await requestOptional<DirListResult>(
      `/api/projects/list-dirs?path=${encodeURIComponent(path)}`,
    )) ?? { path, dirs: [] }
  );
}

/** Open a directory in the OS file manager. */
export async function openFolderInExplorer(path: string): Promise<void> {
  await requestVoid("/api/system/open-folder", {
    method: "POST",
    body: { path },
  });
}
