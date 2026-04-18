# IK Llama Updater — Release Notes Summary

**Date:** 2026-04-16
**Feature:** When a new ik_llama.cpp version is detected, show a human-readable summary of changes from the GitHub release notes in the Update confirmation panel.

---

## Background

Currently, `UpdateCheckResult` returns `latest: { build, commit, tag, publishedAt }` — no information about *what changed*. Users must manually navigate to the GitHub release page to understand what a new build offers.

GitHub's release API includes a `body` field containing the full Markdown release notes. We should surface this in the UI so users can make an informed decision before restarting their inference server.

---

## Implementation Roadmap

### Phase 1: Backend — Include release notes in check response

**Files:**
- `server/src/utils/githubRelease.ts`
- `server/src/services/llama/ikLlamaUpdater.ts`

**Changes:**

1. Add `body: string` to the `GitHubRelease` interface in `githubRelease.ts`:
   ```typescript
   export interface GitHubRelease {
     tag_name: string;
     published_at: string;
     assets: GitHubAsset[];
     body: string;  // NEW — Markdown release notes
   }
   ```

2. Add `releaseNotes: string | null` to `UpdateCheckResult.latest`:
   ```typescript
   export interface UpdateCheckResult {
     available: boolean;
     current: VersionInfo | null;
     latest: {
       build: number;
       commit: string;
       tag: string;
       publishedAt: string;
       releaseNotes: string | null;  // NEW
     } | null;
     asset: AssetInfo | null;
   }
   ```

3. In `ikLlamaUpdater.checkForUpdates()`, extract `release.body` and include it:
   ```typescript
   // In the for loop where we find bestRelease:
   bestRelease = {
     build: parsed.build,
     commit: parsed.commit,
     tag: parsed.tag,
     publishedAt: parsed.publishedAt,
     releaseNotes: release.body ? summarizeNotes(release.body) : null,
   };
   ```

4. Implement `summarizeNotes(body: string): string` — truncate to ~2,500 characters, append `… [Read more](url)` link if truncated, strip Markdown formatting artifacts for display clarity.

   **Rules:**
   - If `body.length <= 2500`: return as-is
   - If `body.length > 2500`: return first 2500 chars with `…\n\n[View full release notes on GitHub →](url)` appended
   - Strip trailing incomplete markdown list items (lines starting with `-` or `*` that don't end in `>` or newline-terminated properly) when truncating
   - If truncated mid-word, break at previous newline or space

5. Keep full release body URL reference: `{REPO}/releases/tag/{tag}`

---

### Phase 2: Frontend — Display release notes in confirm panel

**Files:**
- `src/components/settings/useUpdateState.ts` — add `releaseNotes` to `UpdateCheckResult` interface
- `src/components/settings/UpdatePanel.tsx` — show notes in confirm panel
- `src/components/settings/UpdatePanel.module.css` — style for notes section

**Changes:**

1. Update `UpdateCheckResult` frontend interface to match backend:
   ```typescript
   export interface UpdateCheckResult {
     available: boolean;
     current: VersionInfo | null;
     latest: {
       build: number;
       commit: string;
       tag: string;
       publishedAt: string;
       releaseNotes: string | null;  // NEW
     } | null;
     asset: { name: string; url: string; size: number } | null;
   }
   ```

2. In `ConfirmPanel` (or wherever the install confirmation is shown), add a collapsible section when `releaseNotes` is present:
   ```tsx
   {checkResult?.latest?.releaseNotes && (
     <div className={classes.releaseNotes}>
       <div className={classes.releaseNotesHeader}>What's new in b{checkResult.latest.build}</div>
       <pre className={classes.releaseNotesBody}>{checkResult.latest.releaseNotes}</pre>
       <a
         href={`https://github.com/${info?.repo}/releases/tag/${checkResult.latest.tag}`}
         target="_blank"
         rel="noopener noreferrer"
         className={classes.releaseNotesLink}
       >
         Read full release notes on GitHub →
       </a>
     </div>
   )}
   ```

3. Add CSS — monospace font, max-height with scroll, muted text color, subtle border.

4. Place the release notes section **above** the "Install bXXXXX" button, below the variant/size info.

---

### Phase 3: Testing

**Files:**
- `server/src/__tests__/services/llama/ikLlamaUpdater.test.ts`

**Test cases:**

1. `summarizeNotes` function:
   - Short notes (< 2500 chars) are returned unchanged
   - Long notes are truncated at 2500 chars with "Read more" link appended
   - Truncation breaks at word boundary (previous newline/space)
   - Markdown links in body are preserved
   - Truncated markdown lists don't end with broken `-` items

2. `UpdateCheckResult`:
   - When update available: `latest.releaseNotes` is a string (or null if GitHub returned empty body)
   - When no update: `latest.releaseNotes` is null
   - When current is null (first install): `latest.releaseNotes` is still included

---

## Files Summary

| File | Change |
|------|--------|
| `server/src/utils/githubRelease.ts` | Add `body` to `GitHubRelease` interface |
| `server/src/services/llama/ikLlamaUpdater.ts` | Add `releaseNotes` to `UpdateCheckResult`, implement `summarizeNotes()` |
| `server/src/routes/llamaUpdate.ts` | No changes needed (serializes same types) |
| `src/components/settings/useUpdateState.ts` | Add `releaseNotes` to frontend `UpdateCheckResult.latest` |
| `src/components/settings/UpdatePanel.tsx` | Render release notes in confirm panel |
| `src/components/settings/UpdatePanel.module.css` | Style release notes block |
| `server/src/__tests__/services/llama/ikLlamaUpdater.test.ts` | Tests for `summarizeNotes` and release notes in result |

---

## Design Notes

- **Why truncate at 2500 chars?** GitHub release bodies can be very long (changelog-style). A preview is sufficient for the confirm panel. The full link is always available.
- **Why no separate API endpoint?** The release body is already fetched in `checkForUpdates()` (we fetch the full release list). No additional network call needed.
- **Markdown rendering?** Keep it simple — display as `<pre>` (monospace, preserves formatting). No full Markdown→HTML rendering. The raw text is readable enough for technical users.
- **Rate limiting?** No new risk — we're already fetching releases from GitHub. The body is part of the same API response.
- **Unauthenticated vs token?** Unauthenticated GitHub API has 60 req/hr. With `GITHUB_TOKEN`, 5000 req/hr. Adding `body` to the response doesn't change request count.
