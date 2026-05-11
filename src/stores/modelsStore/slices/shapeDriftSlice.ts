import type { StateCreator } from "zustand";
import type { ModelsStore, ShapeDriftSlice } from "../types.js";

export const createShapeDriftSlice: StateCreator<
  ModelsStore,
  [],
  [],
  ShapeDriftSlice
> = (set) => ({
  shapeDriftError: null,
  clearShapeDriftError: () => set({ shapeDriftError: null }),
});
