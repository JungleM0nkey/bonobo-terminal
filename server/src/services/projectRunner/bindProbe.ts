/**
 * TCP-connect poll against 127.0.0.1:<port>. Returns true the first time a
 * connect succeeds, false if the timeout elapses. Sidesteps the PID-identity
 * problem of bwrap-unshared pid namespaces.
 */
export async function observeBindOnPort(
  port: number,
  timeoutMs: number,
  intervalMs = 250,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await tryConnect(port)) return true;
    await Bun.sleep(intervalMs);
  }
  return false;
}

async function tryConnect(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let done = false;
    let opened = false;
    const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok); } };
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open(socket) { opened = true; socket.end(); finish(true); },
        data() { /* required by Bun */ },
        error() { finish(false); },
        // close fires synchronously after socket.end() — only fail if open never ran
        close() { if (!opened) finish(false); },
      },
    }).catch(() => finish(false));
    setTimeout(() => finish(false), 200);
  });
}
