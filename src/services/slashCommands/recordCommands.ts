/**
 * Recording commands: /record, /stop-record
 */

import { useUIStore } from "../../stores/uiStore.js";
import { startRecording, stopRecording, isRecording } from "../recordingService";
import type { CommandResult } from "./types";

export async function handleRecordCommand(): Promise<CommandResult> {
  if (isRecording()) {
    return { systemMessage: "Already recording. Use `/stop-record` to stop.", toast: true };
  }
  try {
    await startRecording();
    useUIStore.getState().setRecording(true);
    return { systemMessage: "Recording started.", toast: true };
  } catch (err) {
    useUIStore.getState().setRecording(false);
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      return { systemMessage: "Screen recording permission was denied.", toast: true };
    }
    const msg = err instanceof Error ? err.message : "Failed to start recording";
    return { systemMessage: `Recording failed: ${msg}`, toast: true };
  }
}

export async function handleStopRecordCommand(): Promise<CommandResult> {
  if (!isRecording()) {
    return { systemMessage: "Not recording. Use `/record` to start.", toast: true };
  }
  try {
    const filename = await stopRecording();
    return { systemMessage: `Recording saved: **${filename}**`, toast: true };
  } catch (err) {
    useUIStore.getState().setRecording(false);
    const msg = err instanceof Error ? err.message : "Failed to stop recording";
    return { systemMessage: `Stop failed: ${msg}`, toast: true };
  }
}
