import { create } from "zustand";
import { createDetailSlice } from "./slices/detailSlice.js";
import { createDownloadsSlice } from "./slices/downloadsSlice.js";
import { createInstalledSlice } from "./slices/installedSlice.js";
import { createMmprojSlice } from "./slices/mmprojSlice.js";
import { createPresetsSlice } from "./slices/presetsSlice.js";
import { createRescanSlice } from "./slices/rescanSlice.js";
import { createSearchSlice } from "./slices/searchSlice.js";
import { createShapeDriftSlice } from "./slices/shapeDriftSlice.js";
import { createTokenPromptSlice } from "./slices/tokenPromptSlice.js";
import { createUpdatesSlice } from "./slices/updatesSlice.js";
import type { ModelsStore } from "./types.js";

export type { ModelsStore } from "./types.js";

export const useModelsStore = create<ModelsStore>()((...a) => ({
  ...createSearchSlice(...a),
  ...createInstalledSlice(...a),
  ...createUpdatesSlice(...a),
  ...createDownloadsSlice(...a),
  ...createTokenPromptSlice(...a),
  ...createRescanSlice(...a),
  ...createMmprojSlice(...a),
  ...createShapeDriftSlice(...a),
  ...createDetailSlice(...a),
  ...createPresetsSlice(...a),
}));
