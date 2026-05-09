import classes from "./ScreenshotFlash.module.css";

interface ScreenshotFlashProps {
  // Re-keyed to retrigger the camera-flash animation on each capture.
  flashKey: number;
}

export function ScreenshotFlash({ flashKey }: ScreenshotFlashProps) {
  if (flashKey === 0) return null;
  return (
    <div
      key={flashKey}
      className={classes.screenshotFlash}
      data-screenshot-hide
      onAnimationEnd={(e) => e.currentTarget.remove()}
    />
  );
}
