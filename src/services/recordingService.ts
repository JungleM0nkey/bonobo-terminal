/**
 * Recording service — captures the browser tab as a WebM video
 * using getDisplayMedia + MediaRecorder. Pure client-side, no backend.
 */

let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let mediaStream: MediaStream | null = null;
let onStopCallback: (() => void) | null = null;
let recordingStartTime = 0;
let isStarting = false;
let isStopping = false;
let pendingResolve: ((filename: string) => void) | null = null;
let pendingReject: ((err: Error) => void) | null = null;

export function isRecording(): boolean {
  return mediaRecorder !== null && mediaRecorder.state === "recording";
}

export function getRecordingStartTime(): number {
  return recordingStartTime;
}

/** Start recording the browser tab. Returns once the user grants permission. */
export async function startRecording(): Promise<void> {
  if (isRecording() || isStarting) {
    throw new Error("Already recording");
  }

  isStarting = true;
  try {
    // Chromium-only constraints: `selfBrowserSurface`, `monitorTypeSuppressed`,
    // and `systemAudio` aren't in the standard MediaTrackConstraints types but
    // are honoured by Chrome/Edge for a smoother "capture just this tab" UX.
    // Cast escapes the standard type; Firefox/Safari silently ignore unknown keys.
    mediaStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        selfBrowserSurface: "include",
        monitorTypeSuppressed: true,
        displaySurface: "browser",
      },
      audio: {
        systemAudio: "include",
      },
    } as DisplayMediaStreamOptions);
  } catch (err) {
    isStarting = false;
    throw err;
  }

  try {
    recordedChunks = [];
    recordingStartTime = Date.now();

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

    mediaRecorder.onstop = () => {
      try {
        const blob = new Blob(recordedChunks, { type: mediaRecorder?.mimeType ?? "video/webm" });
        const filename = `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);

        const cb = onStopCallback;
        cleanup();
        cb?.();
        pendingResolve?.(filename);
      } catch (err) {
        const cb = onStopCallback;
        cleanup();
        cb?.();
        pendingReject?.(err instanceof Error ? err : new Error(String(err)));
      }
    };

    mediaStream.getVideoTracks()[0]?.addEventListener("ended", () => {
      if (isStopping) return;
      stopRecording().catch(() => {});
    });

    mediaRecorder.start(1000);
  } catch (err) {
    cleanup();
    throw err;
  } finally {
    isStarting = false;
  }
}

export async function stopRecording(): Promise<string> {
  if (isStopping) {
    throw new Error("Already stopping");
  }
  if (!mediaRecorder || mediaRecorder.state !== "recording") {
    throw new Error("Not recording");
  }

  isStopping = true;
  return new Promise<string>((resolve, reject) => {
    pendingResolve = resolve;
    pendingReject = reject;

    if (mediaRecorder?.state === "recording") {
      mediaRecorder.stop();
    } else {
      cleanup();
      resolve("");
    }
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
  recordingStartTime = 0;
  isStopping = false;
  pendingResolve = null;
  pendingReject = null;
}
