import { useCallback, useEffect, useState } from "react";

export interface UpdateToastState {
  latestBuild: number;
  currentBuild: string | number;
}

// Centralises the ik_llama.cpp update-availability surface in the right
// panel: bottom-right toast + modal open/close. Listens for two app-wide
// CustomEvents:
//   - `ta:update-available` (fired from StatusBar's update-check on boot)
//     → shows the toast, auto-dismissed after 15s.
//   - `ta:open-updater` (fired from the StatusBar update icon)
//     → opens the modal directly.
export function useUpdateAvailability() {
  const [toast, setToast] = useState<UpdateToastState | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const toggleModal = useCallback(() => setModalOpen((v) => !v), []);

  const dismissToast = useCallback(() => {
    setDismissing(true);
    setTimeout(() => { setToast(null); setDismissing(false); }, 200);
  }, []);

  const handleToastClick = useCallback(() => {
    setToast(null);
    setDismissing(false);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    const onAvailable = (e: Event) => {
      const detail = (e as CustomEvent).detail as UpdateToastState;
      setToast(detail);
      // Auto-dismiss after 15s (only if this exact toast is still showing).
      setTimeout(() => setToast((prev) => (prev === detail ? null : prev)), 15000);
    };
    const onOpen = () => setModalOpen(true);
    window.addEventListener("ta:update-available", onAvailable);
    window.addEventListener("ta:open-updater", onOpen);
    return () => {
      window.removeEventListener("ta:update-available", onAvailable);
      window.removeEventListener("ta:open-updater", onOpen);
    };
  }, []);

  return { toast, dismissing, dismissToast, handleToastClick, modalOpen, toggleModal };
}
