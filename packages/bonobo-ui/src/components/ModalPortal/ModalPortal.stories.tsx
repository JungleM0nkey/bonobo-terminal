import { useState } from "react";
import { ModalPortal } from "./ModalPortal";

export const Default = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open portal</button>
      <ModalPortal open={open} onClose={() => setOpen(false)}>
        <div
          style={{
            background: "#1a1b1e",
            color: "#c1c2c5",
            padding: 24,
            borderRadius: 8,
            minWidth: 300,
            textAlign: "center",
          }}
        >
          <p>Modal content rendered via portal</p>
          <button onClick={() => setOpen(false)}>Close</button>
        </div>
      </ModalPortal>
    </>
  );
};
