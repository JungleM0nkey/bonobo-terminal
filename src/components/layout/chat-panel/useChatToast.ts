import { useCallback, useEffect, useRef, useState } from "react";
import { useUIStore } from "../../../stores/uiStore.js";
import { TOAST_DURATION_MS, TOAST_FADE_MS } from "../../../config/timing";

// Local toast state for the chat panel + bridge from `useUIStore.toastMessage`
// (other features push messages by writing to the store).
export function useChatToast() {
  const [toast, setToast] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((text: string) => {
    clearTimeout(timer.current);
    setToast(text);
    setVisible(true);
    timer.current = setTimeout(() => {
      setVisible(false);
      // Remove from DOM after fade-out transition.
      setTimeout(() => setToast(null), TOAST_FADE_MS);
    }, TOAST_DURATION_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Bridge store toasts into local toast state.
  const storeToast = useUIStore((s) => s.toastMessage);
  const clearStoreToast = useUIStore((s) => s.clearToast);
  useEffect(() => {
    if (storeToast) {
      showToast(storeToast);
      clearStoreToast();
    }
  }, [storeToast, showToast, clearStoreToast]);

  return { toast, visible, showToast };
}
