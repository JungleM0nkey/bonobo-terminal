/**
 * Recording commands: /record, /stop-record
 */

import { useAppStore } from "../../stores/appStore";
import { startRecording, stopRecording, isRecording } from "../recordingService";
import type { CommandResult } from "./types";

export async function handleRecordCommand(): Promise<CommandResult> {
  if (isRecording()) {
    return { systemMessage: "Already recording. Use `/stop-record` to stop.", toast: true };
  }
  try {
    await startRecording(() => {
      useAppStore.getState().setRecording(false);
    });
    useAppStore.getState().setRecording(true);
    return { systemMessage: "Recording started.", toast: true };
  } catch (err) {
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
    useAppStore.getState().setRecording(false);
    return { systemMessage: `Recording saved: **${filename}**`, toast: true };
  } catch (err) {
    useAppStore.getState().setRecording(false);
    const msg = err instanceof Error ? err.message : "Failed to stop recording";
    return { systemMessage: `Stop failed: ${msg}`, toast: true };
  }
}
