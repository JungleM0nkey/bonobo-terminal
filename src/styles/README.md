# src/styles/

Shared CSS modules for cross-component patterns. Files here are imported by multiple components; component-specific styling stays co-located in `src/components/<area>/<Component>.module.css`.

## Files

| File | Use when |
|---|---|
| `animations.module.css` | You need a slide-in, fade-in, pulse, spin, loading marquee, panel slide-in, or row delete-out animation. Hosts the global `--duration-*` / `--ease-*` tokens. Don't define new local `@keyframes` for these. |
| `utilities.module.css` | You need an empty-state placeholder or consistent scrollbar styling. |
| `modalActions.module.css` | **DEPRECATED** — migrated to `<Modal.Footer>` from `@bonobo/ui@0.7.9`. Safe to delete once any straggler imports are confirmed gone. |

## Animation tokens

Defined in `:global(:root)` from `animations.module.css`. Loaded whenever a consumer imports the file for its canonical classes. Tokens have fallback values in every consumer so missing-import is graceful, not a regression. Use these instead of literal `40ms ease`-style values:

| Token | Value | Use when |
|---|---|---|
| `--duration-fast` | `40ms` | Hover/active state changes — most common (107 call sites) |
| `--duration-base` | `80ms` | Default UI transitions (46 call sites) |
| `--duration-slow` | `120ms` | Slide/fade-in animations (8 call sites) |
| `--duration-modal` | `300ms` | Modal-scale entries, panel slides (7 call sites) |
| `--ease-default` | `ease` | Default timing curve (175× of 177 sampled) |
| `--ease-out` | `ease-out` | Slide-in / fade-in entries |

```css
.button {
  transition: background var(--duration-fast) var(--ease-default);
}
```

Once `src/index.css` settles (parallel session), tokens move there so they load globally regardless of consumer imports.

## Canonical animations

| Helper class | Replaces | Notes |
|---|---|---|
| `.slideIn` | `rowFadeIn`, `legendExpand` | -8px translateY entry |
| `.fadeIn` | — | opacity 0→1 |
| `.pulse` | `vpnGlow`, `recordPulse` | 1.2s opacity oscillation |
| `.spin` | `spinnerRotate` | 1s linear rotate |
| `.loadingSlide` | — | marquee for indeterminate loading bars |
| `.panelSlideIn` | — | horizontal slide-in (panels, drawers) |
| `.rowDeleteOut` | — | collapse-and-fade for row delete; parameterize via `--row-collapse-height` |

```ts
import classes from "./MyComponent.module.css";
import anim from "../../styles/animations.module.css";

<div className={anim.slideIn}>…</div>
```

Local `@keyframes` matching one of the canonical names should be migrated. The fold-in mapping is documented in `animations.module.css` itself.

## Import pattern

Always alias to avoid collision with component-local class names:

```ts
import classes from "./MyComponent.module.css";
import anim from "../../styles/animations.module.css";
import actions from "../../styles/modalActions.module.css";
```

## What does NOT belong here

- Component-specific styling (header layout for one component, etc.)
- Theme color tokens (those live in `@bonobo/ui` and `src/index.css`)
- Library overrides (those live in `src/index.css`)
- One-off animations used by a single component
