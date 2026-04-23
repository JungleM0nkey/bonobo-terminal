# Screenshot Feature Roadmap

## Goal
Transform the basic screenshot feature into a full-featured capture tool with thumbnails, keyboard shortcuts, annotation, retention policies, and better export options.

## Improvements (Prioritized)

### P1 — Critical
- [ ] **Actual thumbnails** — Generate downscaled versions for list view instead of serving full PNG
- [ ] **Global keyboard shortcut** — Ctrl+Shift+S to capture from anywhere, not just when input is focused

### P2 — High Value
- [ ] **Retention/auto-cleanup** — Configurable max age or count; auto-delete old screenshots
- [ ] **Custom naming** — Allow user-defined filename pattern (default: timestamp)
- [ ] **Export to folder** — Copy screenshot file to a user-specified directory

### P3 — Nice to Have
- [ ] **Annotation** — Basic crop, highlight, rectangle tools before saving
- [ ] **Full app capture** — Option to capture entire viewport, not just chat area
- [ ] **Upload to cloud** — Share to Imgur/Cloudinary/etc.

## Phase 1: Thumbnails ✅
- [x] Add `sharp` dependency to server for image resizing
- [x] Create `generateThumbnail(buffer)` in screenshotManager
- [x] Store thumbnails alongside originals in `~/Screenshots/.thumbs/`
- [x] Route `GET /api/screenshots/:id/thumb` → serve from `.thumbs/` dir
- [x] Fallback: generate on first request if missing

## Phase 2: Global Keyboard Shortcut ✅
- [x] Register `ctrl+shift+s` (and `cmd+shift+s` on Mac) globally in `AppLayout`
- [x] Dispatch `bonobo:screenshot` custom event on shortcut
- [x] ChatPanel listens for event and captures active conversation (same as `/screenshot`)
- [x] Toast on capture (already handled by existing flow)

## Phase 3: Retention Policy ✅
- [x] Add `screenshotsMaxAgeDays`, `screenshotsMaxCount`, `screenshotsCleanupIntervalHours` to `limits.json`
- [x] Implement `cleanup()` in screenshotManager — deletes by age and count, newest preserved
- [x] `startCleanupScheduler()` called on server startup; runs on interval (default 6h)
- [ ] Show retention status in ScreenshotsView settings (UI to expose these limits)

## Phase 4: Custom Naming ✅
- [x] Add `screenshotsFilenamePattern` to `limits.json` (default: `screenshot-{date}-{time}`)
- [x] Tokens supported: `{date}`, `{time}`, `{uuid}`, `{convTitle}`
- [x] Pattern applied in `screenshotManager.save()` — convTitle passed from frontend
- [ ] UI setting to customize pattern (future enhancement)

## Phase 5: Export to Folder ✅
- [x] Add `GET /api/screenshots/:id/download` endpoint serving full PNG with `Content-Disposition: attachment`
- [x] `exportScreenshotsToFolder()` in screenshotService using File System Access API (`showDirectoryPicker`)
- [x] "Export all" button in ScreenshotsView toolbar with progress indicator

## Phase 6: Annotation ✅
- [x] `AnnotationCanvas` component with native Canvas 2D API
- [x] Tools: rectangle, arrow, text
- [x] Color picker for annotation color
- [x] Undo/clear support
- [x] Annotated image saved as a new screenshot entry

## Decisions Made
- Thumbnails generated server-side via `sharp` (avoids shipping large libs to client)
- Retention runs on startup + every 6h interval (not on every capture)

## Errors Encountered
- (none yet)

## Status
**Planning** — defining phases and priorities
