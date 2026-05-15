export {
  CanvasRenderer,
  type RendererOptions,
  GUTTER_BAR_PX,
  GUTTER_GAP_PX,
  TEXT_LEFT_PAD_PX,
} from "./CanvasRenderer.js";
export { paletteFromXtermTheme, type RendererPalette } from "./palette.js";
export { encodeKey, encodePaste, type KeyContext } from "./keyboard.js";
export {
  encodeMouseEvent,
  buttonFromDom,
  buttonFromWheel,
  modifiersFromDom,
  pixelToCell,
  type MouseProtocol,
  type MouseTracking,
  type MouseContext,
} from "./mouse.js";
export {
  selectionRows,
  isCellSelected,
  extractSelectionText,
  type Selection,
  type SelectionState,
  type CellPoint,
} from "./selection.js";
export { BlockOverlay, type BlockMarker, type BlockKind, blockGutterColor } from "./blockOverlay.js";
export { TerminalSearch, type SearchMatch, type SearchOptions } from "./search.js";
export { GlyphAtlas, styleKey } from "./glyphAtlas.js";
export { ViewportYStore } from "./viewportStore.js";
