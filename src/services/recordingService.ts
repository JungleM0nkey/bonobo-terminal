/**
 * Recording service — captures the browser tab as a WebM video
 * using getDisplayMedia + MediaRecorder. Pure client-side, no backend.
 */

let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let mediaStream: MediaStream | null = null;
let onStopCallback: (() => void) | null = null;
let isStarting = false;

export function isRecording(): boolean {
  return mediaRecorder !== null && mediaRecorder.state === "recording";
}

/** Start recording the browser tab. Returns once the user grants permission. */
export async function startRecording(onStop?: () => void): Promise<void> {
  if (isRecording() || isStarting) {
    throw new Error("Already recording");
  }

  isStarting = true;
  try {
    // Request tab capture — browser will show a permission prompt
    mediaStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });
  } catch (err) {
    isStarting = false;
    throw err;
  }

  try {
    recordedChunks = [];
    onStopCallback = onStop ?? null;

    // Prefer VP9+Opus, fall back to VP8+Opus, then whatever the browser supports
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
        ? "video/webm;codecs=vp8,opus"
        : "video/webm";

    mediaRecorder = new MediaRecorder(mediaStream, { mimeType });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        recordedChunks.push(e.data);
      }
    };

    // If the user stops sharing via the browser's built-in "Stop sharing" button,
    // clean up gracefully so the UI state stays consistent.
    mediaStream.getVideoTracks()[0]?.addEventListener("ended", () => {
      const cb = onStopCallback; // capture before cleanup nulls it
      if (mediaRecorder?.state === "recording") {
        mediaRecorder.stop();
      }
      cleanup();
      cb?.();
    });

    mediaRecorder.start(1000); // collect data every second
  } catch (err) {
    cleanup();
    throw err;
  } finally {
    isStarting = false;
  }
}

/**
 * Stop recording and trigger a browser save-as download.
 * Returns the filename used.
 */
export async function stopRecording(): Promise<string> {
  if (!mediaRecorder || mediaRecorder.state !== "recording") {
    throw new Error("Not recording");
  }

  const recorder = mediaRecorder;
  return new Promise<string>((resolve, reject) => {
    recorder.onstop = () => {
      try {
        const blob = new Blob(recordedChunks, { type: recorder.mimeType });
        const filename = `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);

        cleanup();
        resolve(filename);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    recorder.stop();
  });
}

function cleanup() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  mediaRecorder = null;
  recordedChunks = [];
  onStopCallback = null;
}
