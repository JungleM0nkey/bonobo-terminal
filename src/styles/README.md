# src/styles/

Shared CSS modules for cross-component patterns. Files here are imported by multiple components; component-specific styling stays co-located in `src/components/<area>/<Component>.module.css`.

## Files

| File | Use when |
|---|---|
| `animations.module.css` | You need a slide-in, fade-in, pulse, or spin animation. Don't define new local `@keyframes` for these. |
| `utilities.module.css` | You need an empty-state placeholder or consistent scrollbar styling. |
| `modalActions.module.css` | You're rendering a modal footer button row (used with `<Modal>` + `<Button>` from `@bonobo/ui`). |

## Import pattern

Always alias to avoid collision with component-local class names:

```ts
import classes from "./MyComponent.module.css";
import anim from "../../styles/animations.module.css";
import actions from "../../styles/modalActions.module.css";
```

## What does NOT belong here

- Component-specific styling (header layout for one component, etc.)
- Theme tokens (those live in `@bonobo/ui` and `src/index.css`)
- Library overrides (those live in `src/index.css`)
- One-off animations used by a single component
