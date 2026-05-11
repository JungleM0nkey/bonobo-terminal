// ---------------------------------------------------------------------------
// mmproj companion detection. The backend's POST /api/models/download
// response carries only a boolean `mmprojPrompt` flag — when it's true we
// still need the companion's filename + size to render the confirmation
// modal, so we call /repo and run the same heuristic the backend uses
// (`mmproj` substring on a `.gguf` sibling). Kept in sync with
// server/src/services/modelPortal.ts::detectMmprojSibling.
// ---------------------------------------------------------------------------

export function findMmprojSibling(
  siblings: { rfilename: string; size?: number }[],
): { rfilename: string; size: number } | null {
  const hit = siblings.find(
    (s) => /mmproj/i.test(s.rfilename) && s.rfilename.endsWith(".gguf"),
  );
  return hit ? { rfilename: hit.rfilename, size: hit.size ?? 0 } : null;
}
