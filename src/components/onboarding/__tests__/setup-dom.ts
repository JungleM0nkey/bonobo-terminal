// DOM setup for @testing-library/react tests
// Uses happy-dom GlobalWindow which inherits Node.js built-ins
import { GlobalWindow } from "happy-dom";

const happyWindow = new GlobalWindow();

// Copy all enumerable properties from the happy-dom window to globalThis
for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(happyWindow))) {
  if (key === "constructor" || key in globalThis) continue;
  try {
    (globalThis as Record<string, unknown>)[key] = (happyWindow as unknown as Record<string, unknown>)[key];
  } catch {
    // skip read-only/non-configurable
  }
}

// Ensure the core DOM globals are set explicitly
(globalThis as Record<string, unknown>).window = happyWindow;
(globalThis as Record<string, unknown>).document = happyWindow.document;
(globalThis as Record<string, unknown>).navigator = happyWindow.navigator;
