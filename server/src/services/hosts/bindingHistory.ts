import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { BindingHistoryEvent, BindingHistoryFile } from "./types.js";

const CURRENT_VERSION = 1;
const MAX_EVENTS = 50;

export interface BindingHistory {
  list(): BindingHistoryEvent[];
  append(event: BindingHistoryEvent): void;
}

export function createBindingHistory(filePath: string): BindingHistory {
  const cache: BindingHistoryFile = loadJson<BindingHistoryFile>(filePath, {
    $schema: "./schemas/binding-history.schema.json",
    version: CURRENT_VERSION,
    events: [],
  });

  return {
    list: () => [...cache.events],
    append: (event) => {
      cache.events.push(event);
      if (cache.events.length > MAX_EVENTS) {
        cache.events.splice(0, cache.events.length - MAX_EVENTS);
      }
      saveJson(filePath, cache);
    },
  };
}
