/**
 * Recording service — captures the browser tab as a WebM video
 * using getDisplayMedia + MediaRecorder. Pure client-side, no backend.
 *
 * When `cropRect` is passed to `startRecording`, the captured video frames
 * are drawn to an offscreen canvas cropped to that viewport rect, and the
 * canvas's MediaStream feeds the MediaRecorder. This only works reliably
 * when the user picks the current browser tab in the OS picker; if they
 * pick a different surface (window/monitor), crop is silently disabled and
 * the full surface is recorded uncropped.
 */

let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let mediaStream: MediaStream | null = null;
let cropCleanup: (() => void) | null = null;
/** Source-track `ended` handler. Kept as a module-level ref so `cleanup()` can
 *  pair it with `removeEventListener` — otherwise the listener (and its closure
 *  over the now-stopped track) outlives the recording session. */
let sourceTrackEndedHandler: (() => void) | null = null;
let sourceVideoTrack: MediaStreamTrack | null = null;
/** Invoked exactly once after MediaRecorder.onstop runs cleanup. Used by
 *  callers (e.g. RecordingHud) to clear store state regardless of whether
 *  the stop was triggered by the HUD or by the browser's "Stop sharing"
 *  button (the latter goes through the source-track `ended` listener and
 *  never touches the HUD's React state). */
let onStopCallback: ((filename: string | null) => void) | null = null;
let recordingStartTime = 0;
let isStarting = false;
let isStopping = false;
let pendingResolve: ((filename: string) => void) | null = null;
let pendingReject: ((err: Error) => void) | null = null;

export interface StartRecordingOptions {
  /**
   * Viewport-relative rectangle to crop each frame to. Only honoured when
   * the captured display surface is the current tab. For non-tab surfaces
   * the recording proceeds uncropped (callers should warn the user).
   */
  cropRect?: DOMRect;
  /** Optional human label for the cropped region (e.g. "Left Panel"). */
  cropLabel?: string;
  /**
   * Fires when the recording fully stops — either via `stopRecording()` or
   * the user clicking the browser's "Stop sharing" button. Receives the
   * downloaded filename on success, or `null` if an error occurred.
   */
  onStop?: (filename: string | null) => void;
}

export function isRecording(): boolean {
  return mediaRecorder !== null && mediaRecorder.state === "recording";
}

/** Whether screen recording is available in the current page context.
 *  `navigator.mediaDevices` is only exposed in secure contexts — over a
 *  plain-HTTP LAN IP (e.g. http://192.168.x.x:5173) the API namespace is
 *  missing entirely, so `getDisplayMedia` can't be called. Call this
 *  before offering recording UI so users aren't pushed into a doomed flow. */
export function isRecordingSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices !== "undefined" &&
    typeof navigator.mediaDevices.getDisplayMedia === "function"
  );
}

/** Human-readable reason recording isn't available. Returns null when it IS. */
export function recordingUnsupportedReason(): string | null {
  if (isRecordingSupported()) return null;
  const isSecure = typeof window !== "undefined" && window.isSecureContext;
  if (!isSecure) {
    return "Screen recording requires a secure context (HTTPS or localhost). Restart the dev server with `bun run dev:https` to self-provision a cert, then reload.";
  }
  return "Screen recording isn't supported by this browser.";
}

export function getRecordingStartTime(): number {
  return recordingStartTime;
}

