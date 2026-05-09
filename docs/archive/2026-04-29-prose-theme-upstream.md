# Push prose layer upstream into `@bonobo/ui`

**Status:** Planned · **Owner:** frontend · **Target:** `@bonobo/ui` 1.1

## Why

The polished assistant-prose presentation (typographic scale, callouts, ToC,
heading anchors, collapsible sections, fenced `:::callout` syntax) currently
lives only in the host monorepo at:

- `src/components/chat/messages/markdownProse.css`
- `src/components/chat/messages/StreamingMarkdown.tsx` (DOM enhancer + post-streaming utils)
- `src/components/chat/messages/MarkdownToc.tsx` + `.module.css`
- `src/components/chat/messages/ChatMessage.tsx` (`ProseBlock` wrapper)

Other consumers of the same `<StreamingMarkdown>` (KnowledgeView, DocumentViewerWindow, ExampleBlock, the `/components` viewer's prose previews) don't get any of this. They should be able to opt in.

## Migration shape

### 1. New prop on `StreamingMarkdown`

```ts
type ProseTheme = "none" | "bonobo";

interface StreamingMarkdownProps {
  // … existing
  proseTheme?: ProseTheme; // default "none" for backward compat
}
```

When `proseTheme="bonobo"` the component:

- wraps its render in `<div data-md-prose>` itself (host wrapper becomes redundant)
- ships the prose CSS as a side-effect import
- runs the prose enhancer (anchors, callout stamping, fence detection) on its own subtree, scoped to the wrapper rather than `document.body`
- exposes the post-streaming `applyCollapsibleSections` via a ref API (or runs it internally when `isStreaming` flips false)

### 2. Optional `<MarkdownToc>` export

Lift the host's `MarkdownToc` (markdown-source H2 extraction + sticky pill nav + IntersectionObserver active-section tracking) into the library and re-export. Host can drop its copy.

### 3. Optional remark plugin: `:::callout`

Replace the post-DOM fence-detector with a real remark plugin so author-controlled callouts survive any rehype/sanitize pass and don't depend on Streamdown's paragraph emission shape. Plugin registers `containerDirective` for `tip|note|warning|todo|example|takeaways|recommendation|results|summary` and emits `<div data-md-callout="kind">…</div>`.

### 4. Token contract

The library already owns `--bonobo-*` tokens. The prose CSS uses only:

- color: `--bonobo-color-{teal,dark,yellow}-{1..9}`, `--bonobo-color-text`, `--bonobo-color-dimmed`
- spacing: `--space-{4,6}` (with fallbacks)
- fonts: `--font-mono`
- motion: `--duration-{fast,base}`, `--ease-out`

No new tokens required.

## Migration steps

1. Open PR on `http://192.168.20.2:3032/m0nkey/bonobo-ui` adding the `proseTheme` prop, the side-effect CSS import, the `MarkdownToc` export, and the `:::callout` remark plugin (behind `proseTheme="bonobo"`).
2. Cut `@bonobo/ui@1.1.0` to Verdaccio.
3. In the host:
   - Bump pin to `^1.1.0` in `src/package.json`.
   - Replace `<div data-md-prose>` wrapper + local `markdownProse.css` import with `<StreamingMarkdown proseTheme="bonobo">`.
   - Replace local `MarkdownToc` import with the library export.
   - Drop the document-level prose enhancer from local `StreamingMarkdown.tsx` (keep the HTML-preview "Open in editor" enhancer — that's host-specific).
   - Opt KnowledgeView / DocumentViewerWindow / ExampleBlock into `proseTheme="bonobo"` where appropriate.
4. Delete `src/components/chat/messages/{markdownProse.css,MarkdownToc.tsx,MarkdownToc.module.css}` once the bump lands.

## Non-goals

- No new tokens, no Mantine compat layer.
- No breaking changes — `proseTheme` defaults to `"none"`; existing callers behave identically.

## Risks

- Document-level MutationObserver vs scoped subtree observer: the scoped version inside the library is strictly safer (no cross-message observation cost) but needs validation with mid-stream Streamdown re-renders. Keep idempotent attribute stamps.
- Anchor copy-button uses `navigator.clipboard.writeText` and `history.replaceState` — both fine in the chat host but the library should accept an optional `onCopyAnchor(url)` injection so other hosts can route to their own toast/router.
