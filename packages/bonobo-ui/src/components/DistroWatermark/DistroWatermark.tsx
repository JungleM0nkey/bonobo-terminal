import { useEffect, useRef, useState } from "react";
import { DistroIcon } from "../DistroIcon/DistroIcon";
import type { DistroId } from "../DistroIcon/DistroIcon";
import classes from "./DistroWatermark.module.css";

interface DistroWatermarkProps {
  distro: DistroId;
}

export function DistroWatermark({ distro }: DistroWatermarkProps) {
  const [displayed, setDisplayed] = useState(distro);
  const [fading, setFading] = useState(false);
  const pendingRef = useRef(distro);

  useEffect(() => {
    if (distro === displayed) return;
    pendingRef.current = distro;

    // Fade out, swap icon, fade in
    setFading(true);
    const timer = setTimeout(() => {
      setDisplayed(pendingRef.current);
      setFading(false);
    }, 400); // matches CSS transition duration

    return () => clearTimeout(timer);
  }, [distro, displayed]);

  return (
    <div className={classes.overlay}>
      <DistroIcon
        distro={displayed}
        size={128}
        className={`${classes.icon} ${fading ? classes.faded : ""}`}
      />
    </div>
  );
}
