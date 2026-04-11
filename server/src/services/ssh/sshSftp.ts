import type { Client as SSHClient } from "ssh2";
import { getSftp } from "./sshConnectionHelpers.js";
import { MAX_FILE_SIZE } from "./sshTypes.js";

/**
 * Read a file from the remote host via SFTP.
 */
export async function sftpReadFile(
  client: SSHClient,
  remotePath: string
): Promise<string> {
  const sftp = await getSftp(client);

  try {
    return await new Promise<string>((ok, fail) => {
      const chunks: Buffer[] = [];
      let totalSize = 0;
      const readStream = sftp.createReadStream(remotePath);

      readStream.on("data", (chunk: Buffer) => {
        totalSize += chunk.length;
        if (totalSize > MAX_FILE_SIZE) {
          readStream.destroy();
          chunks.push(
            chunk.subarray(0, chunk.length - (totalSize - MAX_FILE_SIZE))
          );
          ok(
            Buffer.concat(chunks).toString("utf-8") +
              `\n\n... (truncated at 1MB, file is larger)`
          );
          return;
        }
        chunks.push(chunk);
      });
      readStream.once("end", () => {
        ok(Buffer.concat(chunks).toString("utf-8"));
      });
      readStream.once("error", (err: Error) => {
        fail(new Error(`SFTP read failed for ${remotePath}: ${err.message}`));
      });
    });
  } finally {
    sftp.end();
  }
}

/**
 * Write content to a file on the remote host via SFTP.
 */
export async function sftpWriteFile(
  client: SSHClient,
  remotePath: string,
  content: string
): Promise<void> {
  const sftp = await getSftp(client);

  try {
    await new Promise<void>((ok, fail) => {
      const writeStream = sftp.createWriteStream(remotePath);

      writeStream.once("close", () => {
        ok();
      });
      writeStream.once("error", (err: Error) => {
        fail(
          new Error(`SFTP write failed for ${remotePath}: ${err.message}`)
        );
      });

      writeStream.end(content, "utf-8");
    });
  } finally {
    sftp.end();
  }
}
