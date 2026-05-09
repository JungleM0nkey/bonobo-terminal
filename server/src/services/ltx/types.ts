export type LtxState = "idle" | "starting" | "ready" | "busy" | "stopping" | "error";

export interface SshResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface LtxHealth {
  status: string;
  [key: string]: unknown;
}