/** Start recording the browser tab. Returns once the user grants permission. */
export async function startRecording(opts?: StartRecordingOptions): Promise<void> {
  if (isRecording() || isStarting) {
    throw new Error("Already recording");
  }
  // Upfront secure-context check. Without this, the line below would throw a
  // cryptic `TypeError: Cannot read properties of undefined (reading 'getDisplayMedia')`
  // that propagates as "undefined" to the user (the prior toast bug). Now the
  // user gets a clear, actionable message — and the overlay should disable
  // the Record entry point altogether via isRecordingSupported() upstream.
  const reason = recordingUnsupportedReason();
  if (reason) {
    throw new Error(reason);
  }

  isStarting = true;
  onStopCallback = opts?.onStop ?? null;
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

    let recordingStream: MediaStream = mediaStream;

    if (opts?.cropRect) {
      const videoTrack = mediaStream.getVideoTracks()[0];
      // `displaySurface` is "browser" | "window" | "monitor"; we only crop
      // reliably for a tab capture because rect coords are viewport-relative.
      const settings = videoTrack?.getSettings() as { displaySurface?: string } | undefined;
      const surface = settings?.displaySurface;
      if (!surface || surface === "browser") {
        recordingStream = createCroppedStream(mediaStream, opts.cropRect);
      } else {
        console.warn(
          `[recording] crop requested but capture surface is "${surface}"; recording uncropped.`,
        );
      }
    }

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
        ? "video/webm;codecs=vp8,opus"
        : "video/webm";

    mediaRecorder = new MediaRecorder(recordingStream, { mimeType });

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
        // The browser only needs the blob URL valid through the synchronous
        // download-trigger microtask. 200ms is a generous cushion; previously
        // 30s held the WebM ArrayBuffer in memory needlessly.
        setTimeout(() => URL.revokeObjectURL(url), 200);

        const cb = onStopCallback;
        cleanup();
        cb?.(filename);
        pendingResolve?.(filename);
      } catch (err) {
        console.error("[recording] onstop blob/download failed", {
          name: (err as { name?: unknown })?.name,
          message: (err as { message?: unknown })?.message,
          constructor: (err as { constructor?: { name?: string } })?.constructor?.name,
          chunksCount: recordedChunks.length,
          raw: err,
        });
        const cb = onStopCallback;
        cleanup();
        cb?.(null);
        // Preserve the original Error rather than synthesizing one whose
        // message would literally be the string "undefined" (the prior
        // `new Error(String(err))` did exactly that when err was undefined,
        // which propagated all the way to the user-visible toast).
        if (err instanceof Error) {
          pendingReject?.(err);
        } else {
          const synthetic = new Error(
            typeof err === "string" && err.length > 0
              ? err
              : `Recording finalize failed (${(err as { constructor?: { name?: string } })?.constructor?.name ?? typeof err})`,
          );
          pendingReject?.(synthetic);
        }
      }
    };

    // User clicking the browser's "Stop sharing" button ends the source track.
    // Stash the handler + track refs so cleanup() can pair removeEventListener.
    sourceVideoTrack = mediaStream.getVideoTracks()[0] ?? null;
    sourceTrackEndedHandler = () => {
      if (isStopping) return;
      stopRecording().catch(() => {});
    };
    sourceVideoTrack?.addEventListener("ended", sourceTrackEndedHandler);

    mediaRecorder.start(1000);
  } catch (err) {
    console.error("[recording] inner start failed", {
      name: (err as { name?: unknown })?.name,
      message: (err as { message?: unknown })?.message,
      constructor: (err as { constructor?: { name?: string } })?.constructor?.name,
      stage: "mediaRecorder/start/crop",
      raw: err,
    });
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
  if (cropCleanup) {
    try {
      cropCleanup();
    } catch {
      /* swallow */
    }
    cropCleanup = null;
  }
  // Pair the source-track `ended` listener registered in startRecording.
  if (sourceVideoTrack && sourceTrackEndedHandler) {
    try {
      sourceVideoTrack.removeEventListener("ended", sourceTrackEndedHandler);
    } catch {
      /* swallow */
    }
  }
  sourceVideoTrack = null;
  sourceTrackEndedHandler = null;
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

/**
 * Build a MediaStream from `source` whose video track is the source's video
 * cropped to `rect` (CSS viewport pixels). Audio tracks pass through unchanged.
 * Caller registers an `ended` listener on the source video track that calls
 * the returned stream's cleanup; the recording service stores that cleanup in
 * the module-level `cropCleanup` so `stopRecording` can tear down the rAF loop.
 */
function createCroppedStream(source: MediaStream, rect: DOMRect): MediaStream {
  const video = document.createElement("video");
  video.srcObject = source;
  video.muted = true;
  video.playsInline = true;
  void video.play().catch(() => {
    /* autoplay may reject without user gesture in some contexts; loop still
       runs but frames will be empty until play resolves */
  });

  const cropW = Math.max(1, Math.round(rect.width));
  const cropH = Math.max(1, Math.round(rect.height));
  const canvas = document.createElement("canvas");
  canvas.width = cropW;
  canvas.height = cropH;
  const ctx = canvas.getContext("2d");

  let rafId = 0;
  let stopped = false;
  const draw = () => {
    if (stopped) return;
    // HAVE_CURRENT_DATA = 2: a frame is available at the current playhead.
    if (ctx && video.readyState >= 2 && video.videoWidth > 0) {
      const scaleX = video.videoWidth / window.innerWidth;
      const scaleY = video.videoHeight / window.innerHeight;
      ctx.drawImage(
        video,
        rect.x * scaleX,
        rect.y * scaleY,
        rect.width * scaleX,
        rect.height * scaleY,
        0,
        0,
        cropW,
        cropH,
      );
    }
    rafId = requestAnimationFrame(draw);
  };
  rafId = requestAnimationFrame(draw);

  const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream })
    .captureStream?.(30);
  if (!stream) {
    // captureStream() is widely supported in Chromium/Firefox; if missing,
    // fall back gracefully to the uncropped source so we don't lose the recording.
    stopped = true;
    cancelAnimationFrame(rafId);
    return source;
  }

  for (const track of source.getAudioTracks()) {
    stream.addTrack(track);
  }

  cropCleanup = () => {
    stopped = true;
    cancelAnimationFrame(rafId);
    video.srcObject = null;
    stream.getTracks().forEach((t) => t.stop());
  };

  return stream;
}
